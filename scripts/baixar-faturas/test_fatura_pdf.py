"""Testes (pytest) da leitura de faturas e das regras de nomes. Não precisam do Outlook.

    pip install -r requirements-dev.txt
    python -m pytest -q
"""

from __future__ import annotations

import csv
import io
import sys
from argparse import Namespace
from datetime import date, datetime
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent))

import baixar_faturas as bf  # noqa: E402
import fatura_pdf as fp  # noqa: E402


# ---------------------------------------------------------------- dados de exemplo


def gerar_cnpj(base12: str) -> str:
    def dv(base: str) -> str:
        pesos = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2][-len(base):]
        r = sum(int(n) * p for n, p in zip(base, pesos)) % 11
        return "0" if r < 2 else str(11 - r)

    d = base12 + dv(base12)
    return d + dv(d)


def gerar_chave(cnpj: str, numero: int) -> str:
    base = f"35" f"2612" f"{cnpj}" "57" "001" f"{numero:09d}" "1" "12345678"
    assert len(base) == 43
    pesos = [2, 3, 4, 5, 6, 7, 8, 9]
    r = sum(int(d) * pesos[i % 8] for i, d in enumerate(reversed(base))) % 11
    return base + str(0 if r < 2 else 11 - r)


TRANSP = gerar_cnpj("123456780001")
ANCORA = gerar_cnpj("076543210001")
CHAVES = [gerar_chave(TRANSP, n) for n in (733421, 733422, 733423)]


def pdf_fatura(com_tabela: bool = True, com_chaves: bool = True) -> bytes:
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import getSampleStyleSheet
    from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table

    estilo = getSampleStyleSheet()["Normal"]
    saida = io.BytesIO()
    doc = SimpleDocTemplate(saida, pagesize=A4)
    p = lambda t: Paragraph(t, estilo)  # noqa: E731
    partes = [
        p("RAPIDO VELOSTER TRANSPORTES LTDA"),
        p(f"CNPJ: {fp.formatar_cnpj(TRANSP)}  IE: 123.456.789.000"),
        p("FATURA DE SERVIÇOS DE TRANSPORTE"),
        p("Fatura Nº: 2026/0457"),
        p("Data de Emissão: 05/12/2026"),
        p("Vencimento: 04/01/2027"),
        p(f"Tomador: REDE ANCORA DISTRIBUIDORA CNPJ: {fp.formatar_cnpj(ANCORA)}"),
        Spacer(1, 12),
    ]
    if com_tabela:
        linhas = [["Nº CT-e", "Emissão", "Chave de acesso", "Valor do frete"]]
        for chave, valor in zip(CHAVES, ("1.150,00", "980,50", "2.103,82")):
            linhas.append([chave[25:34], "01/12/2026", chave if com_chaves else "", valor])
        partes.append(Table(linhas))
    else:
        partes += [p("Relação de CT-es"), p("000733421 01/12/2026 1.150,00"), p("000733422 01/12/2026 980,50"), p("000733423 02/12/2026 2.103,82")]
    partes += [Spacer(1, 12), p("VALOR TOTAL DA FATURA: R$ 4.234,32")]
    doc.build(partes)
    return saida.getvalue()


# ---------------------------------------------------------------- palavras-chave


@pytest.mark.parametrize(
    "texto",
    ["FAT 12345", "fat_123.pdf", "Fatura 2026/0457", "FATURAS DEZEMBRO", "Faturamento novembro", "faturamento.xlsx", "Envio de FATURA-123", "https://x.com.br/faturas/download?id=9", "Fat.123", "FATURAÇÃO"],
)
def test_palavra_fatura_reconhece(texto):
    assert fp.tem_palavra_fatura(texto)


@pytest.mark.parametrize("texto", ["Erro fatal no sistema", "fatia do mercado", "fato relevante", "Defatigado", "Boletim informativo", "", None])
def test_palavra_fatura_ignora(texto):
    assert not fp.tem_palavra_fatura(texto)


# ---------------------------------------------------------------- CNPJ


def test_cnpj_valido_e_escolha_da_transportadora():
    assert fp.cnpj_valido(TRANSP) and fp.cnpj_valido(fp.formatar_cnpj(ANCORA))
    assert not fp.cnpj_valido("12345678000100")
    texto = f"Tomador: {fp.formatar_cnpj(ANCORA)}\nPrestador do serviço: {fp.formatar_cnpj(TRANSP)}"
    assert fp.escolher_cnpj_transportadora(texto) == TRANSP
    # Sem rótulos, a raiz da Rede ANCORA informada é ignorada.
    assert fp.escolher_cnpj_transportadora(f"{ANCORA} {TRANSP}", [ANCORA[:8]]) == TRANSP
    assert fp.escolher_cnpj_transportadora(f"{ANCORA}", [ANCORA[:8]]) is None


