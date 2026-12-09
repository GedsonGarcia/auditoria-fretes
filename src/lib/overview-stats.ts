import { cteHasAlert, type CteRecord } from "@/components/audit/cte-detail-data";

/**
 * Indicadores da Visão Geral a partir dos CT-es do período já auditados (tabela vigente) e
 * das faturas do filtro. Nada é estimado: CT-e sem auditoria conta como alerta pendente.
 */

const MONTHS = ["JAN", "FEV", "MAR", "ABR", "MAI", "JUN", "JUL", "AGO", "SET", "OUT", "NOV", "DEZ"];

const informed = (a: CteRecord["freight"]) => (a.status === "informed" ? a.value : null);
/** Diferença cobrado − tabela do CT-e auditado (null sem valores). */
export function cteDifference(record: CteRecord): number | null {
  const charged = informed(record.freight);
  const audited = informed(record.audited);
  return charged !== null && audited !== null ? Math.round((charged - audited) * 100) / 100 : null;
}

/** Criticidade do alerta: cobrança acima da tabela é alta; pendência, média; abaixo, baixa. */
export function alertSeverity(record: CteRecord): "Alta" | "Média" | "Baixa" {
  if (record.auditOutcome === "acima") return "Alta";
  if (record.auditOutcome === "pendente") return "Média";
  return "Baixa";
}

export type OverviewStats = {
  ctes: number;
  linked: number;
  open: number;
  alerts: number;
  above: { count: number; amount: number };
  below: { count: number; amount: number };
  pending: number;
  months: { key: string; label: string; ctes: number; alerts: number }[];
  topCarrier: { name: string; alerts: number } | null;
  latest: CteRecord[];
};

/** Meses do período (no máximo os 6 últimos), no formato YYYY-MM. */
export function periodMonths(from: string, to: string): string[] {
  const out: string[] = [];
  let [y, m] = from.slice(0, 7).split("-").map(Number) as [number, number];
  const end = to.slice(0, 7);
  for (let guard = 0; guard < 240; guard++) {
    const key = `${y}-${String(m).padStart(2, "0")}`;
    out.push(key);
    if (key >= end) break;
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
  }
  return out.slice(-6);
}

export function overviewStats(
  records: CteRecord[],
  period: { from: string; to: string },
): OverviewStats {
  const alerts = records.filter(cteHasAlert);
  const sum = (list: CteRecord[]) =>
    Math.round(list.reduce((t, r) => t + Math.abs(cteDifference(r) ?? 0), 0) * 100) / 100;
  const above = alerts.filter((r) => r.auditOutcome === "acima");
  const below = alerts.filter((r) => r.auditOutcome === "abaixo");
  const monthOf = (r: CteRecord) => (r.source?.issuedOn ?? "").slice(0, 7);
  const months = periodMonths(period.from, period.to).map((key) => ({
    key,
    label: `${MONTHS[Number(key.slice(5, 7)) - 1]}/${key.slice(2, 4)}`,
    ctes: records.filter((r) => monthOf(r) === key).length,
    alerts: alerts.filter((r) => monthOf(r) === key).length,
  }));
  const byCarrier = new Map<string, number>();
  for (const r of alerts) byCarrier.set(r.carrier, (byCarrier.get(r.carrier) ?? 0) + 1);
  const top = [...byCarrier].sort((a, b) => b[1] - a[1])[0];
  return {
    ctes: records.length,
    linked: records.filter((r) => r.invoice).length,
    open: records.filter((r) => !r.invoice).length,
    alerts: alerts.length,
    above: { count: above.length, amount: sum(above) },
    below: { count: below.length, amount: sum(below) },
    pending: alerts.filter((r) => r.auditOutcome === "pendente").length,
    months,
    topCarrier: top ? { name: top[0], alerts: top[1] } : null,
    latest: [...alerts]
      .sort((a, b) => (b.source?.issuedOn ?? "").localeCompare(a.source?.issuedOn ?? ""))
      .slice(0, 10),
  };
}
