import { describe, expect, it } from "vitest";
import { parseCteXml } from "./cte-xml";
import { mapImportedCte, withCepInIcms, type ImportedCteRow } from "./cte-imported";
import { collectCtes, decodeXml, summarizeRejections } from "./cte-import";
import { readZip } from "./zip-reader";

const KEY = "41261199999999000199570010000916721000387632";
const NFE1 = "41261108058705000171550050009087431312158880";
const NFE2 = "41261108058705000171550050009092591373331589";

/** XML de CT-e autorizado no formato da SEFAZ (dados fictícios, tomadora Rede ANCORA PR). */
function cteXml({
  toma = "<toma3><toma>0</toma></toma3>",
  cStat = "100",
  key = KEY,
  withProt = true,
} = {}) {
  const cte = `<CTe xmlns="http://www.portalfiscal.inf.br/cte"><infCte Id="CTe${key}" versao="4.00"><ide><cUF>41</cUF><CFOP>5353</CFOP><mod>57</mod><serie>1</serie><nCT>091672</nCT><dhEmi>2026-11-25T01:47:55-03:00</dhEmi><tpCTe>0</tpCTe><xMunIni>SAO JOSE DOS PINHAIS</xMunIni><UFIni>PR</UFIni><xMunFim>PONTA GROSSA</xMunFim><UFFim>PR</UFFim>${toma}</ide>
<emit><CNPJ>99999999000199</CNPJ><xNome>TRANSPORTADORA EXEMPLO LTDA</xNome></emit>
<rem><CNPJ>08058705000171</CNPJ><xNome>REDE ANCORA-PR</xNome><enderReme><xMun>SAO JOSE DOS PINHAIS</xMun><UF>PR</UF></enderReme><email>pr@exemplo.com.br</email></rem>
<dest><CNPJ>11111111000111</CNPJ><xNome>AUTO PECAS EXEMPLO</xNome><enderDest><xMun>PONTA GROSSA</xMun><CEP>84010-000</CEP><UF>PR</UF></enderDest></dest>
<vPrest><vTPrest>475.25</vTPrest><vRec>475.25</vRec><Comp><xNome>FRETE PESO</xNome><vComp>49.52</vComp></Comp><Comp><xNome>Frete Valor</xNome><vComp>423.73</vComp></Comp><Comp><xNome>PEDAGIO</xNome><vComp>2.00</vComp></Comp></vPrest>
<imp><ICMS><ICMS00><CST>00</CST><vBC>475.25</vBC><pICMS>12.00</pICMS><vICMS>57.03</vICMS></ICMS00></ICMS></imp>
<infCTeNorm><infCarga><vCarga>28248.90</vCarga><infQ><cUnid>03</cUnid><tpMed>UNIDADE</tpMed><qCarga>14</qCarga></infQ><infQ><cUnid>01</cUnid><tpMed>PESO REAL</tpMed><qCarga>215.0540</qCarga></infQ><infQ><cUnid>01</cUnid><tpMed>PESO BASE DE CALCULO</tpMed><qCarga>230.5000</qCarga></infQ></infCarga>
<infDoc><infNFe><chave>${NFE1}</chave></infNFe><infNFe><chave>${NFE2}</chave></infNFe><infNFe><chave>${NFE1}</chave></infNFe></infDoc></infCTeNorm></infCte></CTe>`;
  const prot = `<protCTe versao="4.00"><infProt><chCTe>${key}</chCTe><cStat>${cStat}</cStat></infProt></protCTe>`;
  return withProt
    ? `<?xml version="1.0" encoding="UTF-8"?><cteProc xmlns="http://www.portalfiscal.inf.br/cte" versao="4.00">${cte}${prot}</cteProc>`
    : `<?xml version="1.0" encoding="UTF-8"?>${cte}`;
}