def test_cnpj_de_planilha():
    linhas = [["CNPJ Tomador", "CNPJ Emitente", "CT-e"], [ANCORA, TRANSP, "1"], [ANCORA, TRANSP[1:] if TRANSP[0] == "0" else TRANSP, "2"]]
    assert fp.cnpj_de_linhas(linhas) == TRANSP


# ---------------------------------------------------------------- PDF -> CSV


def test_extrai_fatura_pdf_com_tabela_e_chaves():
    f = fp.extrair_fatura_pdf(pdf_fatura(), [ANCORA[:8]])
    assert f.cnpj == TRANSP
    assert f.transportadora and "RAPIDO VELOSTER" in f.transportadora.upper()
    assert f.numero == "2026/0457"
    assert f.emissao == date(2026, 12, 5)
    assert f.vencimento == date(2027, 1, 4)
    assert f.valor_total == 4234.32
    assert f.ctes == CHAVES
    assert f.completa and not f.pendencias()


def test_extrai_fatura_pdf_so_numeros_na_tabela():
    f = fp.extrair_fatura_pdf(pdf_fatura(com_chaves=False))
    assert f.ctes == ["733421", "733422", "733423"]
    assert f.cnpj == TRANSP  # rótulo "Tomador" afasta o CNPJ da Rede ANCORA


def test_extrai_fatura_pdf_lista_em_texto():
    f = fp.extrair_fatura_pdf(pdf_fatura(com_tabela=False))
    assert f.ctes == ["733421", "733422", "733423"]
    assert f.numero == "2026/0457"


def test_pdf_sem_texto_fica_para_conferir():
    from reportlab.pdfgen import canvas

    saida = io.BytesIO()
    c = canvas.Canvas(saida)
    c.rect(50, 50, 200, 200)  # só desenho, como um PDF digitalizado
    c.showPage()
    c.save()
    f = fp.extrair_fatura_pdf(saida.getvalue())
    assert not f.tem_texto
    assert any("OCR" in p for p in f.pendencias())


def test_csv_no_modelo_do_portal():
    f = fp.extrair_fatura_pdf(pdf_fatura(), [ANCORA[:8]])
    dados = fp.csv_portal_bytes([f])
    assert dados.startswith(b"\xef\xbb\xbf")
    linhas = list(csv.reader(io.StringIO(dados.decode("utf-8-sig")), delimiter=";"))
    assert linhas[0] == fp.CABECALHO_PORTAL
    assert linhas[1] == [fp.formatar_cnpj(TRANSP), "2026/0457", CHAVES[0], "05/12/2026", "04/01/2027", "4234,32"]
    assert len(linhas) == 4


def test_csv_sem_cte_sai_com_coluna_vazia():
    f = fp.Fatura(cnpj=TRANSP, numero="99", valor_total=10.5)
    linhas = fp.linhas_csv_portal([f])
    assert linhas[1] == [fp.formatar_cnpj(TRANSP), "99", "", "", "", "10,50"]
    assert "CT-es não encontrados" in f.pendencias()


# ---------------------------------------------------------------- pastas e arquivos


def test_nome_da_pasta_da_transportadora():
    assert fp.nome_pasta_transportadora(fp.formatar_cnpj(TRANSP), "Rápido Veloster / Matriz") == f"{TRANSP} - RAPIDO VELOSTER MATRIZ"
    assert fp.nome_pasta_transportadora(TRANSP) == TRANSP
    assert fp.nome_pasta_transportadora(None, "X") == fp.PASTA_SEM_CNPJ
    assert fp.nome_pasta_transportadora("123", "X") == fp.PASTA_SEM_CNPJ


def test_nomes_de_arquivo(tmp_path):
    assert fp.nome_arquivo("Fatura: 12/2026?.PDF", date(2026, 12, 5)) == "2026-12-05_Fatura 12 2026.pdf"
    assert fp.nome_seguro("CON") == "_CON"
    (tmp_path / "a.pdf").write_bytes(b"1")
    (tmp_path / "a_2.pdf").write_bytes(b"2")
    assert fp.caminho_livre(tmp_path, "a.pdf").name == "a_3.pdf"
    (tmp_path / f"{TRANSP} - NOME ANTIGO").mkdir()
    assert fp.pasta_existente_do_cnpj(tmp_path, TRANSP).name == f"{TRANSP} - NOME ANTIGO"


