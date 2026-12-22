"""Baixa as faturas de frete recebidas no Outlook e organiza por transportadora.

Lê (somente leitura) os e-mails do Outlook instalado no computador, procura faturas
("fat", "fatura", "faturas", "faturamento") no assunto, nos anexos e nos links, salva os
arquivos em uma pasta por transportadora (CNPJ) e converte as faturas em PDF para o CSV
de importação do portal de auditoria de fretes da Rede ANCORA.

Uso básico (no Prompt de Comando):

    python baixar_faturas.py
    python baixar_faturas.py --simular --verbose
    python baixar_faturas.py --desde 01/12/2026 --pasta "Caixa de Entrada/Faturas"

Nada é enviado, movido, apagado ou marcado como lido no Outlook.
"""

from __future__ import annotations

import argparse
import hashlib
import html
import json
import logging
import os
import re
import sys
import tempfile
import time
import zipfile
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import parse_qs, unquote, urljoin, urlparse

sys.path.insert(0, str(Path(__file__).resolve().parent))

import fatura_pdf as fp  # noqa: E402

DESTINO_PADRAO = (
    r"C:\Users\Ana de Transporte\Rede ANCORA\Logística Nacional - Documentos"
    r"\Logística Nacional\Transportes\XML CT-e\FATURAS"
)
DIAS_PRIMEIRA_EXECUCAO = 30
MARGEM_DIAS = 2  # relê os últimos dias para não perder e-mails que chegaram atrasados
MAX_TENTATIVAS = 5  # tentativas para e-mails que deram erro (rede fora do ar etc.)
TIPOS = {".csv", ".xlsx", ".xls", ".pdf", ".zip"}
TAMANHO_MAXIMO = 50 * 1024 * 1024
OL_MAIL = 43  # olMail
OL_INBOX = 6  # olFolderInbox
OL_BY_VALUE = 1  # anexo comum (não é link nem item do Outlook)

log = logging.getLogger("baixar_faturas")


# --------------------------------------------------------------------------------------
# Utilidades
# --------------------------------------------------------------------------------------


def caminho_longo(p: Path) -> str:
    """No Windows, usa o prefixo \\\\?\\ para caminhos com mais de 240 caracteres."""
    s = str(p.absolute())
    if os.name == "nt" and len(s) >= 240 and not s.startswith("\\\\?\\"):
        return "\\\\?\\" + s
    return s


def sha256(dados: bytes) -> str:
    return hashlib.sha256(dados).hexdigest()


def tipo_por_conteudo(dados: bytes, nome: str = "", content_type: str = "") -> str | None:
    """Extensão (".pdf", ".xlsx", ".xls", ".zip", ".csv", ".html") pelo conteúdo do arquivo."""
    if dados.startswith(b"%PDF"):
        return ".pdf"
    if dados.startswith(b"PK\x03\x04"):
        try:
            with zipfile.ZipFile(_bytes_io(dados)) as z:
                if any(n.startswith("xl/") for n in z.namelist()):
                    return ".xlsx"
        except zipfile.BadZipFile:
            return None
        return ".zip"
    if dados.startswith(b"\xd0\xcf\x11\xe0"):
        return ".xls"
    inicio = dados[:2048].lstrip(b"\xef\xbb\xbf \t\r\n").lower()
    if inicio.startswith((b"<!doctype html", b"<html", b"<head", b"<body")) or "html" in content_type:
        return ".html"
    ext = Path(nome).suffix.lower()
    if ext in (".csv", ".txt") or "csv" in content_type or "text/plain" in content_type:
        return ".csv"
    try:
        amostra = dados[:4096].decode("utf-8")
    except UnicodeDecodeError:
        amostra = dados[:4096].decode("latin-1")
    linhas = [l for l in amostra.splitlines() if l.strip()][:5]
    if len(linhas) >= 2 and all((";" in l or "," in l or "\t" in l) for l in linhas):
        return ".csv"
    return None


def _bytes_io(dados: bytes):
    import io

    return io.BytesIO(dados)


