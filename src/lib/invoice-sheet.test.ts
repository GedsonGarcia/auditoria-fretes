import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { mutationSchema } from "./audit-schemas";
import {
  cteNumbersFromRows,
  cteNumbersFromText,
  buildInvoices,
  invoiceSheetSchema,
  parseInvoiceSheet,
  parseSheetDate,
  splitCteNumbers,
  type CteLookup,
} from "./invoice-sheet";
import { buildXlsx, readXlsxRows } from "./xlsx";

const header = ["CNPJ da transportadora", "Número da fatura", "Número do CT-e"];
const catalog = {
  carriers: [{ id: "c1", cnpj: "82110818000121" }],
  branches: [
    { id: "b-es", cnpj: "07523452000105" },
    { id: "b-sc", cnpj: "07908936000164" },
  ],
};
const cte = (number: string, extra: Partial<CteLookup> = {}): CteLookup => ({
  access_key: number.padStart(44, "3"),
  number,
  carrier_cnpj: "82110818002507",
  payer_cnpj: "07523452000105",
  sender_cnpj: "07523452000105",
  recipient_cnpj: null,
  receivable: 100,
  ...extra,
});

describe("planilha simplificada de faturas", () => {
  it("agrupa as linhas por CNPJ + fatura e aceita vários CT-es na mesma célula", () => {
    const invoices = parseInvoiceSheet([
      header,
      ["82.110.818/0001-21", "F-10", "733421"],
      ["82110818000121", "F-10", "733422; 733423"],
      ["82110818000121", "F-11", "000733424"],
      ["", "", ""],
    ]);
    expect(invoices).toEqual([
      expect.objectContaining({
        cnpj: "82110818000121",
        number: "F-10",
        ctes: ["733421", "733422", "733423"],
      }),
      expect.objectContaining({ number: "F-11", ctes: ["733424"], issued_on: null }),
    ]);
    expect(invoiceSheetSchema.safeParse({ file_name: "f.xlsx", invoices }).success).toBe(true);
  });

  it("não confunde valor do CT-e, chave da NF-e ou CNPJ do tomador com as colunas certas", () => {
    const [bill] = parseInvoiceSheet([
      [
        "CNPJ Tomador",
        "CNPJ Transportadora",
        "Fatura",
        "Valor do CT-e",
        "Data emissão CT-e",
        "Nº CT-e",
      ],
      ["07523452000105", "82110818000121", "F-1", "150,00", "01/12/2026", "000733421"],
      ["07523452000105", "82110818000121", "F-1", "90,00", "02/12/2026", "733422"],
    ]);
    expect(bill).toMatchObject({
      cnpj: "82110818000121",
      number: "F-1",
      ctes: ["733421", "733422"],
      declared_total: null,
      issued_on: null,
    });
  });

  it("completa o CNPJ que o Excel gravou como número sem o zero à esquerda", () => {
    const [bill] = parseInvoiceSheet([header, ["7523452000105", "55", "10"]]);
    expect(bill?.cnpj).toBe("07523452000105");
  });

  it("aceita planilha sem cabeçalho na ordem CNPJ, fatura, CT-e", () => {
    expect(parseInvoiceSheet([["82110818000121", "9", "1"]])[0]?.ctes).toEqual(["1"]);
  });

  it("lê as colunas opcionais de emissão, vencimento e valor total", () => {
    const [bill] = parseInvoiceSheet([
      ["CNPJ", "Fatura", "CT-e", "Data de emissão", "Vencimento", "Valor total da fatura"],
      ["82110818000121", "9", "1", "25/11/2026", "46000", "1.234,50"],
    ]);
    expect(bill).toMatchObject({
      issued_on: "2026-11-25",
      due_on: "2025-12-09",
      declared_total: 1234.5,
    });
  });

  it("recusa CNPJ inválido apontando a linha", () => {
    expect(() => parseInvoiceSheet([header, ["123", "9", "1"]])).toThrow("Linha 2: CNPJ inválido");
  });

  it("separa números e chaves de CT-e", () => {
    const key = "3".repeat(44);
    expect(splitCteNumbers(`0012, 13/${key}`)).toEqual(["12", "13", key]);
    expect(parseSheetDate("")).toBeNull();
  });
});

describe("montagem da fatura a partir dos CT-es importados", () => {
  const sheet = parseInvoiceSheet([header, ["82110818000121", "F-10", "733421, 733422"]]);

  it("busca os CT-es da transportadora (mesma raiz de CNPJ) e preenche filial, chave e valor", () => {
    const { invoices, problems } = buildInvoices(
      sheet,
      catalog,
      [cte("733421"), cte("733422", { payer_cnpj: "07908936000164", receivable: 80.5 })],
      { today: "2026-12-01" },
    );
    expect(problems).toEqual([]);
    expect(invoices[0]).toMatchObject({
      carrier_id: "c1",
      number: "F-10",
      issued_on: "2026-12-01",
    });
    expect(invoices[0]?.items.map((i) => [i.cte_number, i.branch_id, i.charged_total])).toEqual([
      ["733421", "b-es", 100],
      ["733422", "b-sc", 80.5],
    ]);
  });

  it("CT-e não importado entra pendente e a fatura é montada mesmo assim", () => {
    const { problems, invoices, missing } = buildInvoices(sheet, catalog, [cte("733421")], {
      today: "2026-12-01",
    });
    expect(problems).toEqual([]);
    expect(missing).toEqual([{ invoice: "F-10", numbers: ["733422"], all: false }]);
    expect(invoices[0]?.items[1]).toMatchObject({
      cte_number: "733422",
      cte_key: null,
      branch_id: null,
      charged_total: null,
    });
  });

  it("sem nenhum CT-e importado a fatura fica aguardando a importação", () => {
    const { problems, invoices, missing } = buildInvoices(sheet, catalog, [], { today: "x" });
    expect(problems).toEqual([]);
    expect(invoices).toHaveLength(1);
    expect(missing).toEqual([{ invoice: "F-10", numbers: ["733421", "733422"], all: true }]);
  });

  it("não usa CT-e de outra transportadora com o mesmo número", () => {
    const { missing } = buildInvoices(
      sheet,
      catalog,
      [cte("733421"), cte("733422", { carrier_cnpj: "11111111000111" })],
      { today: "2026-12-01" },
    );
    expect(missing[0]?.numbers).toEqual(["733422"]);
  });

  it("aponta transportadora não cadastrada, fatura repetida e CT-e já faturado", () => {
    expect(
      buildInvoices(sheet, { ...catalog, carriers: [] }, [], { today: "x" }).problems[0],
    ).toContain("não cadastrada");
    expect(
      buildInvoices(sheet, catalog, [], {
        today: "x",
        existingInvoices: [{ carrier_id: "c1", number: "F-10" }],
      }).problems[0],
    ).toContain("já foi importada");
    const invoiced = cte("733421");
    expect(
      buildInvoices(sheet, catalog, [invoiced, cte("733422")], {
        today: "x",
        invoicedKeys: new Map([[invoiced.access_key, "F-01"]]),
      }).problems,
    ).toEqual(["Fatura F-10: o CT-e 733421 já está na fatura F-01."]);
  });
});

