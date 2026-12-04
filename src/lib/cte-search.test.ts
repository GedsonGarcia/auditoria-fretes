import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));

import { parseCteSearch } from "./cte-list-schema";
import { queryCtes, searchConditions } from "./cte-source.functions";
import { buildCteRequest } from "@/components/audit/useCteList";

const key = (n: number) => String(n).padStart(44, "3");

describe("busca de CT-es no banco", () => {
  it("entende número, vários números, chave, CNPJ e nome", () => {
    expect(parseCteSearch("000123")).toEqual({ kind: "numbers", numbers: ["123"] });
    expect(parseCteSearch("123, 456 789")).toEqual({
      kind: "numbers",
      numbers: ["123", "456", "789"],
    });
    expect(parseCteSearch(key(1))).toEqual({ kind: "key", key: key(1) });
    expect(parseCteSearch("82.110.818/0025-07")).toEqual({
      kind: "document",
      digits: "82110818002507",
    });
    expect(parseCteSearch("Alfa (Transp)")).toEqual({ kind: "text", text: "Alfa Transp" });
    expect(parseCteSearch("  ")).toEqual({ kind: "none" });
  });

  it("monta os filtros do banco para cada tipo de busca", () => {
    expect(searchConditions("123,456")).toBe("number.in.(123,456)");
    expect(searchConditions(key(1))).toBe(`access_key.eq.${key(1)},invoice_keys.cs.{${key(1)}}`);
    expect(searchConditions("Alfa")).toContain(`carrier_name.ilike."%Alfa%"`);
    expect(searchConditions("")).toBeNull();
  });

  it("filtro de fatura vira lista de chaves para o servidor", () => {
    const index = [
      { key: key(1), invoice: "F-1" },
      { key: key(2), invoice: "F-2" },
    ];
    const period = { from: "2026-11-01", to: "2026-11-30" };
    expect(buildCteRequest(period, index)).toEqual(period);
    expect(buildCteRequest({ ...period, invoice: "with" }, index).onlyKeys).toEqual([
      key(1),
      key(2),
    ]);
    expect(buildCteRequest({ ...period, invoice: "n:F-2" }, index).onlyKeys).toEqual([key(2)]);
    expect(buildCteRequest({ ...period, invoice: "without" }, index).excludeKeys).toHaveLength(2);
  });
});

/** Banco falso de CT-es: registra os filtros e devolve linhas ordenadas. */
function fakeCtes(total: number) {
  const rows = Array.from({ length: total }, (_, i) => ({
    access_key: key(i + 1),
    number: String(i + 1),
    issued_at: `2026-11-${String(1 + (i % 28)).padStart(2, "0")}T12:00:00Z`,
    invoice_keys: [],
    quantities: [],
    components: [],
  }));
  const calls: string[][] = [];
  const from = () => {
    const filters: string[] = [];
    let keys: string[] | null = null;
    let range: [number, number] | null = null;
    let limit = Infinity;
    let count = false;
    const builder = {
      select: (_c: string, opts?: { count?: string }) => {
        count = Boolean(opts?.count);
        return builder;
      },
      gte: () => builder,
      lte: () => builder,
      eq: (c: string) => (filters.push(`eq:${c}`), builder),
      or: (f: string) => (filters.push(`or:${f}`), builder),
      in: (_c: string, values: string[]) => ((keys = values), builder),
      order: () => builder,
      limit: (n: number) => ((limit = n), builder),
      range: (a: number, b: number) => ((range = [a, b]), builder),
      then: (resolve: (v: unknown) => unknown) => {
        calls.push(filters);
        let data = rows.filter((r) => !keys || keys.includes(r.access_key));
        if (range) data = data.slice(range[0], range[1] + 1);
        data = data.slice(0, limit);
        return Promise.resolve({ data, error: null, count: count ? rows.length : null }).then(
          resolve,
        );
      },
    };
    return builder;
  };
  return { db: { from } as unknown as SupabaseClient<Database>, calls };
}

describe("consulta de CT-es além dos exibidos", () => {
  const period = { from: "2026-11-01", to: "2026-11-30" };

  it("mostra até o limite e informa o total encontrado no banco", async () => {
    const { db } = fakeCtes(30);
    const result = await queryCtes(db, { ...period, limit: 10 });
    expect(result.records).toHaveLength(10);
    expect(result.truncated).toBe(true);
    expect(result.total).toBe(30);
  });

  it("busca e filial vão juntas para o banco", async () => {
    const { db, calls } = fakeCtes(3);
    await queryCtes(db, { ...period, search: "Alfa", branchCnpj: "07523452000105" });
    expect(calls[0]?.[0]).toMatch(/^or:and\(or\(.*\),or\(.*payer_cnpj\.eq\.07523452000105/);
  });

  it("com fatura: consulta só as chaves das faturas, em lotes", async () => {
    const { db } = fakeCtes(450);
    const onlyKeys = Array.from({ length: 450 }, (_, i) => key(i + 1));
    const result = await queryCtes(db, { ...period, onlyKeys, limit: 500 });
    expect(result.records).toHaveLength(450);
    expect(result.total).toBe(450);
  });

  it("sem fatura: percorre o período fora das chaves faturadas", async () => {
    const { db } = fakeCtes(1500);
    const excludeKeys = Array.from({ length: 1490 }, (_, i) => key(i + 1));
    const result = await queryCtes(db, { ...period, excludeKeys, limit: 500 });
    expect(result.records.map((r) => r.number).sort()).toEqual(
      Array.from({ length: 10 }, (_, i) => String(1491 + i)).sort(),
    );
    expect(result.total).toBe(10);
  });
});
