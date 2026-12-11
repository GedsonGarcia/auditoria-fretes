import { describe, expect, it } from "vitest";
import type { CteRecord } from "@/components/audit/cte-detail-data";
import {
  branchCards,
  branchStates,
  heroStats,
  recordBranchId,
  resultSlices,
  toggleSelection,
  vsAverage,
} from "./overview-dash";
import { presetPeriod } from "@/components/audit/Overview";

const branches = [
  { id: "es", cnpj: "11.111.111/0001-11", name: "Rede ANCORA ES", state: "ES" },
  { id: "sp1", cnpj: "22222222000122", name: "Rede ANCORA SP", state: "SP" },
  { id: "sp2", cnpj: "33333333000133", name: "Rede ANCORA SP 2", state: "SP" },
];

const cte = (
  n: number,
  issuedOn: string,
  extra: Partial<CteRecord> = {},
  payer = "11111111000111",
) =>
  ({
    id: String(n),
    number: String(n),
    carrier: "ALFA",
    invoice: "",
    freight: { status: "informed", value: 110 },
    audited: { status: "informed", value: 100 },
    auditOutcome: "acima",
    components: [],
    source: { issuedOn, payerCnpj: payer, carrierCnpj: "44444444000144" },
    ...extra,
  }) as CteRecord;

describe("Visão Geral no padrão dos dashboards", () => {
  it("seleção: clique escolhe, Ctrl+clique soma ou tira, clique na única volta a todas", () => {
    expect(toggleSelection([], "ES", false)).toEqual(["ES"]);
    expect(toggleSelection(["ES"], "SP", false)).toEqual(["SP"]);
    expect(toggleSelection(["ES"], "SP", true)).toEqual(["ES", "SP"]);
    expect(toggleSelection(["ES", "SP"], "ES", true)).toEqual(["SP"]);
    expect(toggleSelection(["ES"], "ES", false)).toEqual([]);
  });

  it("acha a filial pelo CNPJ do tomador e agrupa as filiais por UF", () => {
    expect(recordBranchId(cte(1, "2026-12-01"), branches)).toBe("es");
    expect(recordBranchId(cte(1, "2026-12-01", {}, "99999999000199"), branches)).toBeNull();
    expect(branchStates(branches)).toEqual([
      { uf: "ES", ids: ["es"] },
      { uf: "SP", ids: ["sp1", "sp2"] },
    ]);
  });

  it("resume o período e compara o dia anterior fechado com a média", () => {
    const records = [
      cte(1, "2026-12-08"),
      cte(2, "2026-12-08", {
        auditOutcome: "conforme",
        audited: { status: "informed", value: 110 },
      }),
      cte(3, "2026-12-09", { auditOutcome: "abaixo", audited: { status: "informed", value: 120 } }),
      cte(4, "2026-12-10", { auditOutcome: "pendente", audited: { status: "pending" } }),
    ];
    const hero = heroStats(records, { to: "2026-12-10" }, "2026-12-10", branches);
    expect(hero).toMatchObject({
      freight: 440,
      ctes: 4,
      carriers: 1,
      branches: 1,
      audited: 3,
      conformes: 1,
      divergent: 2,
      above: 10,
      below: 10,
    });
    // Hoje (10/12) ainda não fechou: o dia fechado é 09/12, comparado com 08 e 09.
    expect(hero.day).toEqual({
      date: "2026-12-09",
      figures: { ctes: 1, freight: 110, divergent: 1 },
      average: { ctes: 1.5, freight: 165, divergent: 1 },
      days: 2,
    });
    expect(vsAverage(1, 1.5)).toBe(-33.3);
    expect(vsAverage(1, 0)).toBeNull();
  });

  it("monta os cartões por UF e as fatias do resultado", () => {
    const records = [
      cte(1, "2026-12-01"),
      cte(2, "2026-12-03", { auditOutcome: "conforme" }, "22222222000122"),
      cte(3, "2026-12-03", {}, "33333333000133"),
    ];
    const cards = branchCards(records, branches, { from: "2026-12-01", to: "2026-12-03" });
    expect(cards.map((c) => [c.uf, c.ctes, c.freight, c.conformes, c.divergent, c.series])).toEqual(
      [
        ["SP", 2, 220, 1, 1, [0, 0, 2]],
        ["ES", 1, 110, 0, 1, [1, 0, 0]],
      ],
    );
    expect(resultSlices(records).map((s) => [s.key, s.value])).toEqual([
      ["conforme", 1],
      ["acima", 2],
    ]);
  });

  it("botões de período do topo terminam hoje (Brasília)", () => {
    const now = new Date("2026-12-11T15:00:00Z");
    expect(presetPeriod("30d", now)).toEqual({ from: "2026-11-12", to: "2026-12-11" });
    expect(presetPeriod("mes", now)).toEqual({ from: "2026-12-01", to: "2026-12-11" });
    expect(presetPeriod("2m", now)).toEqual({ from: "2026-11-01", to: "2026-12-11" });
  });
});
