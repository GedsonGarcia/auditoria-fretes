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
    components: [],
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
    expect(stats).toMatchObject({ audited: 2, unaudited: 1 });
    expect(stats.carrierErrors).toEqual([{ name: "ALFA", errors: 1, audited: 2 }]);
    expect(stats.errorTypes).toEqual([{ label: "Total acima da tabela", ctes: 1 }]);
  });

  it("ranqueia transportadoras e tipos de erro só com CT-es auditados", () => {
    const informed = (value: number) => ({ status: "informed" as const, value });
    const stats = overviewStats(
      [
        cte(1, "2026-11-05", {
          carrier: "BETA",
          auditOutcome: "acima",
          components: [
            { name: "FRETE PESO", carrier: informed(120), audited: informed(100) },
            { name: "DESPACHO", carrier: informed(5.4), audited: informed(0) },
            { name: "GRIS", carrier: informed(4.5), audited: informed(4.5) },
          ],
        }),
        cte(2, "2026-11-06", {
          carrier: "BETA",
          auditOutcome: "abaixo",
          components: [{ name: "TRT", carrier: informed(27.26), audited: informed(54.52) }],
        }),
        // Sem auditoria: não entra nos gráficos.
        cte(3, "2026-11-07", { carrier: "GAMA", auditOutcome: "pendente" }),
        cte(4, "2026-11-08", { carrier: "ALFA", auditOutcome: "acima" }),
      ],
      { from: "2026-11-01", to: "2026-11-30" },
    );
    expect(stats.carrierErrors.map((c) => [c.name, c.errors])).toEqual([
      ["BETA", 2],
      ["ALFA", 1],
    ]);
    expect(stats.errorTypes.map((e) => e.label).sort()).toEqual([
      "Despacho / Coleta cobrado sem previsão na tabela",
      "Frete (peso, valor e mínimo) acima da tabela",
      "TRT abaixo da tabela",
      "Total acima da tabela",
    ]);
  });
});
