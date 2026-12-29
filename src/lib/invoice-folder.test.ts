import { File as NodeFile } from "node:buffer";
import { describe, expect, it, vi } from "vitest";
import { filesFromInput } from "./folder-access";
import { planFolder, type FolderFile, type KnownCte } from "./invoice-folder";

// Dados fictícios.
const CARRIER = "99999999000199";
const BRANCH = "08058705000171";
const key = (n: number, cnpj = CARRIER) =>
  `412612${cnpj}57001${String(n).padStart(9, "0")}1000387632`;

const xml = (
  n: number,
  { cnpj = CARRIER, issued = "2026-12-20", value = 100, rem = BRANCH } = {},
) =>
  `<?xml version="1.0" encoding="UTF-8"?><cteProc xmlns="http://www.portalfiscal.inf.br/cte" versao="4.00"><CTe><infCte Id="CTe${key(n, cnpj)}" versao="4.00"><ide><CFOP>5353</CFOP><mod>57</mod><serie>1</serie><nCT>${n}</nCT><dhEmi>${issued}T01:00:00-03:00</dhEmi><tpCTe>0</tpCTe><toma3><toma>0</toma></toma3></ide><emit><CNPJ>${cnpj}</CNPJ><xNome>TRANSPORTADORA EXEMPLO</xNome></emit><rem><CNPJ>${rem}</CNPJ><xNome>FILIAL EXEMPLO</xNome></rem><dest><CNPJ>11111111000111</CNPJ><xNome>CLIENTE EXEMPLO</xNome></dest><vPrest><vTPrest>${value}</vTPrest><vRec>${value}</vRec></vPrest></infCte></CTe><protCTe><infProt><chCTe>${key(n, cnpj)}</chCTe><cStat>100</cStat></infProt></protCTe></cteProc>`;

const file = (folder: string, name: string, text: string): FolderFile => ({
  folder,
  // O File do jsdom não tem text()/arrayBuffer().
  file: new NodeFile([text], name) as unknown as File,
});
const info = (folder: string, numero: string, ctes: string[], extra: object = {}) =>
  file(
    folder,
    "fatura.json",
    JSON.stringify({ numero, cnpj: CARRIER, vencimento: "2027-01-12", valor: 200, ctes, ...extra }),
  );

const catalog = {
  carriers: [
    { id: "c1", cnpj: CARRIER, legal_name: "Exemplo Ltda", display_name: "EXEMPLO", active: true },
    { id: "c2", cnpj: "55666777000188", legal_name: "Inativa", display_name: "", active: false },
  ],
  branches: [{ cnpj: BRANCH, active: true }],
  invoices: [{ id: "i1", carrier_id: "c1", number: "0500" }],
  items: [{ invoice_id: "i1", cte_key: key(50) }],
};
const plan = (files: FolderFile[], known: KnownCte[] = []) => {
  const findCtes = vi.fn(async (keys: string[]) => known.filter((k) => keys.includes(k.key)));
  return planFolder(files, catalog, { today: "2026-12-29", retentionMonths: 6, findCtes }).then(
    (p) => ({ ...p, findCtes }),
  );
};
const saved = (n: number): KnownCte => ({ key: key(n), amount: 100, parties: [BRANCH] });

