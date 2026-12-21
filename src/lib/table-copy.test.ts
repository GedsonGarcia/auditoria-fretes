import { describe, expect, it } from "vitest";
import { carrierSquareRename, planSquareCopy } from "./table-versions";

describe("planSquareCopy", () => {
  const squares = [
    { id: "a1", name: "Capital", state: "SP", carrier_id: "A" },
    { id: "a2", name: "Interior", state: "SP", carrier_id: "A" },
    { id: "b1", name: "capital", state: "SP", carrier_id: "B" },
    { id: "g", name: "Geral", state: "RJ", carrier_id: null },
  ];
  it("reaproveita a praça da nova transportadora e cria só as que faltam", () => {
    const plan = planSquareCopy(["a1", "a2", "g", "a1"], "B", squares);
    expect([...plan.reuse]).toEqual([["a1", "b1"]]);
    expect(plan.create.map((c) => [c.square.id, c.name])).toEqual([["a2", "Interior"]]);
  });
  it("não mexe em praças sem transportadora ou já da transportadora de destino", () => {
    const plan = planSquareCopy(["g", "b1"], "B", squares);
    expect(plan.reuse.size).toBe(0);
    expect(plan.create).toEqual([]);
  });
  it("troca o nome da transportadora no nome da praça", () => {
    const rename = carrierSquareRename(["RAPIDO VELOSTER", "RAPIDO VELOSTER AGENCIAMENTO"], "ALFA");
    expect(rename("RAPIDO VELOSTER- CAPITAL")).toBe("ALFA- CAPITAL");
    expect(rename("Interior SP")).toBe("Interior SP");
    const vs = [
      { id: "v1", name: "RAPIDO VELOSTER- CAPITAL", state: "SP", carrier_id: "A" },
      { id: "x1", name: "ALFA- CAPITAL", state: "SP", carrier_id: "B" },
    ];
    expect([...planSquareCopy(["v1"], "B", vs, rename).reuse]).toEqual([["v1", "x1"]]);
  });
});
