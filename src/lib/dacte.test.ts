import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, it } from "vitest";
import { buildDacte, code128c, type DacteRow } from "./dacte";
import { DACTE_FOOTER, renderDactePdf } from "./dacte-pdf";

const nfe = (n: number) => `4126110805870500017155005${String(n).padStart(9, "0")}1312158880`;

// Registro isolado de teste: nunca aparece no aplicativo.
const row: DacteRow = {
  access_key: "41261112345678000195570010007334211000000017",
  number: "733421",
  series: "1",
  cte_type: "0",
  protocol_status: "100",
  issued_at: "2026-11-14T01:30:00Z",
  cfop: "6353",
  carrier_name: "TRANSPORTADORA DE TESTE LTDA",
  carrier_cnpj: "12345678000195",
  sender_name: "REMETENTE DE TESTE S.A.",
  sender_cnpj: "11222333000181",
  sender_email: null,
  sender_city: "São José dos Pinhais",
  sender_state: "PR",
  recipient_name: "Destinatário — Comércio de Peças",
  recipient_cnpj: "12345678901",
  recipient_city: "Vitória",
  recipient_state: "ES",
  recipient_cep: "29150000",
  payer_name: "REDE ANCORA-PR",
  payer_cnpj: "08058705000171",
  start_city: "São José dos Pinhais",
  start_state: "PR",
  end_city: "Vitória",
  end_state: "ES",
  cargo_value: 12345.67,
  total_freight: 230.5,
  receivable: 230.5,
  quantities: [
    { unit: "01", type: "PESO REAL", value: 230.5 },
    { unit: "03", type: "VOLUMES", value: 4 },
  ],
  components: [
    { name: "FRETE PESO", value: 200.1 },
    { name: "PEDÁGIO", value: 30.4 },
  ],
  invoice_keys: [nfe(908743), nfe(909259)],
  icms: { cst: "00", base: 230.5, rate: 12, value: 27.66 },
};

async function pages(input: DacteRow) {
  const pdf = await getDocument({ data: await renderDactePdf(buildDacte(input)) }).promise;
  const result: string[] = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const content = await (await pdf.getPage(i)).getTextContent();
    result.push(content.items.map((t) => ("str" in t ? t.str : "")).join("|"));
  }
  return result;
}

describe("dados do DACTE", () => {
  it("lê a NF-e pela chave e confere tudo com a chave do CT-e", () => {
    const d = buildDacte(row);
    expect(d.problems).toEqual([]);
    expect(d.warning).toBeNull();
    expect(d.issuedAt).toContain("13/11/2026");
    expect(d.invoices.map((n) => [n.number, n.series])).toEqual([
      ["908743", "5"],
      ["909259", "5"],
    ]);
  });

  it("aponta divergências sem corrigir o valor", () => {
    const d = buildDacte({
      ...row,
      number: "999",
      series: "2",
      carrier_cnpj: "99999999000191",
      total_freight: 240.5,
    });
    expect(d.problems).toHaveLength(4);
    expect(d.problems[3]).toMatch(/diferença de -R\$\s10,00/);
    expect(d.total).toBe(240.5);
  });

  it("mantém nulo o que falta, sem virar zero", () => {
    const d = buildDacte({
      ...row,
      cargo_value: null,
      receivable: null,
      icms: null,
      components: [],
      quantities: [],
    });
    expect([d.cargoValue, d.receivable, d.icms.value]).toEqual([null, null, null]);
    expect(d.problems).toEqual([]);
  });

  it("recusa chave que não tem 44 dígitos", () => {
    expect(() => buildDacte({ ...row, access_key: "123" })).toThrow("44 dígitos");
  });
});

describe("código de barras CODE-128C", () => {
  it("tem início, dígito verificador e fim corretos", () => {
    // Referência: "12" => início C (105), 12, verificador (105 + 12) % 103 = 14, fim.
    expect(code128c("12").join("")).toBe("211232" + "112232" + "122231" + "2331112");
  });
  it("usa 11 módulos por símbolo e 13 no fim", () => {
    for (let i = 0; i < 100; i++) {
      const bars = code128c(String(i).padStart(2, "0"));
      for (let s = 0; s < 18; s += 6)
        expect(bars.slice(s, s + 6).reduce((a, b) => a + b, 0)).toBe(11);
    }
    expect(code128c(row.access_key).reduce((a, b) => a + b, 0)).toBe(24 * 11 + 13);
  });
});

describe("PDF do DACTE", () => {
  it("cabe em uma folha e traz os dados do XML", async () => {
    const all = await pages(row);
    expect(all).toHaveLength(1);
    for (const value of [
      "TRANSPORTADORA DE TESTE LTDA",
      "12.345.678/0001-95",
      "123.456.789-01",
      "Destinatário - Comércio de Peças",
      "R$ 230,50",
      "R$ 27,66",
      nfe(909259),
      DACTE_FOOTER,
      "Folha 1/1",
    ])
      expect(all[0]).toContain(value);
  });

  it("continua as NF-e em outras folhas, sem perder nenhuma", async () => {
    const keys = Array.from({ length: 300 }, (_, i) => nfe(i + 1));
    const all = await pages({ ...row, invoice_keys: keys });
    expect(all.length).toBeGreaterThan(1);
    const joined = all.join("|");
    expect(keys.filter((k) => !joined.includes(k))).toEqual([]);
    expect(all.at(-1)).toContain(`Folha ${all.length}/${all.length}`);
  });

  it("avisa no topo quando não consta como autorizado", async () => {
    expect((await pages({ ...row, protocol_status: "101" }))[0]).toContain("NÃO AUTORIZADO");
  });

  it("não falha com campos vazios nem com caracteres fora do padrão", async () => {
    const all = await pages({
      ...row,
      carrier_name: "Transporte 運送 ✓ LTDA",
      sender_name: null,
      payer_name: null,
      components: [],
      quantities: [],
      invoice_keys: null,
      icms: null,
      total_freight: null,
    });
    expect(all).toHaveLength(1);
  });
});
