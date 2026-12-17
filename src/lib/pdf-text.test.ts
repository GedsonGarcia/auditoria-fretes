import { describe, expect, it } from "vitest";
import { itemsToRows } from "./pdf-text";

describe("texto do PDF em linhas e colunas", () => {
  it("agrupa por altura e separa colunas pelo espaço entre os trechos", () => {
    const rows = itemsToRows([
      { str: "Belo", x: 40, y: 700, w: 20, h: 10 },
      { str: "Horizonte", x: 62, y: 700.5, w: 40, h: 10 },
      { str: "MG", x: 120, y: 700, w: 14, h: 10 },
      { str: "R$ 29,00", x: 160, y: 699.6, w: 36, h: 10 },
      { str: "GRIS", x: 40, y: 680, w: 22, h: 10 },
    ]);
    expect(rows.map((r) => r.map((c) => c.text))).toEqual([
      ["Belo Horizonte", "MG", "R$ 29,00"],
      ["GRIS"],
    ]);
    expect(rows[0]?.[0]).toMatchObject({ x0: 40, x1: 102 });
  });
});