describe("Leitura do XML de CT-e", () => {
  it("lê os dados usados na auditoria do XML autorizado", () => {
    const result = parseCteXml(cteXml());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const cte = result.cte;
    expect(cte.access_key).toBe(KEY);
    expect(cte.number).toBe("91672");
    expect(cte.issued_at).toBe("2026-11-25T01:47:55-03:00");
    expect(cte.payer_cnpj).toBe("08058705000171");
    expect(cte.payer_name).toBe("REDE ANCORA-PR");
    expect(cte.sender_email).toBe("pr@exemplo.com.br");
    expect(cte.recipient_city).toBe("PONTA GROSSA");
    expect(cte.total_freight).toBe(475.25);
    expect(cte.cargo_value).toBe(28248.9);
    expect(cte.components).toEqual([
      { name: "FRETE PESO", value: 49.52 },
      { name: "FRETE VALOR", value: 423.73 },
      { name: "PEDAGIO", value: 2 },
    ]);
    expect(cte.quantities).toContainEqual({ unit: "01", type: "PESO REAL", value: 215.054 });
    expect(cte.invoice_keys).toEqual([NFE1, NFE2]);
    expect(cte.icms).toEqual({ cst: "00", base: 475.25, rate: 12, value: 57.03 });
  });

  it("aceita tomador informado em toma4 com CNPJ da Rede ANCORA", () => {
    const toma =
      "<toma4><toma>4</toma><CNPJ>07523452000110</CNPJ><xNome>REDE ANCORA ES</xNome></toma4>";
    const result = parseCteXml(cteXml({ toma }));
    expect(result.ok && result.cte.payer_name).toBe("REDE ANCORA ES");
  });

  it("recusa CT-e cuja tomadora não é a Rede ANCORA", () => {
    const result = parseCteXml(cteXml({ toma: "<toma3><toma>3</toma></toma3>" }));
    expect(result).toEqual({
      ok: false,
      error: "a tomadora do frete não é a Rede ANCORA (AUTO PECAS EXEMPLO)",
    });
  });

  it("recusa XML sem autorização, não autorizado ou que não é CT-e", () => {
    expect(parseCteXml(cteXml({ withProt: false })).ok).toBe(false);
    expect(parseCteXml(cteXml({ cStat: "101" }))).toEqual({
      ok: false,
      error: "CT-e não autorizado (situação 101)",
    });
    expect(parseCteXml("<nfeProc><NFe/></nfeProc>")).toEqual({
      ok: false,
      error: "XML de NF-e, não de CT-e",
    });
    expect(parseCteXml("isto não é xml")).toEqual({
      ok: false,
      error: "arquivo não é um XML válido",
    });
  });
});

describe("CT-e importado na auditoria", () => {
  it("vira o mesmo registro usado pela auditoria, sem estimar valores", () => {
    const parsed = parseCteXml(cteXml());
    if (!parsed.ok) throw new Error(parsed.error);
    const record = mapImportedCte(parsed.cte as unknown as ImportedCteRow);
    expect(record.number).toBe("91672");
    expect(record.key).toBe(KEY);
    expect(record.freight).toEqual({ status: "informed", value: 475.25 });
    expect(record.merchandise).toEqual({ status: "informed", value: 28248.9 });
    expect(record.volumes).toBe("14");
    expect(record.invoices).toBe("908743, 909259");
    expect(record.components.map((c) => c.name)).toEqual(["FRETE PESO", "FRETE VALOR", "PEDAGIO"]);
    // Peso base de cálculo (230,5) maior que o real (215,054): a auditoria usa a base.
    expect(record.source?.realWeightKg).toBe(230.5);
    expect(record.source?.realWeightSource).toBe("cte-base");
    expect(record.source?.originCity).toBe("SAO JOSE DOS PINHAIS");
    expect(record.source?.payerCnpj).toBe("08058705000171");
    expect(record.source?.issuedOn).toBe("2026-11-25");
  });
});

describe("CEP do destinatário", () => {
  it("vai do XML para o banco junto do ICMS e volta para a auditoria", () => {
    const parsed = parseCteXml(cteXml());
    if (!parsed.ok) throw new Error(parsed.error);
    expect(parsed.cte.recipient_cep).toBe("84010000");
    // O banco ainda não tem a coluna recipient_cep: grava o JSON de ICMS como veio.
    const { recipient_cep: _dropped, ...sent } = withCepInIcms(parsed.cte);
    expect(sent.icms).toMatchObject({ rate: 12, dest_cep: "84010000" });
    const record = mapImportedCte(sent as unknown as ImportedCteRow);
    expect(record.source?.recipientCep).toBe("84010000");
    expect(record.source?.icmsRate).toBe(12);
    // Com a coluna no banco, ela vale.
    const withColumn = { ...sent, recipient_cep: "84020000" } as unknown as ImportedCteRow;
    expect(mapImportedCte(withColumn).source?.recipientCep).toBe("84020000");
  });

  it("CT-e sem ICMS também guarda o CEP, sem inventar alíquota", () => {
    const parsed = parseCteXml(cteXml());
    if (!parsed.ok) throw new Error(parsed.error);
    const { recipient_cep: _dropped, ...sent } = withCepInIcms({ ...parsed.cte, icms: null });
    const record = mapImportedCte(sent as unknown as ImportedCteRow);
    expect(record.source?.recipientCep).toBe("84010000");
    expect(record.source?.icmsRate ?? null).toBeNull();
  });
});