def ler_linhas_planilha(dados: bytes, ext: str) -> list[list[str]]:
    """Linhas de texto de um CSV ou XLSX (para achar o CNPJ da transportadora)."""
    if ext == ".csv":
        try:
            texto = dados.decode("utf-8-sig")
        except UnicodeDecodeError:
            texto = dados.decode("cp1252", errors="replace")
        amostra = texto[:4096]
        sep = max([";", ",", "\t", "|"], key=amostra.count)
        import csv

        return [list(l) for l in csv.reader(texto.splitlines(), delimiter=sep)]
    if ext == ".xlsx":
        from openpyxl import load_workbook

        wb = load_workbook(_bytes_io(dados), read_only=True, data_only=True)
        linhas: list[list[str]] = []
        for ws in wb.worksheets:
            for row in ws.iter_rows(values_only=True):
                linhas.append(["" if v is None else str(v) for v in row])
                if len(linhas) > 5000:
                    break
        return linhas
    return []


# --------------------------------------------------------------------------------------
# Controle (o que já foi baixado) e relatório
# --------------------------------------------------------------------------------------


class Controle:
    """Arquivo _controle/processados.json com e-mails, links e arquivos já tratados."""

    def __init__(self, base: Path, simular: bool):
        self.pasta = base / "_controle"
        self.arquivo = self.pasta / "processados.json"
        self.simular = simular
        self.dados = {"ultima_execucao": None, "emails": {}, "links": {}, "hashes": {}, "pendentes": {}}
        if self.arquivo.exists():
            with open(caminho_longo(self.arquivo), encoding="utf-8") as f:
                self.dados.update(json.load(f))

    def ja_processado(self, entry_id: str) -> bool:
        return entry_id in self.dados["emails"]

    def marcar_email(self, entry_id: str, assunto: str, ok: bool) -> None:
        if ok:
            self.dados["emails"][entry_id] = datetime.now().isoformat(timespec="seconds")
            self.dados["pendentes"].pop(entry_id, None)
        else:
            tentativas = self.dados["pendentes"].get(entry_id, {}).get("tentativas", 0) + 1
            if tentativas >= MAX_TENTATIVAS:
                log.warning("Desistindo do e-mail após %d tentativas: %s", tentativas, assunto)
                self.dados["emails"][entry_id] = datetime.now().isoformat(timespec="seconds")
                self.dados["pendentes"].pop(entry_id, None)
            else:
                self.dados["pendentes"][entry_id] = {"assunto": assunto, "tentativas": tentativas}

    def salvar(self) -> None:
        if self.simular:
            return
        self.dados["ultima_execucao"] = datetime.now().isoformat(timespec="seconds")
        self.pasta.mkdir(parents=True, exist_ok=True)
        tmp = self.arquivo.with_suffix(".tmp")
        with open(caminho_longo(tmp), "w", encoding="utf-8") as f:
            json.dump(self.dados, f, ensure_ascii=False, indent=1)
        os.replace(caminho_longo(tmp), caminho_longo(self.arquivo))


@dataclass
class Mensagem:
    entry_id: str
    recebido: datetime
    remetente: str
    email_remetente: str
    assunto: str
    corpo: str
    html: str


class Relatorio:
    COLUNAS = ["Data e-mail", "Remetente", "Assunto", "Arquivo", "Origem", "CNPJ", "Pasta", "Situação", "Detalhe"]

    def __init__(self, base: Path, simular: bool):
        self.arquivo = base / "_controle" / f"relatorio_{date.today():%Y-%m-%d}.csv"
        self.simular = simular
        self.linhas: list[list[str]] = []

    def add(self, msg: Mensagem, arquivo: str, origem: str, cnpj: str | None, pasta: str, situacao: str, detalhe: str = "") -> None:
        linha = [
            msg.recebido.strftime("%d/%m/%Y %H:%M"),
            msg.remetente,
            msg.assunto,
            arquivo,
            origem,
            fp.formatar_cnpj(cnpj) if cnpj else "",
            pasta,
            situacao,
            detalhe,
        ]
        self.linhas.append(linha)
        nivel = logging.WARNING if situacao in ("erro", "conferir", "baixar manualmente") else logging.INFO
        log.log(nivel, "[%s] %s %s %s", situacao, arquivo or origem, ("-> " + pasta) if pasta else "", detalhe)

    def salvar(self) -> None:
        if self.simular or not self.linhas:
            return
        import csv

        self.arquivo.parent.mkdir(parents=True, exist_ok=True)
        novo = not self.arquivo.exists()
        with open(caminho_longo(self.arquivo), "a", encoding="utf-8-sig" if novo else "utf-8", newline="") as f:
            w = csv.writer(f, delimiter=";", lineterminator="\r\n")
            if novo:
                w.writerow(self.COLUNAS)
            w.writerows(self.linhas)

    def resumo(self) -> str:
        from collections import Counter

        cont = Counter(l[7] for l in self.linhas)
        partes = [f"{k}: {v}" for k, v in sorted(cont.items())] or ["nenhum arquivo novo"]
        texto = ["", "===== RESUMO =====", " | ".join(partes)]
        atencao = [l for l in self.linhas if l[7] in ("conferir", "baixar manualmente", "erro") or l[6] == fp.PASTA_SEM_CNPJ]
        if atencao:
            texto.append("Itens que precisam de atenção:")
            for l in atencao:
                texto.append(f"  - [{l[7]}] {l[0]} | {l[1]} | {l[2][:60]} | {l[3] or l[4]} | {l[8]}")
        if not self.simular and self.linhas:
            texto.append(f"Relatório: {self.arquivo}")
        return "\n".join(texto)


