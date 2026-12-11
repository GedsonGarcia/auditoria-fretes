import type { CteRecord } from "@/components/audit/cte-detail-data";
import { findCarrier } from "./invoice-sheet";
import { cteDifference } from "./overview-stats";

/**
 * Cálculos da Visão Geral no padrão dos dashboards da Logística Nacional: card de destaque,
 * "dia anterior fechado", filtros por transportadora e filial (UF) e cartões de filial.
 * Tudo sai dos CT-es do período já auditados; nada é estimado.
 */

type Branch = { id: string; cnpj: string; name: string; state: string };
type Carrier = { id: string; cnpj: string };

const digits = (v: string | undefined) => (v ?? "").replace(/\D/g, "");
const informed = (a: CteRecord["freight"]) => (a.status === "informed" ? a.value : 0);
const cents = (v: number) => Math.round(v * 100) / 100;
export const isAudited = (r: CteRecord) =>
  r.auditOutcome === "conforme" || r.auditOutcome === "acima" || r.auditOutcome === "abaixo";
export const isDivergent = (r: CteRecord) =>
  r.auditOutcome === "acima" || r.auditOutcome === "abaixo";

/** Filial Rede ANCORA do CT-e: tomadora, remetente ou destinatária (nessa ordem). */
export function recordBranchId(r: CteRecord, branches: Branch[]): string | null {
  const src = r.source;
  if (!src) return null;
  for (const cnpj of [src.payerCnpj, src.senderCnpj, src.recipientCnpj]) {
    const d = digits(cnpj);
    const found = d ? branches.find((b) => digits(b.cnpj) === d) : undefined;
    if (found) return found.id;
  }
  return null;
}

/** Transportadora cadastrada do CT-e (CNPJ exato ou mesma raiz). */
export function recordCarrierId(r: CteRecord, carriers: Carrier[]): string | null {
  const cnpj = digits(r.source?.carrierCnpj);
  return cnpj ? (findCarrier(cnpj.padStart(14, "0"), carriers)?.id ?? null) : null;
}

/** UFs das filiais, cada uma com os ids das filiais daquele estado. */
export function branchStates(branches: Branch[]): { uf: string; ids: string[] }[] {
  const byUf = new Map<string, string[]>();
  for (const b of branches) {
    const uf = (b.state || b.name.slice(-2)).toUpperCase();
    byUf.set(uf, [...(byUf.get(uf) ?? []), b.id]);
  }
  return [...byUf].map(([uf, ids]) => ({ uf, ids })).sort((a, b) => a.uf.localeCompare(b.uf));
}

/**
 * Seleção da linha de filiais: clique escolhe só aquela; Ctrl/⌘+clique soma ou tira;
 * clicar de novo na única marcada volta para "Todas filiais" (lista vazia).
 */
export function toggleSelection(current: string[], value: string, additive: boolean): string[] {
  if (additive)
    return current.includes(value) ? current.filter((v) => v !== value) : [...current, value];
  return current.length === 1 && current[0] === value ? [] : [value];
}

const dayOf = (r: CteRecord) => r.source?.issuedOn ?? "";
const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
/** Dias de `from` a `to` (aaaa-mm-dd), no máximo 400. */
export function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to && out.length < 400; d = addDays(d, 1)) out.push(d);
  return out;
}

export type DayFigures = { ctes: number; freight: number; divergent: number };
export type HeroStats = {
  freight: number;
  ctes: number;
  carriers: number;
  branches: number;
  audited: number;
  conformes: number;
  divergent: number;
  /** Cobrado acima da tabela (soma das diferenças positivas). */
  above: number;
  /** Cobrado abaixo da tabela (soma das diferenças negativas, em módulo). */
  below: number;
  /** Último dia fechado (anterior a hoje) com a comparação à média dos dias com CT-e. */
  day: {
    date: string;
    figures: DayFigures;
    average: DayFigures;
    days: number;
  } | null;
};

/** Variação % do dia sobre a média (null sem média). */
export const vsAverage = (value: number, average: number) =>
  average > 0 ? Math.round(((value - average) / average) * 1000) / 10 : null;