describe("Seleção dos arquivos importados", () => {
  it("conta cada chave uma vez e agrupa os motivos de recusa", () => {
    const collected = collectCtes([
      { name: "a.xml", text: cteXml() },
      { name: "b.xml", text: cteXml() },
      { name: "c.xml", text: cteXml({ toma: "<toma3><toma>3</toma></toma3>" }) },
      { name: "d.xml", text: "lixo" },
    ]);
    expect(collected.ctes).toHaveLength(1);
    expect(collected.duplicates).toBe(1);
    expect(summarizeRejections(collected.rejected)).toEqual([
      { error: "a tomadora do frete não é a Rede ANCORA", count: 1, examples: ["c.xml"] },
      { error: "arquivo não é um XML válido", count: 1, examples: ["d.xml"] },
    ]);
  });

  it("respeita a codificação ISO-8859-1 declarada no XML", () => {
    const latin = new Uint8Array([
      ...new TextEncoder().encode('<?xml version="1.0" encoding="ISO-8859-1"?><a>S'),
      0xe3, // ã em ISO-8859-1
      ...new TextEncoder().encode("o</a>"),
    ]);
    expect(decodeXml(latin)).toContain("São");
  });
});

/** Monta um ZIP mínimo (um arquivo por entrada) para testar a leitura. */
async function buildZip(files: { name: string; text: string; deflate: boolean }[]) {
  const enc = new TextEncoder();
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const f of files) {
    const raw = enc.encode(f.text);
    const data = f.deflate
      ? new Uint8Array(
          await new Response(
            new ReadableStream<Uint8Array>({
              start: (c) => (c.enqueue(raw), c.close()),
            }).pipeThrough(
              new CompressionStream("deflate-raw") as unknown as TransformStream<
                Uint8Array,
                Uint8Array
              >,
            ),
          ).arrayBuffer(),
        )
      : raw;
    const name = enc.encode(f.name);
    const local = new Uint8Array(30 + name.length + data.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(8, f.deflate ? 8 : 0, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, raw.length, true);
    lv.setUint16(26, name.length, true);
    local.set(name, 30);
    local.set(data, 30 + name.length);
    const central = new Uint8Array(46 + name.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(10, f.deflate ? 8 : 0, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, raw.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint32(42, offset, true);
    central.set(name, 46);
    locals.push(local);
    centrals.push(central);
    offset += local.length;
  }
  const centralSize = centrals.reduce((s, c) => s + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  const all = new Uint8Array(offset + centralSize + 22);
  let p = 0;
  for (const part of [...locals, ...centrals, end]) {
    all.set(part, p);
    p += part.length;
  }
  return all.buffer;
}

describe("Leitura de ZIP com XMLs", () => {
  it("extrai os XMLs comprimidos e sem compressão e ignora outros arquivos", async () => {
    const zip = await buildZip([
      { name: "lote/cte1.xml", text: cteXml(), deflate: true },
      { name: "leia-me.txt", text: "ignorar", deflate: false },
      { name: "cte2.XML", text: "<a/>", deflate: false },
    ]);
    const entries = await readZip(zip);
    expect(entries.map((e) => e.name)).toEqual(["lote/cte1.xml", "cte2.XML"]);
    expect(parseCteXml(decodeXml(entries[0]!.data)).ok).toBe(true);
  });

  it("recusa arquivo que não é ZIP", async () => {
    await expect(
      readZip(new TextEncoder().encode("não sou zip").buffer as ArrayBuffer),
    ).rejects.toThrow("Arquivo ZIP inválido");
  });
});
