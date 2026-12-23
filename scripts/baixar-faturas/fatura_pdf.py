"""Regras de negócio das faturas, sem dependência do Outlook.

Este módulo pode ser importado e testado em qualquer sistema (inclusive Linux):

- reconhecimento das palavras "fat", "fatura", "faturas", "faturamento";
- localização e validação de CNPJs (com preferência pela transportadora);
- leitura de faturas em PDF (pdfplumber) e conversão para o CSV do portal;
- nomes de pastas e arquivos seguros para o Windows.

O CSV gerado segue o modelo que o importador de faturas do portal reconhece
(src/lib/invoice-sheet.ts): uma linha por CT-e, separador ";", UTF-8 com BOM,
datas dd/mm/aaaa e valores com vírgula decimal.
"""

from __future__ import annotations

import csv
import io
import re
import unicodedata
from collections import Counter
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path
from typing import Iterable, Sequence

# --------------------------------------------------------------------------------------
# Texto e palavras-chave
# --------------------------------------------------------------------------------------


def sem_acento(texto: str) -> str:
    """Minúsculas e sem acentos ("Faturação" -> "faturacao")."""
    decomposto = unicodedata.normalize("NFD", texto or "")
    return "".join(c for c in decomposto if not unicodedata.combining(c)).lower()


# "fat" como palavra isolada ou "fatur..." (fatura, faturas, faturamento, faturado).
# As bordas são "qualquer coisa que não seja letra": aceita "FAT 12345", "fat_123.pdf",
# "FAT-2026", "fatura123", "/faturas/", mas recusa "fatal", "fatia", "fato", "defatura".
PALAVRA_FATURA = re.compile(r"(?<![a-z])fat(?:ur[a-z]*)?(?![a-z])")


def tem_palavra_fatura(*textos: str | None) -> bool:
    """True se algum texto contém fat/fatura/faturas/faturamento (sem diferenciar acento)."""
    return any(PALAVRA_FATURA.search(sem_acento(t)) for t in textos if t)


# --------------------------------------------------------------------------------------
# CNPJ
# --------------------------------------------------------------------------------------

_CNPJ = re.compile(r"(?<![\d])(\d{2}\.?\d{3}\.?\d{3}/?\d{4}-?\d{2})(?![\d])")

# Rótulos que indicam a transportadora (quem emite/cobra a fatura).
_ROTULO_TRANSPORTADORA = re.compile(
    r"emitente|emissor|prestador|transportador|cedente|beneficiari|fornecedor|sacador"
)
# Rótulos que indicam a outra parte (Rede ANCORA ou clientes).
_ROTULO_OUTRA_PARTE = re.compile(
    r"tomador|sacado|pagador|destinat|remetente|cliente|filial|ancora|faturado para|devedor"
)


def somente_digitos(valor: str) -> str:
    return re.sub(r"\D", "", valor or "")


def cnpj_valido(cnpj: str) -> bool:
    """Confere os dígitos verificadores do CNPJ (evita confundir com outros números)."""
    d = somente_digitos(cnpj)
    if len(d) != 14 or d == d[0] * 14:
        return False

    def digito(base: str) -> str:
        pesos = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2][-len(base):]
        resto = sum(int(n) * p for n, p in zip(base, pesos)) % 11
        return "0" if resto < 2 else str(11 - resto)

    return d[12] == digito(d[:12]) and d[13] == digito(d[:13])


def formatar_cnpj(cnpj: str) -> str:
    d = somente_digitos(cnpj)
    return f"{d[:2]}.{d[2:5]}.{d[5:8]}/{d[8:12]}-{d[12:]}" if len(d) == 14 else cnpj


# CNPJs das empresas da Rede ANCORA (tomadoras do frete). Nunca são a transportadora.
# A comparação usa a raiz de 8 dígitos, então qualquer filial dessas empresas também fica de fora.
CNPJS_REDE_ANCORA: dict[str, str] = {
    "17524352000149": "Rede ANCORA AL",
    "09330294000194": "Rede ANCORA DF e GO",
    "07523452000105": "Rede ANCORA ES",
    "07523452000288": "Rede ANCORA ES (Ananindeua)",
    "15664953000121": "Rede ANCORA GO",
    "05916095000101": "Rede ANCORA MG",
    "14404395000100": "Rede ANCORA MS",
    "11864942000134": "Rede ANCORA MT",
    "08723151000180": "Rede ANCORA PE",
    "08058705000171": "Rede ANCORA PR",
    "09017015000137": "Rede ANCORA RJ",
    "07908936000164": "Rede ANCORA SC",
}
RAIZES_REDE_ANCORA: tuple[str, ...] = tuple(sorted({c[:8] for c in CNPJS_REDE_ANCORA}))