# --------------------------------------------------------------------------------------
# Links
# --------------------------------------------------------------------------------------


class _Links(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.links: list[tuple[str, str]] = []
        self._href: str | None = None
        self._texto: list[str] = []
        self.tem_senha = False
        self.tem_form = False

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == "a" and a.get("href"):
            self._href, self._texto = a["href"], []
        elif tag == "input" and (a.get("type") or "").lower() == "password":
            self.tem_senha = True
        elif tag == "form":
            self.tem_form = True

    def handle_data(self, data):
        if self._href is not None:
            self._texto.append(data)

    def handle_endtag(self, tag):
        if tag == "a" and self._href is not None:
            self.links.append((self._href.strip(), " ".join("".join(self._texto).split())))
            self._href = None


def analisar_html(texto: str) -> _Links:
    p = _Links()
    try:
        p.feed(texto or "")
    except Exception:  # HTML quebrado: fica com o que deu para ler
        pass
    return p


def desembrulhar_url(url: str) -> str:
    """Tira o "Links seguros" do Outlook/Defender (safelinks...?url=...)."""
    url = html.unescape(url.strip())
    alvo = urlparse(url)
    if "safelinks.protection.outlook.com" in alvo.netloc or "urldefense" in alvo.netloc:
        q = parse_qs(alvo.query)
        if q.get("url"):
            return unquote(q["url"][0])
    return url


def extensao_url(url: str) -> str:
    caminho = unquote(urlparse(url).path).lower()
    ext = Path(caminho).suffix
    if ext in TIPOS:
        return ext
    q = unquote(urlparse(url).query).lower()
    m = re.search(r"\.(csv|xlsx|xls|pdf|zip)\b", q)
    return "." + m.group(1) if m else ""


_IGNORAR_LINK = re.compile(r"unsubscribe|descadastr|optout|opt-out|facebook\.com|instagram\.com|linkedin\.com|twitter\.com|x\.com/|youtube\.com|wa\.me|whatsapp", re.I)


def links_da_mensagem(msg: Mensagem, mensagem_casou: bool) -> list[tuple[str, str]]:
    """Links (url, texto) a seguir: com palavra de fatura na URL/texto, ou de arquivo."""
    candidatos: list[tuple[str, str]] = []
    if msg.html:
        candidatos = analisar_html(msg.html).links
    if not candidatos:
        candidatos = [(u, "") for u in re.findall(r"https?://[^\s<>\"']+", msg.corpo or "")]
    escolhidos: dict[str, str] = {}
    for href, texto in candidatos:
        url = desembrulhar_url(href).rstrip(").,;>")
        if not url.lower().startswith(("http://", "https://")) or _IGNORAR_LINK.search(url):
            continue
        if fp.tem_palavra_fatura(unquote(url), texto) or (mensagem_casou and extensao_url(url)):
            escolhidos.setdefault(url, texto)
    return list(escolhidos.items())


class BaixarManualmente(Exception):
    """Link exige login ou expirou: não tentamos entrar, a pessoa baixa manualmente."""


class Baixador:
    def __init__(self, timeout: int = 60):
        import requests
        from requests.adapters import HTTPAdapter
        from urllib3.util.retry import Retry

        self.requests = requests
        self.sessao = requests.Session()
        retry = Retry(total=3, backoff_factor=1.5, status_forcelist=(429, 500, 502, 503, 504), allowed_methods=("GET", "HEAD"))
        self.sessao.mount("https://", HTTPAdapter(max_retries=retry))
        self.sessao.mount("http://", HTTPAdapter(max_retries=retry))
        self.sessao.headers["User-Agent"] = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) baixar-faturas/1.0"
        self.timeout = (15, timeout)

    def baixar(self, url: str) -> tuple[bytes, str, str]:
        """(conteúdo, nome do arquivo, content-type)."""
        r = self.sessao.get(url, timeout=self.timeout, allow_redirects=True, stream=True)
        if r.status_code in (401, 403, 407):
            raise BaixarManualmente(f"o site respondeu {r.status_code} (acesso restrito)")
        if r.status_code in (404, 410):
            raise BaixarManualmente(f"link não encontrado ou expirado ({r.status_code})")
        r.raise_for_status()
        dados = bytearray()
        for bloco in r.iter_content(65536):
            dados.extend(bloco)
            if len(dados) > TAMANHO_MAXIMO:
                raise ValueError("arquivo maior que 50 MB")
        ctype = (r.headers.get("Content-Type") or "").lower()
        nome = _nome_content_disposition(r.headers.get("Content-Disposition") or "")
        if not nome:
            nome = Path(unquote(urlparse(r.url).path)).name or "fatura"
        if re.search(r"/(login|signin|entrar|auth|sso)\b", urlparse(r.url).path, re.I) and "html" in ctype:
            raise BaixarManualmente("o link redirecionou para uma página de login")
        return bytes(dados), nome, ctype


