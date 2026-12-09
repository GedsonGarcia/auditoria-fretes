import { describe, expect, it } from "vitest";
import { READ_PAGE, readAllPages } from "./read-all";

describe("Leitura de todas as linhas em páginas", () => {
  it("passa do limite de 1.000 linhas por consulta do banco", async () => {
    const table = Array.from({ length: 1769 }, (_, i) => i);
    const calls: [number, number][] = [];
    const result = await readAllPages(async (from, to) => {
      calls.push([from, to]);
      return { data: table.slice(from, to + 1), error: null };
    });
    expect(result.data).toHaveLength(1769);
    expect(calls).toEqual([
      [0, READ_PAGE - 1],
      [READ_PAGE, 2 * READ_PAGE - 1],
    ]);
  });

  it("devolve o erro de qualquer página", async () => {
    const result = await readAllPages(async (from) =>
      from
        ? { data: null, error: { code: "x" } }
        : { data: new Array(READ_PAGE).fill(0), error: null },
    );
    expect(result).toEqual({ data: null, error: { code: "x" } });
  });

  it("acima do limite falha em vez de cortar a lista sem avisar", async () => {
    const result = await readAllPages(
      async () => ({ data: new Array(READ_PAGE).fill(0), error: null }),
      2 * READ_PAGE,
    );
    expect(result.data).toBeNull();
    expect(result.error).toMatchObject({ code: "too_many_rows" });
  });
});
