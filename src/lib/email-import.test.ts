import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { parseCteXml } from "./cte-xml";
import { serverXmlParser } from "./cte-xml.server";
import { EMAIL_IMPORT_LIMITS, filesSummary, type EmailImportResponse } from "./email-import";
import { handleEmailImportRequest, STALE_PROCESSING_MS } from "./email-import.server";
import { buildXlsx } from "./xlsx";

// ---------- dados fictícios ----------

const CARRIER_CNPJ = "99999999000199";
const BRANCH_CNPJ = "08058705000171";
const TOKEN = "token-de-teste";
const keyOf = (n: number) => `4126119999999900019957001${String(n).padStart(9, "0")}1000387632`;

/** XML de CT-e autorizado (cteProc, cStat 100) com a Rede ANCORA PR como tomadora. */
function cteXml(n: number, { cStat = "100" } = {}) {
  const key = keyOf(n);
  return `<?xml version="1.0" encoding="UTF-8"?><cteProc xmlns="http://www.portalfiscal.inf.br/cte" versao="4.00"><CTe xmlns="http://www.portalfiscal.inf.br/cte"><infCte Id="CTe${key}" versao="4.00"><ide><cUF>41</cUF><CFOP>5353</CFOP><mod>57</mod><serie>1</serie><nCT>${n}</nCT><dhEmi>2026-11-25T01:47:55-03:00</dhEmi><tpCTe>0</tpCTe><xMunIni>CURITIBA</xMunIni><UFIni>PR</UFIni><xMunFim>PONTA GROSSA</xMunFim><UFFim>PR</UFFim><toma3><toma>0</toma></toma3></ide>
<emit><CNPJ>${CARRIER_CNPJ}</CNPJ><xNome>TRANSPORTADORA EXEMPLO LTDA</xNome></emit>
<rem><CNPJ>${BRANCH_CNPJ}</CNPJ><xNome>REDE ANCORA-PR</xNome><enderReme><xMun>CURITIBA</xMun><UF>PR</UF></enderReme></rem>
<dest><CNPJ>11111111000111</CNPJ><xNome>AUTO PECAS EXEMPLO &amp; CIA</xNome><enderDest><xMun>PONTA GROSSA</xMun><CEP>84010-000</CEP><UF>PR</UF></enderDest></dest>
<vPrest><vTPrest>475.25</vTPrest><vRec>475.25</vRec><Comp><xNome>FRETE PESO</xNome><vComp>475.25</vComp></Comp></vPrest>
<imp><ICMS><ICMS00><CST>00</CST><vBC>475.25</vBC><pICMS>12.00</pICMS><vICMS>57.03</vICMS></ICMS00></ICMS></imp>
<infCTeNorm><infCarga><vCarga>1000.00</vCarga><infQ><cUnid>01</cUnid><tpMed>PESO REAL</tpMed><qCarga>215.0540</qCarga></infQ></infCarga></infCTeNorm></infCte></CTe><protCTe versao="4.00"><infProt><chCTe>${key}</chCTe><cStat>${cStat}</cStat></infProt></protCTe></cteProc>`;
}

const toBase64 = (bytes: Uint8Array) =>
  btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(""));
const csvBase64 = (lines: string[]) => toBase64(new TextEncoder().encode(lines.join("\n")));
const CSV_HEADER = "CNPJ da transportadora;Número da fatura;Número do CT-e";

// ---------- banco falso em memória ----------

type Row = Record<string, unknown>;
type Tables = Record<string, Row[]>;
type Result = { data: unknown; error: { code: string; message?: string } | null };

const UNIQUE: Record<string, string[]> = {
  email_imports: ["message_id"],
  invoices: ["carrier_id", "number"],
  invoice_imports: ["content_hash"],
};

let nextId = 1;
const uuid = () => `00000000-0000-4000-8000-${String(nextId++).padStart(12, "0")}`;

