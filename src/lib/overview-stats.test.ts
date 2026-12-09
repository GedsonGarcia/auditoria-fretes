import { describe, expect, it } from "vitest";
import type { CteRecord } from "@/components/audit/cte-detail-data";
import { overviewStats, periodMonths } from "./overview-stats";

const cte = (n: number, issuedOn: string, extra: Partial<CteRecord> = {}) =>
  ({
    id: String(n),
    number: String(n),
    carrier: "ALFA",
    invoice: "",
    freight: { status: "informed", value: 110 },
    audited: { status: "informed", value: 100 },
    auditOutcome: "conforme",
    source: { issuedOn },
    ...extra,
  }) as CteRecord;

describe("indicadores da Visão Geral", () => {
  it("lista os meses do período (até 6)", () => {
    expect(periodMonths("2026-11-01", "2026-12-09")).toEqual(["2026-11", "2026-12"]);
    expect(periodMonths("2026-01-01", "2026-12-31")).toHaveLength(6);
  });

  it("conta CT-es, vínculos, alertas e diferenças", () => {
    const stats = overviewStats(
      [
        cte(1, "2026-11-05", { invoice: "F-1" }),
        cte(2, "2026-11-06", { auditOutcome: "acima" }),
        cte(3, "2026-12-01", { auditOutcome: "pendente", audited: { status: "pending" } }),
      ],
      { from: "2026-11-01", to: "2026-12-09" },
    );
    expect(stats).toMatchObject({ ctes: 3, linked: 1, open: 2, alerts: 2, pending: 1 });
    expect(stats.above).toEqual({ count: 1, amount: 10 });
    expect(stats.months.map((m) => [m.label, m.ctes, m.alerts])).toEqual([
      ["NOV/26", 2, 1],
      ["DEZ/26", 1, 1],
    ]);
    expect(stats.latest.map((r) => r.number)).toEqual(["3", "2"]);
  });
});