def _nome_content_disposition(cd: str) -> str:
    m = re.search(r"filename\*\s*=\s*([^']*)''([^;]+)", cd, re.I)
    if m:
        return unquote(m.group(2).strip().strip('"'), encoding=m.group(1) or "utf-8", errors="replace")
    m = re.search(r'filename\s*=\s*"([^"]+)"|filename\s*=\s*([^;]+)', cd, re.I)
    if m:
        nome = (m.group(1) or m.group(2) or "").strip()
        try:  # alguns servidores mandam UTF-8 interpretado como latin-1
            nome = nome.encode("latin-1").decode("utf-8")
        except (UnicodeEncodeError, UnicodeDecodeError):
            pass
        return nome
    return ""


# --------------------------------------------------------------------------------------
# Processamento
# --------------------------------------------------------------------------------------


class Processador:
    def __init__(self, args, controle: Controle, relatorio: Relatorio):
        self.args = args
        self.base = Path(args.destino)
        self.controle = controle
        self.relatorio = relatorio
        self.raizes_ancora = args.cnpj_ancora
        self._baixador: Baixador | None = None

    @property
    def baixador(self) -> Baixador:
        if self._baixador is None:
            self._baixador = Baixador(self.args.timeout)
        return self._baixador

    # ---- e-mail ----
    def processar_mensagem(self, msg: Mensagem, anexos: list[tuple[str, bytes]], nomes_anexos: list[str]) -> bool:
        """Retorna False se houve erro que vale tentar de novo na próxima execução."""
        casou = fp.tem_palavra_fatura(msg.assunto, *nomes_anexos)
        links = links_da_mensagem(msg, casou)
        if not casou and not links:
            return True
        log.info("E-mail %s | %s | %s", msg.recebido.strftime("%d/%m/%Y %H:%M"), msg.remetente, msg.assunto)
        cnpj_email = fp.escolher_cnpj_transportadora(f"{msg.assunto}\n{msg.corpo}", self.raizes_ancora)
        ok = True
        for nome, dados in anexos:
            try:
                self.processar_arquivo(msg, nome, dados, "anexo", cnpj_email)
            except Exception as e:  # um anexo ruim não para a execução
                log.debug("Detalhe do erro", exc_info=True)
                self.relatorio.add(msg, nome, "anexo", None, "", "erro", str(e))
        for url, texto in links:
            try:
                ok &= self.processar_link(msg, url, cnpj_email)
            except Exception as e:
                log.debug("Detalhe do erro", exc_info=True)
                self.relatorio.add(msg, "", f"link {url}", None, "", "erro", str(e))
                ok = False
        return ok

    def processar_link(self, msg: Mensagem, url: str, cnpj_email: str | None, nivel: int = 0) -> bool:
        links_feitos = self.controle.dados["links"]
        if url in links_feitos:
            log.debug("Link já baixado antes: %s", url)
            return True
        try:
            dados, nome, ctype = self.baixador.baixar(url)
        except BaixarManualmente as e:
            self.relatorio.add(msg, "", f"link {url}", cnpj_email, "", "baixar manualmente", str(e))
            return True
        except self.baixador.requests.RequestException as e:
            self.relatorio.add(msg, "", f"link {url}", cnpj_email, "", "erro", f"falha ao baixar: {e}")
            return False
        tipo = tipo_por_conteudo(dados, nome, ctype)
        if tipo == ".html":
            pagina = analisar_html(dados.decode("utf-8", errors="replace"))
            if pagina.tem_senha or (pagina.tem_form and re.search(rb"(?i)senha|password|login", dados)):
                self.relatorio.add(msg, "", f"link {url}", cnpj_email, "", "baixar manualmente", "a página pede login")
                return True
            arquivos = []
            for href, texto in pagina.links:
                alvo = desembrulhar_url(urljoin(url, href))
                if alvo.startswith("http") and (extensao_url(alvo) or (fp.tem_palavra_fatura(texto, unquote(alvo)) and re.search(r"(?i)download|baixar", texto + alvo))):
                    arquivos.append(alvo)
            arquivos = list(dict.fromkeys(arquivos))
            if nivel > 0 or not arquivos:
                self.relatorio.add(msg, "", f"link {url}", cnpj_email, "", "baixar manualmente", "o link abre uma página sem arquivo de fatura")
                return True
            ok = True
            for alvo in arquivos:
                ok &= self.processar_link(msg, alvo, cnpj_email, nivel + 1)
            if ok and not self.args.simular:
                links_feitos[url] = datetime.now().isoformat(timespec="seconds")
            return ok
        if tipo not in TIPOS:
            self.relatorio.add(msg, nome, f"link {url}", cnpj_email, "", "baixar manualmente", f"tipo de arquivo não reconhecido ({ctype or 'sem tipo'})")
            return True
        if not Path(nome).suffix.lower() in TIPOS:
            nome = Path(nome).stem + tipo
        self.processar_arquivo(msg, nome, dados, f"link {url}", cnpj_email, tipo)
        if not self.args.simular:
            links_feitos[url] = datetime.now().isoformat(timespec="seconds")
        return True

    # ---- arquivos ----
    def processar_arquivo(self, msg: Mensagem, nome: str, dados: bytes, origem: str, cnpj_email: str | None, tipo: str | None = None) -> None:
        tipo = tipo or tipo_por_conteudo(dados, nome) or Path(nome).suffix.lower()
        if tipo == ".zip":
            with zipfile.ZipFile(_bytes_io(dados)) as z:
                for info in z.infolist():
                    interno = Path(info.filename.replace("\\", "/")).name
                    if info.is_dir() or Path(interno).suffix.lower() not in TIPOS - {".zip"}:
                        continue
                    if info.file_size > TAMANHO_MAXIMO:
                        self.relatorio.add(msg, interno, f"{origem} (zip {nome})", None, "", "erro", "arquivo maior que 50 MB")
                        continue
                    self.processar_arquivo(msg, interno, z.read(info), f"{origem} (zip {nome})", cnpj_email)
            return
        if tipo not in TIPOS:
            return
        hash_ = sha256(dados)
        if hash_ in self.controle.dados["hashes"]:
            log.info("Arquivo idêntico já baixado antes (%s), ignorado: %s", self.controle.dados["hashes"][hash_], nome)
            return

        fatura: fp.Fatura | None = None
        cnpj: str | None = None
        transportadora: str | None = None
        detalhe = ""
        if tipo == ".pdf":
            try:
                fatura = fp.extrair_fatura_pdf(dados, self.raizes_ancora)
                cnpj, transportadora = fatura.cnpj, fatura.transportadora
            except Exception as e:
                detalhe = f"não foi possível ler o PDF: {e}"
        elif tipo in (".csv", ".xlsx"):
            try:
                cnpj = fp.cnpj_de_linhas(ler_linhas_planilha(dados, tipo), self.raizes_ancora)
            except Exception as e:
                detalhe = f"não foi possível ler a planilha: {e}"
        if not cnpj:
            cnpj = fp.escolher_cnpj_transportadora(nome.replace("_", " "), self.raizes_ancora) or cnpj_email
        if not transportadora:
            transportadora = msg.remetente if msg.remetente and "@" not in msg.remetente else None

        pasta = self.pasta_transportadora(cnpj, transportadora)
        destino = fp.caminho_livre(pasta, fp.nome_arquivo(nome, msg.recebido.date()))
        nome_pasta = pasta.name
        if not self.args.simular:
            pasta.mkdir(parents=True, exist_ok=True)
            with open(caminho_longo(destino), "wb") as f:
                f.write(dados)
        # Na simulação o controle não é gravado; guardar em memória evita contar duplicados.
        self.controle.dados["hashes"][hash_] = str(destino.relative_to(self.base))

        if fatura is None:
            situacao = "conferir" if (detalhe or nome_pasta == fp.PASTA_SEM_CNPJ) else "baixado"
            if nome_pasta == fp.PASTA_SEM_CNPJ:
                detalhe = (detalhe + "; " if detalhe else "") + "transportadora (CNPJ) não identificada"
            self.relatorio.add(msg, destino.name, origem, cnpj, nome_pasta, situacao, detalhe)
            return

        if not fatura.cnpj and cnpj:
            fatura.cnpj = cnpj
            fatura.avisos.append("CNPJ tirado do e-mail/nome do arquivo")
        pendencias = fatura.pendencias()
        csv_dest = destino.with_suffix(".csv")
        if pendencias:
            csv_dest = destino.with_name(destino.stem + "_CONFERIR.csv")
        csv_dest = fp.caminho_livre(pasta, csv_dest.name)
        if not self.args.simular and fatura.tem_texto:
            with open(caminho_longo(csv_dest), "wb") as f:
                f.write(fp.csv_portal_bytes([fatura]))
        resumo = f"fatura {fatura.numero or '?'}, {len(fatura.ctes)} CT-e(s)"
        if fatura.valor_total is not None:
            resumo += f", total R$ {fatura.valor_total:.2f}".replace(".", ",")
        self.relatorio.add(
            msg,
            csv_dest.name if fatura.tem_texto else destino.name,
            origem,
            fatura.cnpj,
            nome_pasta,
            "conferir" if pendencias else "convertido",
            resumo + ("; " + "; ".join(pendencias) if pendencias else ""),
        )

    def pasta_transportadora(self, cnpj: str | None, nome: str | None) -> Path:
        existente = fp.pasta_existente_do_cnpj(self.base, cnpj)
        return existente or self.base / fp.nome_pasta_transportadora(cnpj, nome)


