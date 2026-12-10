import { cteHasAlert, type CteRecord } from "@/components/audit/cte-detail-data";
import { AUDIT_TOLERANCE, aliasKey } from "./cte-audit";
import { DEFAULT_RULES } from "./freight-rules";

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
  /** CT-es com auditoria concluída (conforme, acima ou abaixo da tabela). */
  audited: number;
  /** CT-es sem auditoria concluída (sem tabela vigente ou com dados faltando). */
  unaudited: number;
  /** Até 10 transportadoras com mais CT-es auditados com divergência. */
  carrierErrors: CarrierErrors[];
  /** Tipos de erro (componente e sentido) nos CT-es auditados com divergência. */
  errorTypes: { label: string; ctes: number }[];
};

export type CarrierErrors = { name: string; errors: number; audited: number };

const isAudited = (r: CteRecord) =>
  r.auditOutcome === "conforme" || r.auditOutcome === "acima" || r.auditOutcome === "abaixo";
const isError = (r: CteRecord) => r.auditOutcome === "acima" || r.auditOutcome === "abaixo";

const FRETE_BASE = "frete_base";
const ruleLabel = new Map(DEFAULT_RULES.map((r) => [r.key, r.label.split(" — ")[0]!]));
ruleLabel.set(FRETE_BASE, "Frete (peso, valor e mínimo)");
ruleLabel.set("icms", "ICMS");
const byRuleLabel = new Map(DEFAULT_RULES.map((r) => [r.label.toLowerCase(), r.key]));

/** Agrupa o componente: frete peso, frete valor e ajuste de mínimo viram um só "frete". */
function componentGroup(name: string): string {
  const lower = name.trim().toLowerCase();
  const key =
    aliasKey(name) ??
    byRuleLabel.get(lower) ??
    (lower.startsWith("frete mínimo") ? "frete_minimo" : lower.startsWith("icms") ? "icms" : "");
  if (key === "frete_peso" || key === "frete_valor" || key === "frete_minimo") return FRETE_BASE;
  return key || name.trim().toUpperCase();
}

const cents = (v: number) => Math.round(v * 100) / 100;

/**
 * Tipos de erro de um CT-e auditado com divergência: cada grupo de componentes que não bate
 * com a tabela. Componente cobrado com outro nome e mesmo valor de um previsto na tabela
 * (ex.: "POS" × "SEC/CAT") não conta como erro.
 */
export function cteErrorTypes(r: CteRecord): string[] {
  if (!isError(r)) return [];
  const groups = new Map<string, { charged: number; table: number }>();
  for (const c of r.components) {
    const g = groups.get(componentGroup(c.name)) ?? { charged: 0, table: 0 };
    if (c.carrier.status === "informed") g.charged += c.carrier.value;
    if (c.audited.status === "informed") g.table += c.audited.value;
    groups.set(componentGroup(c.name), g);
  }
  const diffs = [...groups]
    .map(([key, g]) => ({ key, charged: cents(g.charged), table: cents(g.table) }))
    .filter((d) => Math.abs(d.charged - d.table) > AUDIT_TOLERANCE);
  const onlyCharged = diffs.filter((d) => d.table === 0);
  const onlyTable = diffs.filter((d) => d.charged === 0);
  const paired = new Set<string>();
  for (const c of onlyCharged) {
    const t = onlyTable.find(
      (x) => !paired.has(x.key) && Math.abs(x.table - c.charged) <= AUDIT_TOLERANCE,
    );
    if (t) paired.add(t.key).add(c.key);
  }
  const types = diffs
    .filter((d) => !paired.has(d.key))
    .map((d) => {
      const label = ruleLabel.get(d.key) ?? d.key;
      return d.table === 0
        ? `${label} cobrado sem previsão na tabela`
        : d.charged === 0
          ? `${label} não cobrado`
          : `${label} ${d.charged > d.table ? "acima" : "abaixo"} da tabela`;
    });
  if (!types.length)
    types.push(`Total ${r.auditOutcome === "acima" ? "acima" : "abaixo"} da tabela`);
  return [...new Set(types)];
}

export function carrierErrorRanking(records: CteRecord[], limit = 10): CarrierErrors[] {
  const by = new Map<string, CarrierErrors>();
  for (const r of records.filter(isAudited)) {
    const row = by.get(r.carrier) ?? { name: r.carrier, errors: 0, audited: 0 };
    row.audited++;
    if (isError(r)) row.errors++;
    by.set(r.carrier, row);
  }
  return [...by.values()]
    .filter((c) => c.errors > 0)
    .sort((a, b) => b.errors - a.errors || a.name.localeCompare(b.name))
    .slice(0, limit);
}

export function errorTypeRanking(records: CteRecord[], limit = 10) {
  const count = new Map<string, number>();
  for (const r of records) for (const t of cteErrorTypes(r)) count.set(t, (count.get(t) ?? 0) + 1);
  const sorted = [...count]
    .map(([label, ctes]) => ({ label, ctes }))
    .sort((a, b) => b.ctes - a.ctes || a.label.localeCompare(b.label));
  if (sorted.length <= limit) return sorted;
  const rest = sorted.slice(limit - 1).reduce((t, e) => t + e.ctes, 0);
  return [...sorted.slice(0, limit - 1), { label: "Outros", ctes: rest }];
}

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
    audited: records.filter(isAudited).length,
    unaudited: records.filter((r) => !isAudited(r)).length,
    carrierErrors: carrierErrorRanking(records),
    errorTypes: errorTypeRanking(records),
    latest: [...alerts]
      .sort((a, b) => (b.source?.issuedOn ?? "").localeCompare(a.source?.issuedOn ?? ""))
      .slice(0, 10),
  };
}