/**
 * Supabase falso: tabelas em memória, filtros eq/in/is/like/lt, insert com chaves únicas,
 * update/delete, e as funções do banco usadas pela importação (registra a ordem das chamadas).
 */
function fakeDb(options: { canWrite?: boolean; withLogTable?: boolean; failCtes?: boolean } = {}) {
  const tables: Tables = {
    carriers: [
      {
        id: "carrier-1",
        cnpj: CARRIER_CNPJ,
        active: true,
        legal_name: "TRANSPORTADORA EXEMPLO LTDA",
        display_name: "Exemplo",
      },
    ],
    branches: [{ id: "branch-pr", cnpj: BRANCH_CNPJ, active: true }],
    invoices: [],
    invoice_items: [],
    invoice_imports: [],
    imported_ctes: [],
    ...(options.withLogTable === false ? {} : { email_imports: [] }),
  };
  const calls: string[] = [];

  function from(table: string) {
    let op: "select" | "insert" | "update" | "delete" = "select";
    let payload: Row | Row[] = {};
    let single = false;
    let limit: number | undefined;
    const preds: ((r: Row) => boolean)[] = [];
    const builder = {
      select: () => builder,
      insert: (value: Row | Row[]) => ((op = "insert"), (payload = value), builder),
      update: (value: Row) => ((op = "update"), (payload = value), builder),
      delete: () => ((op = "delete"), builder),
      eq: (c: string, v: unknown) => (preds.push((r) => r[c] === v), builder),
      in: (c: string, vs: unknown[]) => (preds.push((r) => vs.includes(r[c])), builder),
      is: (c: string, v: unknown) => (preds.push((r) => (r[c] ?? null) === v), builder),
      like: (c: string, p: string) => (
        preds.push((r) => String(r[c] ?? "").startsWith(p.replace(/%$/, ""))),
        builder
      ),
      lt: (c: string, v: string) => (preds.push((r) => String(r[c]) < v), builder),
      order: () => builder,
      limit: (n: number) => ((limit = n), builder),
      maybeSingle: () => ((single = true), builder),
      then: (resolve: (r: Result) => unknown, reject?: (e: unknown) => unknown) =>
        Promise.resolve().then(run).then(resolve, reject),
    };
    function run(): Result {
      const rows = tables[table];
      if (!rows) return { data: null, error: { code: "PGRST205" } };
      if (op === "insert") {
        const list = Array.isArray(payload) ? payload : [payload];
        for (const row of list) {
          const cols = UNIQUE[table];
          if (cols && rows.some((r) => cols.every((c) => r[c] === row[c])))
            return { data: null, error: { code: "23505" } };
          rows.push({ id: uuid(), ...row });
        }
        return { data: null, error: null };
      }
      const matched = rows.filter((r) => preds.every((p) => p(r)));
      if (op === "update") {
        for (const r of matched) Object.assign(r, payload);
        return { data: matched, error: null };
      }
      if (op === "delete") {
        tables[table] = rows.filter((r) => !matched.includes(r));
        return { data: null, error: null };
      }
      const data = limit === undefined ? matched : matched.slice(0, limit);
      return { data: single ? (data[0] ?? null) : data, error: null };
    }
    return builder;
  }

  async function rpc(name: string, args?: { payload?: Row }): Promise<Result> {
    calls.push(name);
    if (name === "audit_can_write") return { data: options.canWrite ?? true, error: null };
    if (name === "audit_import_ctes") {
      if (options.failCtes) return { data: null, error: { code: "XX000" } };
      let inserted = 0;
      let updated = 0;
      for (const cte of args?.payload?.["ctes"] as Row[]) {
        const existing = tables["imported_ctes"]!.find(
          (r) => r["access_key"] === cte["access_key"],
        );
        if (existing) {
          Object.assign(existing, cte);
          updated++;
        } else {
          tables["imported_ctes"]!.push({ ...cte });
          inserted++;
        }
      }
      return { data: { inserted, updated, skipped_old: 0, purged: 0 }, error: null };
    }
    if (name === "audit_import_invoices") {
      const payload = args?.payload ?? {};
      if (tables["invoice_imports"]!.some((r) => r["content_hash"] === payload["content_hash"]))
        return { data: null, error: { code: "23505" } };
      const importId = uuid();
      tables["invoice_imports"]!.push({ id: importId, ...payload, invoices: undefined });
      const bills = payload["invoices"] as Row[];
      for (const bill of bills) {
        const id = uuid();
        tables["invoices"]!.push({
          id,
          import_id: importId,
          carrier_id: bill["carrier_id"],
          number: bill["number"],
        });
        for (const item of bill["items"] as Row[])
          tables["invoice_items"]!.push({ id: uuid(), invoice_id: id, ...item });
      }
      return { data: bills.length, error: null };
    }
    return { data: null, error: { code: "42883" } };
  }

  const client = { from, rpc } as unknown as SupabaseClient<Database>;
  return { client, tables, calls };
}