/** Reempacota um .xlsx com compressão deflate, como o Excel grava. */
function deflated(stored: Uint8Array) {
  const view = new DataView(stored.buffer, stored.byteOffset, stored.byteLength);
  const files: { name: Uint8Array; data: Uint8Array }[] = [];
  for (let p = 0; view.getUint32(p, true) === 0x04034b50;) {
    const size = view.getUint32(p + 18, true);
    const nameLen = view.getUint16(p + 26, true);
    files.push({
      name: stored.slice(p + 30, p + 30 + nameLen),
      data: stored.slice(p + 30 + nameLen, p + 30 + nameLen + size),
    });
    p += 30 + nameLen + size;
  }
  return zipDeflate(files);
}
function zipDeflate(files: { name: Uint8Array; data: Uint8Array }[]) {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const f of files) {
    const packed = deflateRawSync(f.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(f.data.length, 22);
    local.writeUInt16LE(f.name.length, 26);
    const head = Buffer.alloc(46);
    head.writeUInt32LE(0x02014b50, 0);
    head.writeUInt16LE(8, 10);
    head.writeUInt32LE(packed.length, 20);
    head.writeUInt32LE(f.data.length, 24);
    head.writeUInt16LE(f.name.length, 28);
    head.writeUInt32LE(offset, 42);
    parts.push(local, Buffer.from(f.name), packed);
    central.push(head, Buffer.from(f.name));
    offset += 30 + f.name.length + packed.length;
  }
  const centralBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...parts, centralBuf, end]));
}

describe("leitura de .xlsx", () => {
  const rows = [header, ["07523452000105", "F & 1", "10, 11"]];

  it("lê de volta o modelo gerado (texto, com zeros à esquerda)", async () => {
    expect(await readXlsxRows(buildXlsx("Fatura", rows, [20, 20, 20]))).toEqual(rows);
  });

  it("lê planilha compactada (deflate) como o Excel grava", async () => {
    expect(await readXlsxRows(deflated(buildXlsx("Fatura", rows)))).toEqual(rows);
  });

  it("lê células numéricas e textos compartilhados", async () => {
    const sheet = `<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1"><v>733421</v></c></row></sheetData></worksheet>`;
    const shared = `<sst><si><t>CNPJ</t></si></sst>`;
    const enc = new TextEncoder();
    const zip = zipDeflate(
      Object.entries({ "xl/worksheets/sheet1.xml": sheet, "xl/sharedStrings.xml": shared }).map(
        ([name, text]) => ({ name: enc.encode(name), data: enc.encode(text) }),
      ),
    );
    expect(await readXlsxRows(zip)).toEqual([["CNPJ", "", "733421"]]);
  });
});

describe("validação de cadastro", () => {
  it("mantém fórmulas como texto sem executá-las", () => {
    const result = mutationSchema.safeParse({
      kind: "version",
      value: {
        carrier_id: "00000000-0000-4000-8000-000000000001",
        branch_id: "00000000-0000-4000-8000-000000000002",
        square_id: null,
        destination: "ES",
        valid_from: "2026-11-16",
        valid_until: null,
        commercial: { GRIS: { value: null, state: "missing" } },
        calculation_rules: [{ formula: "PENDENTE" }],
        weight_bands: [],
        configuration: { max_freight: true },
        notes: "",
        previous_version_id: null,
      },
    });
    expect(result.success).toBe(true);
    if (result.success && result.data.kind === "version")
      expect(result.data.value.calculation_rules[0]?.["formula"]).toBe("PENDENTE");
  });
});

describe("números de CT-e da fatura digitada", () => {
  it("lê a coluna de CT-e do cabeçalho e ignora as demais", () => {
    expect(
      cteNumbersFromRows([
        ["Nº CT-e", "Valor", "Emissão"],
        ["0001001", "1.234,56", "01/12/2026"],
        ["1002", "10,00", "02/12/2026"],
        ["1001", "", ""],
      ]),
    ).toEqual(["1001", "1002"]);
  });

  it("sem cabeçalho, aceita colunas, vírgulas e chaves, sem datas nem valores", () => {
    const key = "3".repeat(44);
    expect(cteNumbersFromText(`1001\n1002, 1003\n${key}\n01/12/2026\n1.234,56`)).toEqual([
      "1001",
      "1002",
      "1003",
      key,
    ]);
  });
});
