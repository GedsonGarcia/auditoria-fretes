import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { importInvoiceSheet } from "./invoice-import";
import type { SheetInvoice } from "./invoice-sheet";

type Row = Record<string, unknown>;
type Tables = Record<string, Row[]>;

/** Supabase falso: aplica eq/in/like sobre linhas em memória e registra as consultas. */
function fakeDb(tables: Tables, rpc: { error?: { code: string } | null; data?: unknown } = {}) {
  const queries: { table: string; filters: string[] }[] = [];
  const rpcCalls: { name: string; args: unknown }[] = [];
  const from = (table: string) => {
    const filters: string[] = [];
    const preds: ((r: Row) => boolean)[] = [];
    const builder = {
      select: () => builder,
      eq: (col: string, value: unknown) => {
        filters.push(`eq:${col}`);
        preds.push((r) => r[col] === value);
        return builder;
      },
      in: (col: string, values: unknown[]) => {
        filters.push(`in:${col}:${values.length}`);
        preds.push((r) => values.includes(r[col]));
        return builder;
      },
      is: (col: string, value: unknown) => {
        filters.push(`is:${col}`);
        preds.push((r) => (r[col] ?? null) === value);
        return builder;
      },
      like: (col: string, pattern: string) => {
        filters.push(`like:${col}`);
        const prefix = pattern.replace(/%$/, "");
        preds.push((r) => String(r[col] ?? "").startsWith(prefix));
        return builder;
      },
      then: (resolve: (v: { data: Row[]; error: null }) => unknown) => {
        queries.push({ table, filters });
        return Promise.resolve({
          data: (tables[table] ?? []).filter((r) => preds.every((p) => p(r))),
          error: null,
        }).then(resolve);
      },
    };
    return builder;
  };
  const db = {
    from,
    rpc: vi.fn(async (name: string, args?: unknown) => {
      rpcCalls.push({ name, args });
      if (name === "audit_can_write")
        return { data: tables["__canWrite"] ? false : true, error: null };
      return { data: rpc.data ?? 1, error: rpc.error ?? null };
    }),
  };
  return { db: db as unknown as SupabaseClient<Database>, queries, rpcCalls };
}

const base: Tables = {
  carriers: [{ id: "c1", cnpj: "82110818002507", active: true }],
  branches: [{ id: "b-es", cnpj: "07523452000105", active: true }],
  invoices: [],
  invoice_items: [],
  imported_ctes: [
    {
      access_key: "3".repeat(44),
      number: "733421",
      carrier_cnpj: "82110818002507",
      payer_cnpj: "07523452000105",
      sender_cnpj: "07523452000105",
      recipient_cnpj: null,
      receivable: "1853.34",
    },
  ],
};
const sheet = (ctes: string[], number = "F-10"): SheetInvoice[] => [
  { cnpj: "82110818002507", number, issued_on: null, due_on: null, declared_total: null, ctes },
];