def eh_ancora(cnpj: str, raizes_ancora: Iterable[str]) -> bool:
    """CNPJ pertence à Rede ANCORA (compara a raiz de 8 dígitos ou o CNPJ completo)."""
    d = somente_digitos(cnpj)
    for raiz in (*RAIZES_REDE_ANCORA, *raizes_ancora):
        r = somente_digitos(raiz)
        if r and d.startswith(r[:8]) and (len(r) <= 8 or d == r):
            return True
    return False


def cnpjs_no_texto(texto: str) -> list[tuple[str, int]]:
    """Lista (cnpj, posição) dos CNPJs válidos no texto, na ordem em que aparecem."""
    achados = []
    for m in _CNPJ.finditer(texto or ""):
        d = somente_digitos(m.group(1))
        if cnpj_valido(d):
            achados.append((d, m.start()))
    return achados


def escolher_cnpj_transportadora(
    texto: str,
    raizes_ancora: Iterable[str] = (),
    preferidos: Sequence[str] = (),
) -> str | None:
    """Escolhe o CNPJ da transportadora num texto.

    Regras, nesta ordem: ignora CNPJs da Rede ANCORA; dá preferência aos CNPJs em
    ``preferidos`` (ex.: emitente das chaves de CT-e); depois ao CNPJ precedido de rótulo
    de emitente/prestador/transportadora/cedente; penaliza rótulos de tomador/sacado/
    destinatário; em empate fica o que aparece primeiro (cabeçalho do documento).
    """
    raizes = list(raizes_ancora)
    sem_acentos = sem_acento(texto or "")
    candidatos: dict[str, tuple[int, int]] = {}
    for cnpj, pos in cnpjs_no_texto(texto):
        if eh_ancora(cnpj, raizes):
            continue
        # Contexto: o trecho antes do CNPJ na mesma linha e na linha anterior.
        contexto = "\n".join(sem_acentos[max(0, pos - 160) : pos].split("\n")[-2:])
        ultima_linha = contexto.rsplit("\n", 1)[-1]
        pontos = 0
        if cnpj in preferidos:
            pontos += 100
        if _ROTULO_TRANSPORTADORA.search(ultima_linha):
            pontos += 20
        elif _ROTULO_TRANSPORTADORA.search(contexto):
            pontos += 10
        if _ROTULO_OUTRA_PARTE.search(ultima_linha):
            pontos -= 30
        elif _ROTULO_OUTRA_PARTE.search(contexto):
            pontos -= 5
        atual = candidatos.get(cnpj)
        if atual is None or pontos > atual[0]:
            candidatos[cnpj] = (pontos, atual[1] if atual else pos)
    if not candidatos:
        return None
    return sorted(candidatos.items(), key=lambda kv: (-kv[1][0], kv[1][1]))[0][0]


def cnpj_de_linhas(linhas: Sequence[Sequence[str]], raizes_ancora: Iterable[str] = ()) -> str | None:
    """CNPJ da transportadora numa planilha (CSV/XLSX já lidos como linhas de texto).

    Usa a coluna do cabeçalho com "CNPJ" + transportadora/emitente; senão qualquer coluna
    "CNPJ" que não seja de tomador/filial; senão procura em todo o conteúdo.
    """
    raizes = list(raizes_ancora)
    for i, linha in enumerate(linhas[:20]):
        nomes = [sem_acento(c) for c in linha]
        col = next(
            (j for j, n in enumerate(nomes) if "cnpj" in n and _ROTULO_TRANSPORTADORA.search(n)),
            None,
        )
        if col is None:
            col = next(
                (j for j, n in enumerate(nomes) if "cnpj" in n and not _ROTULO_OUTRA_PARTE.search(n)),
                None,
            )
        if col is None:
            continue
        valores = Counter()
        for dados in linhas[i + 1 :]:
            if col < len(dados):
                d = somente_digitos(re.sub(r"\.0+$", "", str(dados[col]).strip()))
                d = d.zfill(14) if 11 <= len(d) <= 14 else d
                if cnpj_valido(d) and not eh_ancora(d, raizes):
                    valores[d] += 1
        if valores:
            return valores.most_common(1)[0][0]
    texto = "\n".join(" ; ".join(str(c) for c in linha) for linha in linhas)
    return escolher_cnpj_transportadora(texto, raizes)