export function heroStats(
  records: CteRecord[],
  period: { to: string },
  today: string,
  branches: Branch[],
): HeroStats {
  const audited = records.filter(isAudited);
  const divergent = audited.filter(isDivergent);
  const diffs = divergent.map((r) => cteDifference(r) ?? 0);
  const byDay = new Map<string, DayFigures>();
  for (const r of records) {
    const day = dayOf(r);
    if (!day) continue;
    const f = byDay.get(day) ?? { ctes: 0, freight: 0, divergent: 0 };
    f.ctes++;
    f.freight += informed(r.freight);
    if (isDivergent(r)) f.divergent++;
    byDay.set(day, f);
  }
  // Dia anterior fechado: ontem (ou o fim do período, se ele já passou).
  const closed = period.to < today ? period.to : addDays(today, -1);
  const days = [...byDay.keys()].filter((d) => d <= closed);
  const sum = (key: keyof DayFigures) => days.reduce((t, d) => t + byDay.get(d)![key], 0);
  const n = days.length;
  return {
    freight: cents(records.reduce((t, r) => t + informed(r.freight), 0)),
    ctes: records.length,
    carriers: new Set(records.map((r) => r.source?.carrierCnpj || r.carrier)).size,
    branches: new Set(records.map((r) => recordBranchId(r, branches)).filter(Boolean)).size,
    audited: audited.length,
    conformes: audited.length - divergent.length,
    divergent: divergent.length,
    above: cents(diffs.filter((d) => d > 0).reduce((t, d) => t + d, 0)),
    below: cents(-diffs.filter((d) => d < 0).reduce((t, d) => t + d, 0)),
    day: n
      ? {
          date: closed,
          figures: {
            ...(byDay.get(closed) ?? { ctes: 0, freight: 0, divergent: 0 }),
          },
          average: {
            ctes: sum("ctes") / n,
            freight: sum("freight") / n,
            divergent: sum("divergent") / n,
          },
          days: n,
        }
      : null,
  };
}

export type BranchCard = {
  uf: string;
  ids: string[];
  ctes: number;
  freight: number;
  carriers: number;
  audited: number;
  conformes: number;
  divergent: number;
  /** CT-es por dia do período (minigráfico). */
  series: number[];
};

/** Cartões por UF de filial, do maior para o menor frete. */
export function branchCards(
  records: CteRecord[],
  branches: Branch[],
  period: { from: string; to: string },
): BranchCard[] {
  const days = daysBetween(period.from, period.to);
  const index = new Map(days.map((d, i) => [d, i]));
  return branchStates(branches)
    .map(({ uf, ids }) => {
      const list = records.filter((r) => ids.includes(recordBranchId(r, branches) ?? ""));
      const series = days.map(() => 0);
      for (const r of list) {
        const i = index.get(dayOf(r));
        if (i !== undefined) series[i]!++;
      }
      const audited = list.filter(isAudited);
      const divergent = audited.filter(isDivergent).length;
      return {
        uf,
        ids,
        ctes: list.length,
        freight: cents(list.reduce((t, r) => t + informed(r.freight), 0)),
        carriers: new Set(list.map((r) => r.source?.carrierCnpj || r.carrier)).size,
        audited: audited.length,
        conformes: audited.length - divergent,
        divergent,
        series,
      };
    })
    .filter((c) => c.ctes > 0)
    .sort((a, b) => b.freight - a.freight || a.uf.localeCompare(b.uf));
}

/** Fatias do resultado da auditoria (só as que têm CT-e). */
export function resultSlices(records: CteRecord[]) {
  const count = (test: (r: CteRecord) => boolean) => records.filter(test).length;
  return [
    { key: "conforme", label: "Conformes", value: count((r) => r.auditOutcome === "conforme") },
    { key: "acima", label: "Acima da tabela", value: count((r) => r.auditOutcome === "acima") },
    { key: "abaixo", label: "Abaixo da tabela", value: count((r) => r.auditOutcome === "abaixo") },
    { key: "pendente", label: "Sem auditoria", value: count((r) => !isAudited(r)) },
  ].filter((s) => s.value > 0);
}