describe("importação de faturas no servidor", () => {
  it("encontra o CT-e importado, monta a fatura e grava numa única chamada", async () => {
    const { db, rpcCalls } = fakeDb(base);
    const result = await importInvoiceSheet(
      db,
      { file_name: "f.xlsx", invoices: sheet(["733421"]) },
      "2026-12-02",
    );
    expect(result).toEqual({ count: 1, ctes: 1, missing: [] });
    const call = rpcCalls.find((c) => c.name === "audit_import_invoices");
    const payload = (
      call?.args as { payload: { invoices: { items: unknown[]; issued_on: string }[] } }
    ).payload;
    expect(payload.invoices[0]?.issued_on).toBe("2026-12-02");
    expect(payload.invoices[0]?.items[0]).toMatchObject({
      branch_id: "b-es",
      cte_key: "3".repeat(44),
      cte_number: "733421",
      charged_total: 1853.34,
    });
  });

  it("aceita a chave de 44 dígitos no lugar do número", async () => {
    const { db } = fakeDb(base);
    await expect(
      importInvoiceSheet(
        db,
        { file_name: "f.xlsx", invoices: sheet(["3".repeat(44)]) },
        "2026-12-02",
      ),
    ).resolves.toEqual({ count: 1, ctes: 1, missing: [] });
  });

  it("CT-e não importado: a fatura é gravada com o CT-e pendente e destacado", async () => {
    const { db, rpcCalls } = fakeDb(base);
    const result = await importInvoiceSheet(
      db,
      { file_name: "f.xlsx", invoices: sheet(["733421", "999"]) },
      "x",
    );
    expect(result).toEqual({
      count: 1,
      ctes: 1,
      missing: [{ invoice: "F-10", numbers: ["999"], all: false }],
    });
    const call = rpcCalls.find((c) => c.name === "audit_import_invoices");
    const items = (call?.args as { payload: { invoices: { items: unknown[] }[] } }).payload
      .invoices[0]?.items;
    expect(items?.[1]).toMatchObject({ branch_id: null, cte_key: null, cte_number: "999" });
  });

  it("nenhum CT-e importado: a fatura é gravada aguardando a importação dos CT-es", async () => {
    const { db } = fakeDb(base);
    const result = await importInvoiceSheet(
      db,
      { file_name: "f.xlsx", invoices: sheet(["998", "999"]) },
      "x",
    );
    expect(result.missing).toEqual([{ invoice: "F-10", numbers: ["998", "999"], all: true }]);
    expect(result.ctes).toBe(0);
  });

  it("CT-e que outra fatura já aguarda não entra de novo", async () => {
    const { db } = fakeDb({
      ...base,
      invoices: [{ id: "i1", carrier_id: "c1", number: "F-01" }],
      invoice_items: [
        {
          invoice_id: "i1",
          cte_key: null,
          cte_number: "999",
          source_row: { cnpj_transportadora: "82110818002507", numero_cte: "999" },
        },
      ],
    });
    await expect(
      importInvoiceSheet(db, { file_name: "f", invoices: sheet(["999"]) }, "x"),
    ).rejects.toThrow("o CT-e 999 já está na fatura F-01 (aguardando importação)");
  });

  it("banco sem suporte a CT-e pendente: avisa quais CT-es faltam", async () => {
    const { db } = fakeDb(base, { error: { code: "23502" } });
    await expect(
      importInvoiceSheet(db, { file_name: "f", invoices: sheet(["733421", "999"]) }, "x"),
    ).rejects.toThrow("Fatura F-10: 999.");
  });

  it("transportadora não cadastrada e fatura já importada são recusadas", async () => {
    const semCadastro = fakeDb({ ...base, carriers: [] });
    await expect(
      importInvoiceSheet(semCadastro.db, { file_name: "f", invoices: sheet(["733421"]) }, "x"),
    ).rejects.toThrow("não cadastrada");
    const repetida = fakeDb({
      ...base,
      invoices: [{ id: "i1", carrier_id: "c1", number: "F-10" }],
    });
    await expect(
      importInvoiceSheet(repetida.db, { file_name: "f", invoices: sheet(["733421"]) }, "x"),
    ).rejects.toThrow("já foi importada");
  });

  it("CT-e já associado a outra fatura não é associado de novo", async () => {
    const { db } = fakeDb({
      ...base,
      invoices: [{ id: "i1", carrier_id: "c1", number: "F-01" }],
      invoice_items: [{ cte_key: "3".repeat(44), invoice_id: "i1" }],
    });
    await expect(
      importInvoiceSheet(db, { file_name: "f", invoices: sheet(["733421"]) }, "x"),
    ).rejects.toThrow("o CT-e 733421 já está na fatura F-01");
  });

  it("consulta os CT-es em lotes", async () => {
    const numbers = Array.from({ length: 650 }, (_, i) => String(i + 1));
    const { db, queries } = fakeDb(base);
    await importInvoiceSheet(db, { file_name: "f", invoices: sheet(numbers) }, "x");
    expect(queries.filter((q) => q.table === "imported_ctes").map((q) => q.filters)).toEqual([
      ["like:carrier_cnpj", "in:number:300"],
      ["like:carrier_cnpj", "in:number:300"],
      ["like:carrier_cnpj", "in:number:50"],
    ]);
  });

  it("falha na gravação: mostra o erro e não informa sucesso", async () => {
    const { db } = fakeDb(base, { error: { code: "XX000" } });
    await expect(
      importInvoiceSheet(db, { file_name: "f", invoices: sheet(["733421"]) }, "x"),
    ).rejects.toThrow("Nenhum registro desta planilha foi salvo");
  });

  it("perfil sem permissão de escrita não importa", async () => {
    const { db } = fakeDb({ ...base, __canWrite: [{}] });
    await expect(
      importInvoiceSheet(db, { file_name: "f", invoices: sheet(["733421"]) }, "x"),
    ).rejects.toThrow("permissão");
  });
});