// ---------- chamada ao endpoint ----------

type Body = Record<string, unknown>;
const email = (extra: Body = {}): Body => ({
  message_id: "<abc@redeancora.com.br>",
  subject: "Fatura 123 - Transportadora Exemplo",
  sender: "faturamento@exemplo.com.br",
  received_at: "2026-12-17T09:30:00-03:00",
  xmls: [],
  sheets: [],
  invoices: [],
  ...extra,
});

function request(body: Body | string, token: string | null = TOKEN) {
  return new Request("https://portal.exemplo/api/automacao/importar-email", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token === null ? {} : { authorization: `Bearer ${token}` }),
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

async function call(
  db: ReturnType<typeof fakeDb>,
  body: Body | string,
  opts: { token?: string | null; secret?: string | undefined; now?: Date } = {},
) {
  const response = await handleEmailImportRequest(
    request(body, opts.token === undefined ? TOKEN : opts.token),
    {
      secret: "secret" in opts ? opts.secret : TOKEN,
      supabase: () => db.client,
      parser: serverXmlParser,
      now: () => opts.now ?? new Date("2026-12-18T10:00:00Z"),
    },
  );
  return { response, json: (await response.json()) as EmailImportResponse };
}

const pdfInvoice = (extra: Body = {}): Body => ({
  file_name: "fatura-123.pdf",
  carrier_cnpj: "99.999.999/0001-99",
  number: "123",
  issued_on: "2026-12-01",
  due_on: "2026-12-30",
  declared_total: 950.5,
  ctes: ["1001", "1002"],
  ...extra,
});

// ---------- testes ----------

describe("importação por e-mail: autenticação", () => {
  it("sem o secret EMAIL_IMPORT_TOKEN configurado responde 503 com explicação", async () => {
    const { response, json } = await call(fakeDb(), email(), { secret: undefined });
    expect(response.status).toBe(503);
    expect(json.mensagens[0]).toContain("EMAIL_IMPORT_TOKEN");
  });

  it("sem token ou com token errado responde 401 e não toca no banco", async () => {
    const db = fakeDb();
    expect((await call(db, email(), { token: null })).response.status).toBe(401);
    const wrong = await call(db, email(), { token: "outro-token" });
    expect(wrong.response.status).toBe(401);
    expect(wrong.json.mensagens[0]).toContain("Token ausente ou inválido");
    expect(db.calls).toEqual([]);
    expect(db.tables["email_imports"]).toEqual([]);
  });

  it("com o token certo processa o e-mail", async () => {
    const { response } = await call(
      fakeDb(),
      email({ xmls: [{ file_name: "a.xml", content: cteXml(1001) }] }),
    );
    expect(response.status).toBe(200);
  });
});

describe("importação por e-mail: corpo da chamada", () => {
  it("JSON inválido ou sem message_id responde 400 em português", async () => {
    const db = fakeDb();
    const broken = await call(db, "{ não é json");
    expect(broken.response.status).toBe(400);
    expect(broken.json.mensagens).toEqual(["O corpo da chamada não é um JSON válido."]);
    const missing = await call(db, { subject: "x", xmls: [{ file_name: "a.xml" }] });
    expect(missing.response.status).toBe(400);
    expect(missing.json.mensagens).toContain("message_id: campo obrigatório");
    expect(missing.json.mensagens).toContain("xmls.0.content: campo obrigatório");
    expect(db.tables["email_imports"]).toEqual([]);
  });

  it("recusa chamada acima dos limites", async () => {
    const tooMany = await call(
      fakeDb(),
      email({
        invoices: Array.from({ length: EMAIL_IMPORT_LIMITS.invoices + 1 }, () => pdfInvoice()),
      }),
    );
    expect(tooMany.response.status).toBe(400);
    expect(tooMany.json.mensagens).toContain("invoices: até 100 faturas por e-mail");
    const huge = "x".repeat(EMAIL_IMPORT_LIMITS.bodyBytes + 1);
    const tooBig = await call(fakeDb(), huge);
    expect(tooBig.response.status).toBe(413);
  });
});

describe("importação por e-mail: idempotência", () => {
  it("o mesmo message_id devolve o resultado anterior sem reimportar", async () => {
    const db = fakeDb();
    const body = email({
      xmls: [{ file_name: "1001.xml", content: cteXml(1001) }],
      invoices: [pdfInvoice({ ctes: ["1001"] })],
    });
    const first = await call(db, body);
    const callsAfterFirst = db.calls.length;
    const second = await call(db, body);
    expect(second.response.status).toBe(200);
    expect(second.response.headers.get("x-importacao-repetida")).toBe("sim");
    expect(second.json).toEqual(first.json);
    expect(db.calls.length).toBe(callsAfterFirst);
    expect(db.tables["invoices"]).toHaveLength(1);
    expect(db.tables["email_imports"]).toHaveLength(1);
    expect(db.tables["email_imports"]![0]).toMatchObject({
      status: "ok",
      subject: "Fatura 123 - Transportadora Exemplo",
      sender: "faturamento@exemplo.com.br",
      files: [
        { nome: "1001.xml", tipo: "XML" },
        { nome: "fatura-123.pdf", tipo: "Fatura (PDF)" },
      ],
    });
  });

  it("e-mail ainda em processamento responde 409; parado há mais de 15 minutos é retomado", async () => {
    const db = fakeDb();
    const now = new Date("2026-12-18T10:00:00Z");
    db.tables["email_imports"]!.push({
      message_id: "<abc@redeancora.com.br>",
      status: "processando",
      created_at: new Date(now.getTime() - 60_000).toISOString(),
    });
    const busy = await call(db, email({ invoices: [pdfInvoice()] }), { now });
    expect(busy.response.status).toBe(409);
    expect(db.tables["invoices"]).toHaveLength(0);

    db.tables["email_imports"]![0]!["created_at"] = new Date(
      now.getTime() - STALE_PROCESSING_MS - 1,
    ).toISOString();
    const retaken = await call(db, email({ invoices: [pdfInvoice()] }), { now });
    expect(retaken.response.status).toBe(200);
    expect(db.tables["invoices"]).toHaveLength(1);
    expect(db.tables["email_imports"]![0]!["status"]).toBe("ok");
  });

  it("fatura que já existe não é duplicada (outro e-mail com a mesma fatura)", async () => {
    const db = fakeDb();
    await call(db, email({ invoices: [pdfInvoice()] }));
    const again = await call(db, email({ message_id: "<outro@x>", invoices: [pdfInvoice()] }));
    expect(again.json.status).toBe("ok");
    expect(again.json.faturas).toEqual([
      {
        numero: "123",
        transportadora: "Exemplo",
        situacao: "aguardando importação de CT-es",
        mensagem: "Fatura já estava importada; nada foi duplicado.",
      },
    ]);
    expect(db.tables["invoices"]).toHaveLength(1);
  });
});

describe("importação por e-mail: ordem XML → fatura", () => {
  it("importa os XMLs antes das faturas, para a fatura do mesmo e-mail encontrar os CT-es", async () => {
    const db = fakeDb();
    const { json } = await call(
      db,
      email({
        // A fatura vem antes no corpo, mas os XMLs são gravados primeiro.
        invoices: [pdfInvoice({ ctes: ["1001", "1002"] })],
        xmls: [
          { file_name: "1001.xml", content: cteXml(1001) },
          { file_name: "1002.xml", content: cteXml(1002) },
        ],
      }),
    );
    expect(db.calls.indexOf("audit_import_ctes")).toBeLessThan(
      db.calls.indexOf("audit_import_invoices"),
    );
    expect(json).toEqual({
      status: "ok",
      ctes: { inseridos: 2, atualizados: 0, ignorados: 0 },
      faturas: [
        {
          numero: "123",
          transportadora: "Exemplo",
          situacao: "completa",
          mensagem: "Importada com 2 CT-es.",
        },
      ],
      mensagens: [],
    });
    const items = db.tables["invoice_items"]!;
    expect(items.map((i) => i["cte_key"])).toEqual([keyOf(1001), keyOf(1002)]);
    expect(items.every((i) => i["branch_id"] === "branch-pr")).toBe(true);
  });

  it("CT-e reenviado é atualizado; XML de NF-e é ignorado; XML não autorizado é recusado", async () => {
    const db = fakeDb();
    await call(
      db,
      email({ message_id: "<1@x>", xmls: [{ file_name: "1001.xml", content: cteXml(1001) }] }),
    );
    const { json } = await call(
      db,
      email({
        message_id: "<2@x>",
        xmls: [
          { file_name: "1001.xml", content: cteXml(1001) },
          { file_name: "nfe.xml", content: "<nfeProc><NFe/></nfeProc>" },
          { file_name: "cancelado.xml", content: cteXml(1003, { cStat: "101" }) },
        ],
      }),
    );
    expect(json.status).toBe("parcial");
    expect(json.ctes).toEqual({ inseridos: 0, atualizados: 1, ignorados: 1 });
    expect(json.mensagens).toEqual([
      "XML nfe.xml ignorado: XML de NF-e, não de CT-e.",
      "XML cancelado.xml recusado: CT-e não autorizado (situação 101).",
    ]);
  });
});

describe("importação por e-mail: planilhas", () => {
  it("lê a planilha CSV no formato da importação manual e mostra a situação de cada fatura", async () => {
    const db = fakeDb();
    const { json } = await call(
      db,
      email({
        xmls: [{ file_name: "1001.xml", content: cteXml(1001) }],
        sheets: [
          {
            file_name: "faturas.csv",
            content_base64: csvBase64([
              CSV_HEADER,
              `${CARRIER_CNPJ};500;1001`,
              `${CARRIER_CNPJ};500;1005`,
              `${CARRIER_CNPJ};501;2001, 2002`,
            ]),
          },
        ],
      }),
    );
    expect(json.status).toBe("ok");
    expect(json.faturas).toEqual([
      {
        numero: "500",
        transportadora: "Exemplo",
        situacao: "com CT-e pendente",
        mensagem: "Importada. CT-e(s) ainda não importado(s): 1005.",
      },
      {
        numero: "501",
        transportadora: "Exemplo",
        situacao: "aguardando importação de CT-es",
        mensagem:
          "Importada. Nenhum dos 2 CT-es foi importado ainda: a fatura fica aguardando os XMLs.",
      },
    ]);
    // Uma planilha = uma gravação (tudo ou nada).
    expect(db.calls.filter((c) => c === "audit_import_invoices")).toHaveLength(1);
    expect(db.tables["invoice_imports"]![0]!["file_name"]).toBe("faturas.csv");
  });

  it("lê planilha .xlsx; .xls e base64 inválido viram mensagem de erro", async () => {
    const xlsx = buildXlsx("Fatura", [
      ["CNPJ da transportadora", "Número da fatura", "Número do CT-e"],
      [CARRIER_CNPJ, "700", "1001"],
    ]);
    const db = fakeDb();
    const { json } = await call(
      db,
      email({
        sheets: [
          { file_name: "faturas.xlsx", content_base64: toBase64(xlsx) },
          { file_name: "antiga.xls", content_base64: toBase64(new Uint8Array([1, 2, 3])) },
          { file_name: "quebrada.csv", content_base64: "@@@não é base64@@@" },
        ],
      }),
    );
    expect(json.status).toBe("parcial");
    expect(json.faturas.map((f) => [f.numero, f.situacao])).toEqual([
      ["700", "aguardando importação de CT-es"],
    ]);
    expect(json.mensagens).toEqual([
      "Planilha antiga.xls: Salve a planilha no formato .xlsx (Excel atual) e importe de novo.",
      "Planilha quebrada.csv: conteúdo em base64 inválido.",
    ]);
  });

  it("planilha com transportadora não cadastrada não grava nenhuma fatura dela", async () => {
    const db = fakeDb();
    const { json } = await call(
      db,
      email({
        sheets: [
          {
            file_name: "faturas.csv",
            content_base64: csvBase64([
              CSV_HEADER,
              `${CARRIER_CNPJ};800;1001`,
              `12345678000199;801;5`,
            ]),
          },
        ],
      }),
    );
    expect(json.status).toBe("erro");
    expect(json.faturas).toEqual([
      {
        numero: "800",
        transportadora: "Exemplo",
        situacao: "erro",
        mensagem:
          "Não importada: outra fatura desta planilha tem problema (a planilha entra inteira ou não entra).",
      },
      {
        numero: "801",
        transportadora: "12345678000199",
        situacao: "erro",
        mensagem: "transportadora 12345678000199 não cadastrada (cadastre na aba Transportadoras).",
      },
    ]);
    expect(db.tables["invoices"]).toHaveLength(0);
  });
});

describe("importação por e-mail: faturas lidas de PDF", () => {
  it("grava a fatura com CT-e pendente e normaliza CNPJ, números e datas", async () => {
    const db = fakeDb();
    const { json } = await call(
      db,
      email({
        xmls: [{ file_name: "1001.xml", content: cteXml(1001) }],
        invoices: [pdfInvoice({ ctes: ["0001001", "1002; 1003"], issued_on: "01/12/2026" })],
      }),
    );
    expect(json.faturas).toEqual([
      {
        numero: "123",
        transportadora: "Exemplo",
        situacao: "com CT-e pendente",
        mensagem: "Importada. CT-e(s) ainda não importado(s): 1002, 1003.",
      },
    ]);
    expect(db.tables["invoice_items"]!.map((i) => i["cte_number"])).toEqual([
      "1001",
      "1002",
      "1003",
    ]);
  });

  it("a mesma fatura na planilha e no PDF do mesmo e-mail entra uma vez só", async () => {
    const db = fakeDb();
    const { json } = await call(
      db,
      email({
        sheets: [
          {
            file_name: "f.csv",
            content_base64: csvBase64([CSV_HEADER, `${CARRIER_CNPJ};123;1001`]),
          },
        ],
        invoices: [pdfInvoice({ ctes: ["1001"] })],
      }),
    );
    expect(json.status).toBe("ok");
    expect(json.faturas).toHaveLength(1);
    expect(json.mensagens).toEqual([
      "Fatura 123 (PDF fatura-123.pdf) já veio neste e-mail: considerada uma vez.",
    ]);
    expect(db.tables["invoices"]).toHaveLength(1);
  });

  it("fatura de PDF com dados inválidos é recusada sozinha; as outras entram (parcial)", async () => {
    const db = fakeDb();
    const { json } = await call(
      db,
      email({
        invoices: [
          pdfInvoice({ number: "900", carrier_cnpj: "123" }),
          pdfInvoice({ number: "901", ctes: [] }),
          pdfInvoice({ number: "902", due_on: "31/02/2026" }),
          pdfInvoice({ number: "903" }),
        ],
      }),
    );
    expect(json.status).toBe("parcial");
    expect(json.faturas.map((f) => [f.numero, f.situacao, f.mensagem])).toEqual([
      ["900", "erro", "Dados da fatura do PDF fatura-123.pdf inválidos: CNPJ inválido: 123"],
      ["901", "erro", "Dados da fatura do PDF fatura-123.pdf inválidos: nenhum CT-e informado"],
      ["902", "erro", "Dados da fatura do PDF fatura-123.pdf inválidos: data inválida: 31/02/2026"],
      ["903", "aguardando importação de CT-es", expect.stringContaining("Importada.")],
    ]);
  });
});

describe("importação por e-mail: erros", () => {
  it("e-mail sem anexos importáveis fica com erro", async () => {
    const { json } = await call(fakeDb(), email());
    expect(json.status).toBe("erro");
    expect(json.mensagens).toEqual(["O e-mail não trouxe XML, planilha nem fatura para importar."]);
  });

  it("banco sem a migração: 503, nada gravado e o e-mail pode ser reenviado depois", async () => {
    const noTable = await call(fakeDb({ withLogTable: false }), email());
    expect(noTable.response.status).toBe(503);
    expect(noTable.json.mensagens[0]).toContain("docs/importacao-email.sql");

    const db = fakeDb({ canWrite: false });
    const blocked = await call(db, email({ invoices: [pdfInvoice()] }));
    expect(blocked.response.status).toBe(503);
    expect(db.tables["email_imports"]).toEqual([]);
    expect(db.tables["invoices"]).toEqual([]);
  });

  it("falha ao gravar os CT-es: a fatura ainda entra e o resultado é parcial", async () => {
    const db = fakeDb({ failCtes: true });
    const { json } = await call(
      db,
      email({
        xmls: [{ file_name: "1001.xml", content: cteXml(1001) }],
        invoices: [pdfInvoice({ ctes: ["1001"] })],
      }),
    );
    expect(json.status).toBe("parcial");
    expect(json.mensagens).toEqual([
      "Não foi possível gravar 1 CT-e: nenhum CT-e deste lote foi salvo.",
    ]);
    expect(json.faturas[0]?.situacao).toBe("aguardando importação de CT-es");
  });

  it("falha inesperada: 500 e o registro é liberado para nova tentativa", async () => {
    const db = fakeDb();
    db.tables["carriers"] = undefined as unknown as Row[];
    const failed = await call(db, email({ invoices: [pdfInvoice()] }));
    expect(failed.response.status).toBe(500);
    expect(db.tables["email_imports"]).toEqual([]);
  });
});

describe("leitor de XML do servidor", () => {
  it("lê o CT-e igual ao leitor do navegador", () => {
    const xml = cteXml(1001);
    expect(parseCteXml(xml, serverXmlParser)).toEqual(parseCteXml(xml));
    expect(parseCteXml(xml, serverXmlParser)).toMatchObject({
      ok: true,
      cte: { recipient_name: "AUTO PECAS EXEMPLO & CIA", recipient_cep: "84010000" },
    });
  });

  it("XML malformado é recusado com a mesma mensagem", () => {
    expect(parseCteXml("<cteProc><CTe></cteProc>", serverXmlParser)).toEqual({
      ok: false,
      error: "arquivo não é um XML válido",
    });
    expect(parseCteXml("texto", serverXmlParser)).toEqual({
      ok: false,
      error: "arquivo não é um XML válido",
    });
  });
});

describe("tela de importações automáticas", () => {
  it("resume os arquivos do e-mail", () => {
    expect(
      filesSummary([
        { nome: "a.xml", tipo: "XML" },
        { nome: "b.xml", tipo: "XML" },
        { nome: "f.xlsx", tipo: "Planilha" },
        { nome: "f.pdf", tipo: "Fatura (PDF)" },
      ]),
    ).toBe("2 XMLs, 1 planilha, 1 fatura (PDF)");
    expect(filesSummary([])).toBe("Nenhum arquivo");
  });
});