# ---------------------------------------------------------------- script (sem Outlook)


def _msg(**extra):
    base = dict(entry_id="E1", recebido=datetime(2026, 12, 5, 9, 30), remetente="Rapido Veloster", email_remetente="fat@rv.com.br", assunto="FAT 2026/0457", corpo="", html="")
    base.update(extra)
    return bf.Mensagem(**base)


def test_links_da_mensagem():
    html = (
        '<a href="https://nam.safelinks.protection.outlook.com/?url=https%3A%2F%2Fportal.rv.com.br%2Ffaturas%2F457&data=x">Clique aqui</a>'
        '<a href="https://rv.com.br/docs/relatorio.csv">relatório</a>'
        '<a href="https://rv.com.br/home">site</a>'
        '<a href="mailto:fat@rv.com.br">e-mail</a>'
    )
    assert bf.links_da_mensagem(_msg(html=html), True) == [
        ("https://portal.rv.com.br/faturas/457", "Clique aqui"),
        ("https://rv.com.br/docs/relatorio.csv", "relatório"),
    ]
    # E-mail que não fala em fatura: só o link com a palavra.
    assert [u for u, _ in bf.links_da_mensagem(_msg(html=html, assunto="Oi"), False)] == ["https://portal.rv.com.br/faturas/457"]
    assert bf.links_da_mensagem(_msg(corpo="Baixe em https://rv.com.br/fatura_457.pdf."), False) == [("https://rv.com.br/fatura_457.pdf", "")]


def test_tipo_por_conteudo():
    assert bf.tipo_por_conteudo(b"%PDF-1.4") == ".pdf"
    assert bf.tipo_por_conteudo(b"<!DOCTYPE html><html>") == ".html"
    assert bf.tipo_por_conteudo(b"a;b\n1;2\n", "x") == ".csv"
    assert bf._nome_content_disposition("attachment; filename*=UTF-8''fatura%20457.pdf") == "fatura 457.pdf"


def test_processa_anexo_pdf_e_zip(tmp_path):
    import zipfile

    args = Namespace(destino=str(tmp_path), simular=False, cnpj_ancora=[ANCORA[:8]], timeout=10)
    controle, relatorio = bf.Controle(tmp_path, False), bf.Relatorio(tmp_path, False)
    proc = bf.Processador(args, controle, relatorio)
    pdf = pdf_fatura()
    zbuf = io.BytesIO()
    with zipfile.ZipFile(zbuf, "w") as z:
        z.writestr("pasta/fatura_457.pdf", pdf)
        z.writestr("logo.png", b"x")
    ok = proc.processar_mensagem(_msg(), [("fatura_457.pdf", pdf), ("faturas.zip", zbuf.getvalue())], ["fatura_457.pdf", "faturas.zip"])
    assert ok
    pasta = tmp_path / f"{TRANSP} - RAPIDO VELOSTER TRANSPORTES LTDA"
    assert sorted(p.name for p in pasta.iterdir()) == ["2026-12-05_fatura_457.csv", "2026-12-05_fatura_457.pdf"]
    # O PDF dentro do zip é idêntico: não é gravado de novo.
    assert [l[7] for l in relatorio.linhas] == ["convertido"]
    controle.salvar()
    relatorio.salvar()
    assert (tmp_path / "_controle" / "processados.json").exists()
    assert list((tmp_path / "_controle").glob("relatorio_*.csv"))


def test_simular_nao_grava(tmp_path):
    destino = tmp_path / "FATURAS"
    args = Namespace(destino=str(destino), simular=True, cnpj_ancora=[], timeout=10)
    proc = bf.Processador(args, bf.Controle(destino, True), bf.Relatorio(destino, True))
    proc.processar_mensagem(_msg(), [("fat.csv", b"x;y\n1;2\n")], ["fat.csv"])
    assert not destino.exists()
    assert proc.relatorio.linhas[0][6] == fp.PASTA_SEM_CNPJ


def test_cnpjs_rede_ancora_embutidos():
    # Todos com dígito verificador válido e sempre reconhecidos, sem configuração.
    for cnpj in fp.CNPJS_REDE_ANCORA:
        assert fp.cnpj_valido(cnpj), cnpj
        assert fp.eh_ancora(cnpj, [])
    assert fp.eh_ancora("07.523.452/0003-69", [])  # outra filial da mesma empresa (raiz)
    assert not fp.eh_ancora("11222333000181", [])
    texto = "Tomador: Rede ANCORA-ES 07.523.452/0001-05\nTransportadora 11.222.333/0001-81"
    assert fp.escolher_cnpj_transportadora(texto, []) == "11222333000181"