# --------------------------------------------------------------------------------------
# Outlook (somente leitura)
# --------------------------------------------------------------------------------------


def abrir_outlook():
    try:
        import win32com.client  # pywin32: só existe no Windows
    except ImportError:
        sys.exit("Este script precisa do Windows com o Outlook instalado e do pacote pywin32 (pip install -r requirements.txt).")
    return win32com.client.Dispatch("Outlook.Application").GetNamespace("MAPI")


def localizar_pasta(ns, caminho: str | None):
    """Pasta do Outlook: padrão = Caixa de Entrada. Aceita "Loja/Pasta/Subpasta" ou "Pasta/Subpasta"."""
    inbox = ns.GetDefaultFolder(OL_INBOX)
    if not caminho:
        return inbox
    partes = [p for p in re.split(r"[\\/]", caminho) if p.strip()]
    norm = lambda s: fp.sem_acento(s).strip()  # noqa: E731
    lojas = {norm(ns.Folders.Item(i).Name): ns.Folders.Item(i) for i in range(1, ns.Folders.Count + 1)}
    if norm(partes[0]) in lojas:
        atual, partes = lojas[norm(partes[0])], partes[1:]
    elif norm(partes[0]) in (norm(inbox.Name), "caixa de entrada", "inbox"):
        atual, partes = inbox, partes[1:]
    else:
        atual = inbox.Parent
    for parte in partes:
        filhos = {norm(atual.Folders.Item(i).Name): atual.Folders.Item(i) for i in range(1, atual.Folders.Count + 1)}
        if norm(parte) not in filhos:
            sys.exit(f"Pasta do Outlook não encontrada: {parte!r} (dentro de {atual.Name!r}). Disponíveis: {', '.join(f.Name for f in filhos.values())}")
        atual = filhos[norm(parte)]
    return atual