describe("Conferência das faturas da pasta", () => {
  it("fatura pronta importa só os CT-es que faltam no portal", async () => {
    const p = await plan(
      [
        info("501 - x", "501", [key(1), key(2)]),
        file("501 - x", "1.xml", xml(1)),
        file("501 - x", "2.xml", xml(2)),
      ],
      [saved(1)],
    );
    expect(p.invoices).toHaveLength(1);
    expect(p.invoices[0]).toMatchObject({
      status: "ready",
      number: "501",
      carrierName: "EXEMPLO",
      carrierCnpj: CARRIER,
      dueOn: "2027-01-12",
      sum: 200,
      warning: "",
      keys: [key(1), key(2)],
    });
    expect(p.invoices[0]!.newCtes.map((c) => c.number)).toEqual(["2"]);
  });

  it("ignora a fatura já importada, mesmo com zeros à esquerda, e a repetida na pasta", async () => {
    const p = await plan([
      info("500 - x", "500", [key(1)]),
      info("501 - x", "501", [key(1)], { valor: null }),
      file("501 - x", "1.xml", xml(1)),
      info("501 - y", "0501", [key(1)]),
    ]);
    expect(p.skipped).toBe(2);
    expect(p.invoices.map((i) => i.folder)).toEqual(["501 - x"]);
  });

  it("reconhece a fatura digitada com o dígito do boleto", async () => {
    const digit = { ...catalog, invoices: [{ id: "i1", carrier_id: "c1", number: "325127-6" }] };
    const p = await planFolder([info("325127 - x", "325127", [key(1)])], digit, {
      today: "2026-12-29",
      retentionMonths: 6,
      findCtes: async () => [],
    });
    expect(p).toEqual({ invoices: [], skipped: 1 });
  });

  it("com dois cadastros da mesma raiz, usa a filial que emitiu os CT-es", async () => {
    const other = { ...catalog.carriers[0]!, id: "c3", cnpj: "99999999000350", display_name: "ES" };
    const two = { ...catalog, carriers: [...catalog.carriers, other] };
    const options = { today: "2026-12-29", retentionMonths: 6, findCtes: async () => [] };
    const matriz = { cnpj: "99999999000270" };
    const one = await planFolder(
      [
        info("1 - x", "1", [key(1, other.cnpj)], matriz),
        file("1 - x", "1.xml", xml(1, { cnpj: other.cnpj })),
      ],
      two,
      options,
    );
    expect(one.invoices[0]).toMatchObject({ status: "ready", carrierName: "ES" });
    const both = await planFolder(
      [info("2 - x", "2", [key(1), key(2, other.cnpj)], matriz)],
      two,
      options,
    );
    expect(both.invoices[0]!.reasons[0]).toContain("mais de um cadastro");
  });

  it("aguarda quando falta um CT-e no portal e nos XMLs", async () => {
    const p = await plan([
      info("501 - x", "501", [key(1), key(2)]),
      file("501 - x", "1.xml", xml(1)),
    ]);
    expect(p.invoices[0]!.status).toBe("waiting");
    expect(p.invoices[0]!.reasons[0]).toContain(": 2.");
  });

  it("barra transportadora sem cadastro ativo e CT-e de outra transportadora", async () => {
    const other = "77777777000177";
    const p = await plan([
      info("1 - x", "1", [key(1, other)], { cnpj: other }),
      info("2 - x", "2", [key(1, "55666777000188")], { cnpj: "55666777000188" }),
      info("3 - x", "3", [key(1, other)]),
    ]);
    expect(p.invoices.map((i) => i.status)).toEqual(["problem", "problem", "problem"]);
    const reasons = Object.fromEntries(p.invoices.map((i) => [i.number, i.reasons.join(" ")]));
    expect(reasons["1"]).toContain("sem cadastro ativo");
    expect(reasons["2"]).toContain("sem cadastro ativo");
    expect(reasons["3"]).toContain("não são da transportadora");
    expect(p.findCtes).not.toHaveBeenCalled();
  });

  it("barra CT-e de outra fatura, sem filial cadastrada ou com mais de 6 meses", async () => {
    const p = await plan([
      info("1 - x", "1", [key(50)]),
      info("2 - x", "2", [key(2)]),
      file("2 - x", "2.xml", xml(2, { rem: "09017015000137" })),
      info("3 - x", "3", [key(3)]),
      file("3 - x", "3.xml", xml(3, { issued: "2026-05-01" })),
      info("4 - x", "4", [key(4)]),
      file("4 - x", "4.xml", xml(4)),
      info("5 - x", "5", [key(4)]),
    ]);
    const reasons = Object.fromEntries(p.invoices.map((i) => [i.number, i.reasons.join(" ")]));
    expect(reasons["1"]).toContain("já está na fatura 0500");
    expect(reasons["2"]).toContain("sem filial Rede ANCORA");
    expect(reasons["3"]).toContain("mais de 6 meses");
    expect(reasons["4"]).toBe("");
    expect(reasons["5"]).toContain("já está na fatura 4");
  });

  it("identifica pelos XMLs a transportadora de quem não usa o SSW", async () => {
    const p = await plan([
      info("62040 - ab", "62040", [], { cnpj: "", valor: null, vencimento: null }),
      file("62040 - ab", "1.xml", xml(1)),
      info("sem número - cd", "", [], { cnpj: "", valor: null, vencimento: null }),
      file("sem número - cd", "2.xml", xml(2)),
    ]);
    expect(p.invoices[0]).toMatchObject({
      status: "ready",
      number: "62040",
      carrierName: "EXEMPLO",
    });
    expect(p.invoices[1]!.reasons[0]).toContain("número da fatura não foi identificado");
  });

  it("avisa quando a soma dos CT-es difere do valor da fatura", async () => {
    const p = await plan([info("1 - x", "1", [key(1)]), file("1 - x", "1.xml", xml(1))]);
    expect(p.invoices[0]).toMatchObject({ status: "ready", sum: 100, total: 200 });
    expect(p.invoices[0]!.warning).toContain("diferente");
  });

  it("fatura sem XML ou com dados ilegíveis fica com problema", async () => {
    const p = await plan([
      info("1 - x", "1", [], { cnpj: "" }),
      file("2 - x", "fatura.json", "{"),
      file("_rotina", "fatura.json", "{}"),
    ]);
    expect(p.invoices.map((i) => i.status)).toEqual(["problem", "problem"]);
    expect(p.invoices.flatMap((i) => i.reasons).join(" ")).toContain("não pôde ser lido");
  });
});

it("seletor comum: usa só os arquivos das subpastas das faturas", () => {
  const at = (path: string) => {
    const f = new File(["x"], path.split("/").at(-1)!);
    Object.defineProperty(f, "webkitRelativePath", { value: path });
    return f;
  };
  const r = filesFromInput(
    [
      "Faturas Portal/1 - x/fatura.json",
      "Faturas Portal/_rotina/a.json",
      "Faturas Portal/b.txt",
    ].map(at),
  );
  expect(r.name).toBe("Faturas Portal");
  expect(r.files.map((f) => f.folder)).toEqual(["1 - x"]);
});