# --------------------------------------------------------------------------------------
# Leitura da fatura em PDF
# --------------------------------------------------------------------------------------

_DATA = r"(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})(?!\d)"
_DINHEIRO = r"(?:R\$\s*)?(\d{1,3}(?:\.\d{3})*,\d{2}|\d+,\d{2})(?!\d)"
# Chave de CT-e: 44 dígitos (às vezes impressa em grupos de 4 separados por espaço).
_CHAVE = re.compile(r"(?<!\d)((?:\d{4}[ .]?){10}\d{4})(?!\d)")


@dataclass
class Fatura:
    """Dados extraídos de uma fatura."""

    cnpj: str | None = None
    transportadora: str | None = None
    numero: str | None = None
    emissao: date | None = None
    vencimento: date | None = None
    valor_total: float | None = None
    ctes: list[str] = field(default_factory=list)
    tem_texto: bool = True
    avisos: list[str] = field(default_factory=list)

    @property
    def completa(self) -> bool:
        return bool(self.cnpj and self.numero and self.ctes)

    def pendencias(self) -> list[str]:
        faltas = []
        if not self.tem_texto:
            faltas.append("PDF sem texto (imagem digitalizada): precisa de OCR ou digitação")
        if not self.cnpj:
            faltas.append("CNPJ da transportadora não encontrado")
        if not self.numero:
            faltas.append("número da fatura não encontrado")
        if not self.ctes:
            faltas.append("CT-es não encontrados")
        return faltas + self.avisos


def _data(texto: str) -> date | None:
    m = re.search(_DATA, texto)
    if not m:
        return None
    dia, mes, ano = int(m.group(1)), int(m.group(2)), int(m.group(3))
    if ano < 100:
        ano += 2000
    try:
        return date(ano, mes, dia)
    except ValueError:
        return None


def _dinheiro(texto: str) -> float:
    return round(float(texto.replace(".", "").replace(",", ".")), 2)


def _valor_apos_rotulo(texto_sa: str, rotulo: str, padrao: str, janela: int = 80) -> str | None:
    """Primeiro ``padrao`` que aparece logo depois do ``rotulo`` (texto sem acentos)."""
    for m in re.finditer(rotulo, texto_sa):
        trecho = texto_sa[m.end() : m.end() + janela]
        achado = re.search(padrao, trecho)
        if achado:
            return achado.group(0)
    return None


def chave_cte_valida(chave: str) -> bool:
    """Chave de 44 dígitos do modelo 57 (CT-e) com dígito verificador correto."""
    if len(chave) != 44 or not chave.isdigit() or chave[20:22] != "57":
        return False
    pesos = [2, 3, 4, 5, 6, 7, 8, 9]
    soma = sum(int(d) * pesos[i % 8] for i, d in enumerate(reversed(chave[:43])))
    resto = soma % 11
    dv = 0 if resto < 2 else 11 - resto
    return int(chave[43]) == dv


def chaves_cte(texto: str) -> list[str]:
    vistas: dict[str, None] = {}
    for m in _CHAVE.finditer(texto or ""):
        chave = somente_digitos(m.group(1))
        if chave_cte_valida(chave):
            vistas.setdefault(chave, None)
    return list(vistas)


def numero_do_cte(ref: str) -> str:
    """Número do CT-e sem zeros à esquerda (da chave, posições 26 a 34, ou do próprio número)."""
    digitos = ref[25:34] if len(ref) == 44 else ref
    return digitos.lstrip("0") or "0"


_COL_CTE = re.compile(r"cte|ct-e|conhec|ctrc|dacte")
_COL_NAO_CTE = re.compile(r"data|emiss|venc|valor|vlr|total|frete|peso|serie|nf|nota|chave")