def percorrer_pastas(pasta, recursivo: bool):
    yield pasta
    if recursivo:
        for i in range(1, pasta.Folders.Count + 1):
            yield from percorrer_pastas(pasta.Folders.Item(i), True)


def itens_desde(pasta, desde: datetime, usar_filtro: bool):
    """E-mails recebidos a partir de ``desde``, do mais novo para o mais antigo."""
    itens = pasta.Items
    if usar_filtro:
        try:
            import locale

            locale.setlocale(locale.LC_TIME, "")  # formato de data do Windows (ex.: 22/12/2026)
            margem = desde - timedelta(days=1)
            itens = itens.Restrict(f"[ReceivedTime] >= '{margem.strftime('%x')} 00:00'")
        except Exception as e:
            log.debug("Filtro do Outlook falhou (%s); percorrendo os itens em ordem de data.", e)
    itens.Sort("[ReceivedTime]", True)
    item = itens.GetFirst()
    while item is not None:
        try:
            if item.Class == OL_MAIL:
                recebido = _para_datetime(item.ReceivedTime)
                if recebido < desde:
                    break  # está em ordem decrescente: o resto é mais antigo
                yield item, recebido
        except Exception as e:
            log.debug("Item ignorado: %s", e)
        item = itens.GetNext()


def _para_datetime(valor) -> datetime:
    return datetime(valor.year, valor.month, valor.day, valor.hour, valor.minute, valor.second)


