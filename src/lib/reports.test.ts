import { describe, expect, it } from "vitest";
import {
  buildBidReport,
  leadStats,
  scenarioIndicators,
  suggestRecommendation,
  type BidReportInput,
} from "./bid-report";
import { buildSavingReport, type SavingReportInput } from "./saving-report";
import { esc, pct, signed, brl } from "./report-html";

const bidInput = (): BidReportInput => ({
  kind: "bid",
  heading: "Serra <ES>",
  branch: "Serra",
  from: "2026-07-01",
  to: "2026-12-31",
  months: 6,
  generatedAt: new Date("2026-12-21T15:00:00Z"),
  ctes: 100,
  nf: 1_000_000,
  kg: 50_000,
  laneLabel: "UF de destino",
  scenarios: [
    {
      id: "atual",
      name: "Hoje",
      sub: "pago",
      color: "#99B0BE",
      cost: 30_000,
      covered: 100,
      current: true,
      lead: { avg: 2, known: 100, compared: 100, better: 0, equal: 100, worse: 0 },
    },
    {
      id: "p1",
      name: "Gama",
      sub: "proposta",
      color: "#003A5D",
      cost: 27_000,
      covered: 100,
      chosen: true,
      lead: { avg: 2.2, known: 100, compared: 100, better: 10, equal: 70, worse: 20 },
    },
    {
      id: "p2",
      name: "Delta",
      sub: "proposta",
      color: "#3DAE2B",
      cost: 28_500,
      covered: 90,
      lead: null,
    },
  ],
  lanes: [
    {
      label: "ES",
      ctes: 100,
      nf: 1_000_000,
      chosen: "Gama",
      cells: {
        atual: { cost: 30_000, lead: 2 },
        p1: { cost: 27_000, lead: 2.2 },
        p2: { cost: null, lead: null },
      },
    },
  ],
  history: [
    { month: "2026-11", paid: 5000 },
    { month: "2026-12", paid: 5100 },
  ],
  rounds: [{ label: "R1", totals: { p1: 28_000, p2: 29_000 } }],
  recommendation: "Aprovar <Gama>",
  points: ["Ponto 1", ""],
  notes: "Acordo em 05/12",
  references: "",
  allocation: "vencedora única (Gama)",
  options: ["Aprovar Gama", "Reprovar"],
  startOn: "2027-02-01",
});

describe("análise para aprovação do BID", () => {
  it("calcula as variações sobre o pago hoje", () => {
    const i = scenarioIndicators(
      { cost: 27_000 },
      { paid: 30_000, nf: 1_000_000, kg: 50_000, ctes: 100, months: 6 },
    );
    expect(i.delta).toBe(-3000);
    expect(i.deltaPct).toBeCloseTo(-0.1);
    expect(i.pctFrete).toBeCloseTo(0.027);
    expect(i.monthly).toBe(-500);
    expect(i.year).toBe(-6000);
    expect(i.yearCost).toBe(54_000);
  });

  it("compara prazos CT-e a CT-e só onde os dois são conhecidos", () => {
    expect(leadStats([2, 2, null, 3], [1, 2, 4, null])).toEqual({
      avg: 7 / 3,
      known: 3,
      compared: 2,
      better: 1,
      equal: 1,
      worse: 0,
    });
    expect(leadStats([1], [null])).toBeNull();
  });

  it("sugere a recomendação com economia, % de frete e prazo", () => {
    const { title, points } = suggestRecommendation(bidInput());
    expect(title).toBe("Recomendação: aprovar Gama");
    expect(points[0]).toBe(
      "Redução de 10,0% no custo de frete: R$ 500 por mês e R$ 6.000 em 12 meses.",
    );
    expect(points[1]).toContain("de 3,00% para 2,70%");
    expect(points[2]).toContain("Frente a Delta, a escolha evita R$ 3.000");
    expect(points[3]).toContain("de 2 para 2,2 dias úteis; 20% dos CT-es com prazo maior");
  });

  it("gera o HTML com os números e escapa o texto digitado", () => {
    const html = buildBidReport(bidInput());
    expect(html.startsWith("<!DOCTYPE html>")).toBe(true);
    expect(html).toContain("Aprovar &lt;Gama&gt;");
    expect(html).toContain("Serra &lt;ES&gt;");
    expect(html).not.toContain("<Gama>");
    expect(html).toContain("BID · troca de transportadora");
    expect(html).toContain("sem cobertura");
    expect(html).toContain("Rodadas de negociação");
    expect(html).toContain("Acordo em 05/12");
    expect(html).not.toContain("Referências de mercado");
    expect(html).toContain("2,70%");
  });
});

describe("relatório de saving", () => {
  const input = (): SavingReportInput => ({
    generatedAt: new Date("2026-12-21T15:00:00Z"),
    from: "2026-07-01",
    to: "2026-12-21",
    filters: "Todas as filiais",
    rows: [
      {
        origin: "reajuste",
        name: "Reajuste Beta",
        carriers: "Beta",
        branch: "Serra",
        start: "2026-11-01",
        projected: 34_000,
        realized: 5000,
        capture: 0.7,
        status: "Em captura",
        detail: "pedido 9,0% → negociado 5,0% · linear",
      },
      {
        origin: "auditoria",
        name: "Cobranças <acima>",
        carriers: "Gama",
        branch: "Serra",
        start: "",
        projected: 800,
        realized: 1200,
        capture: null,
        status: "Confirmada",
        detail: "",
      },
    ],
    months: [
      {
        key: "2026-12",
        projected: false,
        values: { auditoria: 1200, troca: 0, bid: 0, reajuste: 2500 },
      },
      {
        key: "2027-01",
        projected: true,
        values: { auditoria: 0, troca: 0, bid: 0, reajuste: 2833 },
      },
    ],
    realized: 6200,
    projectedActive: 34_000,
    projectedFuture: 0,
    contested: 800,
    capture: 0.7,
    initiativesAvailable: true,
  });

  it("mostra realizado, previsto, captura baixa e reajustes", () => {
    const html = buildSavingReport(input());
    expect(html).toContain("Relatório de saving de fretes");
    expect(html).toContain("R$ 6.200");
    expect(html).toContain("R$ 34,0 mil");
    expect(html).toContain("captura de 70%");
    expect(html).toContain("Negociações de reajuste");
    expect(html).toContain("pedido 9,0% → negociado 5,0%");
    expect(html).toContain("Cobranças &lt;acima&gt;");
    expect(html).toContain("jan/27*");
  });

  it("avisa quando as iniciativas ainda não podem ser registradas", () => {
    const html = buildSavingReport({ ...input(), initiativesAvailable: false });
    expect(html).toContain("a tabela no banco não foi criada");
  });
});

describe("formatação dos relatórios", () => {
  it("escapa, formata e sinaliza", () => {
    expect(esc(`<a href="x">'`)).toBe("&lt;a href=&quot;x&quot;&gt;&#39;");
    expect(pct(0.0219, 2)).toBe("2,19%");
    expect(signed(-500, brl)).toBe("−R$ 500");
    expect(signed(0.001, brl)).toBe("R$ 0");
  });
});