def _ctes_das_tabelas(tabelas: list[list[list[str | None]]]) -> tuple[list[str], list[str]]:
    """(chaves, números) de CT-e encontrados nas colunas de CT-e das tabelas."""
    chaves: dict[str, None] = {}
    numeros: dict[str, None] = {}
    for tabela in tabelas:
        coluna_num = coluna_chave = None
        for i, linha in enumerate(tabela):
            nomes = [sem_acento(c or "") for c in linha]
            if coluna_num is None and coluna_chave is None:
                for j, n in enumerate(nomes):
                    if "chave" in n and coluna_chave is None:
                        coluna_chave = j
                    elif _COL_CTE.search(n) and not _COL_NAO_CTE.search(n) and coluna_num is None:
                        coluna_num = j
                    elif re.fullmatch(r"\s*(n[o°º.]?|nro|num|numero)\s*(do\s*)?(cte|ct-e|ctrc|doc\w*)?\s*", n) and coluna_num is None:
                        coluna_num = j
                continue
            if coluna_chave is not None and coluna_chave < len(linha):
                for chave in chaves_cte(linha[coluna_chave] or ""):
                    chaves.setdefault(chave, None)
            if coluna_num is not None and coluna_num < len(linha):
                for parte in re.split(r"[\s,;/|]+", linha[coluna_num] or ""):
                    d = somente_digitos(parte)
                    if len(d) == 44 and chave_cte_valida(d):
                        chaves.setdefault(d, None)
                    elif 1 <= len(d) <= 9 and d.strip("0"):
                        numeros.setdefault(d.lstrip("0"), None)
    return list(chaves), list(numeros)


def _ctes_do_texto(texto: str) -> list[str]:
    """Números de CT-e no texto: "CT-e nº 123", "CTRC 123" ou linhas de uma lista de CT-es."""
    numeros: dict[str, None] = {}
    sa = sem_acento(texto)
    for m in re.finditer(r"\b(?:ct-?e|ctrc|conhecimento)s?\s*(?:n[o°º.]*|numero|nro)?\s*[:.\-]?\s*(\d{1,9})\b", sa):
        numeros.setdefault(m.group(1).lstrip("0") or "0", None)
    # Lista de CT-es: depois de uma linha de cabeçalho que fala em CT-e, linhas que começam
    # com um número seguido de data (ex.: "000123 01/12/2026 ...").
    dentro = False
    for linha in sa.splitlines():
        if re.search(r"\b(ct-?e|ctrc|conhecimento)", linha) and not re.search(r"\d{4,}", linha):
            dentro = True
            continue
        if dentro:
            m = re.match(r"\s*(\d{1,9})\s+" + _DATA, linha)
            if m:
                numeros.setdefault(m.group(1).lstrip("0") or "0", None)
            elif re.match(r"\s*total", linha):
                dentro = False
    numeros.pop("0", None)
    return list(numeros)


def _numero_fatura(sa: str) -> str | None:
    rotulos = [
        r"(?:numero|n[o°º.]*|nro)\s*(?:da\s*)?(?:fatura|duplicata)",
        r"(?:fatura|duplicata)\s*(?:de\s*(?:servico|frete|transporte)s?\s*)?(?:numero|n[o°º.]*|nro)",
        r"\bfatura\b",
        r"\bfat\b\.?",
    ]
    for rotulo in rotulos:
        for m in re.finditer(rotulo, sa):
            trecho = sa[m.end() : m.end() + 40].split("\n", 1)[0]
            achado = re.match(r"\s*[:.\-#]?\s*([a-z0-9][a-z0-9./\-]{0,24})", trecho)
            if not achado:
                continue
            valor = achado.group(1).rstrip(".-/")
            # Precisa ter dígito e não ser uma data, um CNPJ ou um valor em reais.
            if (
                re.search(r"\d", valor)
                and not re.fullmatch(_DATA, valor)
                and not cnpj_valido(valor)
                and not re.fullmatch(r"\d+,\d{2}", valor)
            ):
                return valor.upper()
    return None


def _nome_transportadora(texto: str, cnpj: str | None) -> str | None:
    linhas = [l.strip() for l in texto.splitlines()]
    for linha in linhas:
        m = re.match(r"(?i)\s*(raz[aã]o\s+social|transportadora|emitente|prestador|cedente)\s*[:\-]\s*(.+)", linha)
        if m and re.search(r"[A-Za-z]{3}", m.group(2)) and not _CNPJ.search(m.group(2)):
            return _limpar_nome(m.group(2))
    if not cnpj:
        return None
    for i, linha in enumerate(linhas):
        if any(d == cnpj for d, _ in cnpjs_no_texto(linha)):
            resto = _CNPJ.sub("", linha)
            resto = re.sub(r"(?i)cnpj|c\.n\.p\.j\.?|[:\-]", " ", resto)
            if len(re.findall(r"[A-Za-zÀ-ú]", resto)) >= 3:
                return _limpar_nome(resto)
            for anterior in reversed(linhas[max(0, i - 2) : i]):
                if len(re.findall(r"[A-Za-zÀ-ú]", anterior)) >= 3 and not re.search(r"\d{5,}", anterior):
                    return _limpar_nome(anterior)
    return None