def _texto_seguro(func, padrao=""):
    try:
        return func() or padrao
    except Exception:
        return padrao


def ler_mensagem(item, recebido: datetime) -> Mensagem:
    return Mensagem(
        entry_id=item.EntryID,
        recebido=recebido,
        remetente=_texto_seguro(lambda: item.SenderName),
        email_remetente=_texto_seguro(lambda: item.SenderEmailAddress),
        assunto=_texto_seguro(lambda: item.Subject),
        corpo=_texto_seguro(lambda: item.Body),
        html=_texto_seguro(lambda: item.HTMLBody),
    )


def ler_anexos(item, tmpdir: Path) -> tuple[list[tuple[str, bytes]], list[str]]:
    """(anexos de fatura já lidos, nomes de todos os anexos). Ignora imagens e links."""
    anexos, nomes = [], []
    for i in range(1, item.Attachments.Count + 1):
        att = item.Attachments.Item(i)
        nome = _texto_seguro(lambda: att.FileName) or f"anexo_{i}"
        nomes.append(nome)
        if att.Type != OL_BY_VALUE or Path(nome).suffix.lower() not in TIPOS:
            continue
        tmp = tmpdir / f"{i}_{fp.nome_seguro(nome, 60)}"
        att.SaveAsFile(str(tmp))  # cópia temporária; o e-mail não é alterado
        anexos.append((nome, tmp.read_bytes()))
        tmp.unlink(missing_ok=True)
    return anexos, nomes


def executar(args) -> int:
    base = Path(args.destino)
    if not args.simular:
        base.mkdir(parents=True, exist_ok=True)
    controle = Controle(base, args.simular)
    relatorio = Relatorio(base, args.simular)
    proc = Processador(args, controle, relatorio)

    if args.desde:
        desde = datetime.strptime(args.desde, "%d/%m/%Y")
    elif controle.dados.get("ultima_execucao"):
        desde = datetime.fromisoformat(controle.dados["ultima_execucao"]) - timedelta(days=MARGEM_DIAS)
    else:
        desde = datetime.now() - timedelta(days=DIAS_PRIMEIRA_EXECUCAO)
    log.info("Lendo e-mails recebidos desde %s%s", desde.strftime("%d/%m/%Y %H:%M"), " (SIMULAÇÃO: nada será gravado)" if args.simular else "")

    ns = abrir_outlook()
    raiz = localizar_pasta(ns, args.pasta)
    vistos = 0
    with tempfile.TemporaryDirectory(prefix="faturas_") as tmp:
        tmpdir = Path(tmp)

        def tratar(item, recebido):
            nonlocal vistos
            vistos += 1
            msg = ler_mensagem(item, recebido)
            try:
                anexos, nomes = ler_anexos(item, tmpdir)
                ok = proc.processar_mensagem(msg, anexos, nomes)
            except Exception as e:
                log.debug("Detalhe do erro", exc_info=True)
                relatorio.add(msg, "", "e-mail", None, "", "erro", str(e))
                ok = False
            if not args.simular:
                controle.marcar_email(msg.entry_id, msg.assunto, ok)

        # E-mails que deram erro em execuções anteriores.
        for entry_id in list(controle.dados["pendentes"]):
            try:
                item = ns.GetItemFromID(entry_id)
                tratar(item, _para_datetime(item.ReceivedTime))
            except Exception as e:
                log.warning("E-mail pendente não pôde ser aberto (%s).", e)
                if not args.simular:
                    assunto = controle.dados["pendentes"][entry_id].get("assunto", "")
                    controle.marcar_email(entry_id, assunto, False)

        for pasta in percorrer_pastas(raiz, not args.sem_subpastas):
            log.debug("Pasta: %s", _texto_seguro(lambda: pasta.FolderPath, pasta.Name))
            try:
                for item, recebido in itens_desde(pasta, desde, not args.sem_filtro_outlook):
                    entry_id = item.EntryID
                    if controle.ja_processado(entry_id) or entry_id in controle.dados["pendentes"]:
                        continue
                    tratar(item, recebido)
            except Exception as e:
                log.error("Erro ao ler a pasta %s: %s", _texto_seguro(lambda: pasta.Name), e)
            controle.salvar()  # salva a cada pasta para não perder o progresso
    controle.salvar()
    relatorio.salvar()
    log.info("E-mails novos lidos: %d", vistos)
    print(relatorio.resumo())
    return 1 if any(l[7] == "erro" for l in relatorio.linhas) else 0


def ler_config(destino: Path) -> dict:
    """config.json ao lado do script ou em <destino>/_controle/config.json (opcional)."""
    for p in (Path(__file__).resolve().parent / "config.json", destino / "_controle" / "config.json"):
        if p.exists():
            with open(p, encoding="utf-8") as f:
                return json.load(f)
    return {}


def montar_argumentos(argv=None):
    ap = argparse.ArgumentParser(
        description="Baixa as faturas de frete do Outlook (anexos e links), separa por transportadora (CNPJ) e converte PDF em CSV do portal.",
    )
    ap.add_argument("--destino", default=None, help="pasta onde as faturas serão salvas (padrão: pasta FATURAS do SharePoint da Logística Nacional)")
    ap.add_argument("--pasta", default=None, help='pasta do Outlook a ler, ex.: "Caixa de Entrada/Faturas" ou "caixa@empresa.com.br/Caixa de Entrada" (padrão: Caixa de Entrada)')
    ap.add_argument("--sem-subpastas", action="store_true", help="não ler as subpastas")
    ap.add_argument("--desde", help="ler e-mails recebidos a partir desta data (dd/mm/aaaa); sem ela, lê só o que chegou desde a última execução (1ª vez: 30 dias)")
    ap.add_argument("--cnpj-ancora", default="", help="CNPJs ou raízes (8 dígitos) da Rede ANCORA, separados por vírgula, para não serem confundidos com a transportadora")
    ap.add_argument("--timeout", type=int, default=60, help="tempo máximo, em segundos, para baixar cada link (padrão: 60)")
    ap.add_argument("--sem-filtro-outlook", action="store_true", help="não usar o filtro de data do Outlook (mais lento; use se algum e-mail não for encontrado)")
    ap.add_argument("--simular", action="store_true", help="só mostra o que seria feito, sem gravar nada")
    ap.add_argument("--verbose", "-v", action="store_true", help="mostra mais detalhes")
    args = ap.parse_args(argv)
    if args.desde and not re.fullmatch(r"\d{2}/\d{2}/\d{4}", args.desde):
        ap.error("--desde deve estar no formato dd/mm/aaaa")
    config = ler_config(Path(args.destino or DESTINO_PADRAO))
    args.destino = args.destino or config.get("destino") or DESTINO_PADRAO
    raizes = [c for c in re.split(r"[,;\s]+", args.cnpj_ancora) if c]
    raizes += [str(c) for c in config.get("cnpj_ancora", [])]
    args.cnpj_ancora = [fp.somente_digitos(c) for c in raizes if len(fp.somente_digitos(c)) >= 8]
    return args


def main(argv=None) -> int:
    args = montar_argumentos(argv)
    logging.basicConfig(
        level=logging.DEBUG if args.verbose else logging.INFO,
        format="%(asctime)s %(levelname)s %(message)s",
        datefmt="%H:%M:%S",
    )
    if not args.verbose:
        logging.getLogger("urllib3").setLevel(logging.WARNING)
        logging.getLogger("pdfminer").setLevel(logging.WARNING)
    inicio = time.time()
    try:
        codigo = executar(args)
    except KeyboardInterrupt:
        log.warning("Interrompido pelo usuário.")
        return 130
    log.info("Concluído em %.0f s.", time.time() - inicio)
    return codigo


if __name__ == "__main__":
    sys.exit(main())