def _limpar_nome(nome: str) -> str | None:
    nome = re.sub(r"\s+", " ", nome).strip(" -:;,.")
    nome = re.split(r"(?i)\s+(?:i\.?e\.?|inscri[cç][aã]o|insc\.|cnpj|fone|tel)\b", nome)[0]
    return nome[:60].strip() or None


def extrair_fatura_texto(
    texto: str,
    tabelas: list[list[list[str | None]]] | None = None,
    raizes_ancora: Iterable[str] = (),
) -> Fatura:
    """Extrai os dados da fatura a partir do texto (e das tabelas) de um PDF."""
    fatura = Fatura(tem_texto=bool((texto or "").strip()))
    if not fatura.tem_texto:
        return fatura
    raizes = list(raizes_ancora)
    sa = sem_acento(texto)

    chaves_tab, numeros_tab = _ctes_das_tabelas(tabelas or [])
    chaves = list(dict.fromkeys(chaves_tab + chaves_cte(texto)))
    # Chaves de CT-e ignorando as da Rede ANCORA (que não emite CT-e) e os emitentes delas.
    emitentes = Counter(c[6:20] for c in chaves if not eh_ancora(c[6:20], raizes))
    if chaves:
        fatura.ctes = chaves
    elif numeros_tab:
        fatura.ctes = numeros_tab
    else:
        fatura.ctes = _ctes_do_texto(texto)
    if numeros_tab and chaves and len(numeros_tab) > len(chaves):
        fatura.avisos.append(
            f"a fatura lista {len(numeros_tab)} CT-es mas só {len(chaves)} chaves; conferir"
        )

    preferidos = [c for c, _ in emitentes.most_common()]
    fatura.cnpj = escolher_cnpj_transportadora(texto, raizes, preferidos)
    if not fatura.cnpj and preferidos:
        fatura.cnpj = preferidos[0]
    fatura.transportadora = _nome_transportadora(texto, fatura.cnpj)
    fatura.numero = _numero_fatura(sa)

    data_emissao = _valor_apos_rotulo(sa, r"(?:data\s*(?:de\s*)?)?emissao", _DATA)
    data_venc = _valor_apos_rotulo(sa, r"vencimento|vence em|data\s*venc", _DATA)
    fatura.emissao = _data(data_emissao) if data_emissao else None
    fatura.vencimento = _data(data_venc) if data_venc else None

    for rotulo in (
        r"valor\s*total\s*(?:da\s*)?(?:fatura|duplicata|a\s*pagar|liquido|geral)",
        r"total\s*(?:da\s*)?(?:fatura|duplicata|a\s*pagar|geral|liquido)",
        r"valor\s*(?:a\s*pagar|liquido|da\s*fatura|do\s*documento|cobrado)",
        r"valor\s*total",
        r"\btotal\b",
    ):
        valor = _valor_apos_rotulo(sa, rotulo, _DINHEIRO, janela=60)
        if valor:
            fatura.valor_total = _dinheiro(re.search(_DINHEIRO, valor).group(1))
            break
    return fatura


def extrair_fatura_pdf(origem: str | Path | bytes, raizes_ancora: Iterable[str] = ()) -> Fatura:
    """Lê um PDF (caminho ou bytes) com pdfplumber: tabelas primeiro, texto como apoio."""
    import pdfplumber  # importado aqui para os testes de texto não dependerem dele

    arquivo = io.BytesIO(origem) if isinstance(origem, (bytes, bytearray)) else origem
    partes: list[str] = []
    tabelas: list[list[list[str | None]]] = []
    with pdfplumber.open(arquivo) as pdf:
        for pagina in pdf.pages:
            partes.append(pagina.extract_text() or "")
            try:
                tabelas.extend(pagina.extract_tables() or [])
            except Exception:  # tabela malformada não impede a leitura do texto
                pass
    return extrair_fatura_texto("\n".join(partes), tabelas, raizes_ancora)


# --------------------------------------------------------------------------------------
# CSV no modelo do portal
# --------------------------------------------------------------------------------------

CABECALHO_PORTAL = [
    "CNPJ Transportadora",
    "Número da Fatura",
    "Número CT-e",
    "Data de Emissão",
    "Data de Vencimento",
    "Valor Total",
]


def _fmt_data(d: date | None) -> str:
    return d.strftime("%d/%m/%Y") if d else ""


def _fmt_valor(v: float | None) -> str:
    return f"{v:.2f}".replace(".", ",") if v is not None else ""


def linhas_csv_portal(faturas: Sequence[Fatura]) -> list[list[str]]:
    """Uma linha por CT-e. Fatura sem CT-e sai com a coluna do CT-e vazia (para preencher)."""
    linhas = [list(CABECALHO_PORTAL)]
    for f in faturas:
        comum = [
            formatar_cnpj(f.cnpj) if f.cnpj else "",
            f.numero or "",
        ]
        fim = [_fmt_data(f.emissao), _fmt_data(f.vencimento), _fmt_valor(f.valor_total)]
        for cte in f.ctes or [""]:
            linhas.append(comum + [cte] + fim)
    return linhas


def csv_portal_bytes(faturas: Sequence[Fatura]) -> bytes:
    """CSV ";" em UTF-8 com BOM (o portal remove o BOM; o Excel reconhece os acentos)."""
    saida = io.StringIO()
    escritor = csv.writer(saida, delimiter=";", lineterminator="\r\n", quoting=csv.QUOTE_MINIMAL)
    escritor.writerows(linhas_csv_portal(faturas))
    return saida.getvalue().encode("utf-8-sig")


# --------------------------------------------------------------------------------------
# Nomes de pastas e arquivos (Windows)
# --------------------------------------------------------------------------------------

_PROIBIDOS = re.compile(r'[<>:"/\\|?*\x00-\x1f]')
_RESERVADOS = {"CON", "PRN", "AUX", "NUL", *(f"COM{i}" for i in range(1, 10)), *(f"LPT{i}" for i in range(1, 10))}
PASTA_SEM_CNPJ = "_SEM_CNPJ"


def nome_seguro(nome: str, limite: int = 80) -> str:
    """Remove caracteres proibidos no Windows, espaços repetidos e pontos/espaços finais."""
    limpo = _PROIBIDOS.sub(" ", nome or "")
    limpo = re.sub(r"\s+", " ", limpo).strip().rstrip(". ")
    if limpo.split(".")[0].upper() in _RESERVADOS:
        limpo = "_" + limpo
    return limpo[:limite].rstrip(". ") or "_"


def nome_pasta_transportadora(cnpj: str | None, nome: str | None = None) -> str:
    """"12345678000190 - RAPIDO VELOSTER"; sem CNPJ -> "_SEM_CNPJ"."""
    d = somente_digitos(cnpj or "")
    if len(d) != 14:
        return PASTA_SEM_CNPJ
    if nome:
        nome_limpo = nome_seguro(sem_acento(nome).upper(), 50)
        if nome_limpo and nome_limpo != "_":
            return f"{d} - {nome_limpo}"
    return d


def pasta_existente_do_cnpj(base: Path, cnpj: str | None) -> Path | None:
    """Pasta já criada para o CNPJ (mesmo que com outro nome), para não duplicar."""
    d = somente_digitos(cnpj or "")
    if len(d) != 14 or not base.is_dir():
        return None
    for p in sorted(base.iterdir()):
        if p.is_dir() and p.name[:14] == d:
            return p
    return None


def nome_arquivo(original: str, recebido: date, limite: int = 100) -> str:
    """"aaaa-mm-dd_<nome original>", seguro para o Windows e com a extensão preservada."""
    nome = nome_seguro(original, 200)  # "/" e "\\" viram espaço: nunca sai da pasta
    raiz, ponto, ext = nome.rpartition(".")
    if not ponto or not re.fullmatch(r"[A-Za-z0-9]{1,5}", ext):
        raiz, ext = nome, ""
    ext = ("." + ext.lower()) if ext else ""
    prefixo = recebido.strftime("%Y-%m-%d_")
    if raiz.startswith(prefixo):
        prefixo = ""
    raiz = raiz[: max(10, limite - len(prefixo) - len(ext))].rstrip(". ")
    return f"{prefixo}{raiz}{ext}"


def caminho_livre(pasta: Path, nome: str) -> Path:
    """Caminho que não sobrescreve um arquivo existente (acrescenta _2, _3...)."""
    alvo = pasta / nome
    if not alvo.exists():
        return alvo
    raiz, ext = (alvo.stem, alvo.suffix)
    n = 2
    while (pasta / f"{raiz}_{n}{ext}").exists():
        n += 1
    return pasta / f"{raiz}_{n}{ext}"
