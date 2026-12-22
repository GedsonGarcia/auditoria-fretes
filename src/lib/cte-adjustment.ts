import type { CteRecord, FreightAmount } from "@/components/audit/cte-detail-data";
import { AUDIT_TOLERANCE } from "./cte-audit";

/**
 * Ajuste manual da auditoria (Auditoria de Faturas › Ver CT-es › detalhe do CT-e).
 *
 * Quando a tabela calcula MAIS do que a transportadora cobrou (CT-e "abaixo da tabela") e a
 * diferença cabe no limite cadastrado em Configurações, quem tem perfil de escrita pode reduzir
 * o valor calculado de componentes da decomposição, com justificativa obrigatória. O registro
 * é histórico (somente inserção): desfazer grava outro registro. O ajuste só vale enquanto a
 * auditoria continuar dando o mesmo valor calculado; se a tabela mudar, ele deixa de ser
 * aplicado e o CT-e volta ao resultado da tabela.
 */

export type AdjustmentLimit = {
  id: string;
  /** Diferença máxima em R$ (null = sem limite em R$). */
  max_brl: number | null;
  /** Diferença máxima em % do valor calculado (null = sem limite em %). */
  max_pct: number | null;
  valid_from: string;
  notes?: string | undefined;
  created_at?: string | undefined;
};

export type AdjustedComponent = { name: string; calculated: number; adjusted: number };

export type CteAdjustment = {
  id: string;
  cte_key: string;
  action: "ajuste" | "desfazer";
  components: AdjustedComponent[];
  /** Total calculado pela tabela no momento do ajuste. */
  audited_before: number;
  /** Total depois do ajuste. */
  audited_after: number;
  /** Frete cobrado no CT-e. */
  charged: number;
  reason: string;
  created_by_email?: string | undefined;
  created_at?: string | undefined;
};

/** Ajuste aplicado ao CT-e, para a tela mostrar o que mudou e quem ajustou. */
export type AppliedAdjustment = CteAdjustment & { stale: boolean };

export const MIN_REASON = 10;
const round2 = (n: number) => Math.round(n * 100) / 100;
const value = (a: FreightAmount | undefined) => (a?.status === "informed" ? a.value : null);
const brl = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/** Limite vigente na data: o de início mais recente até ela (e, no mesmo dia, o último). */
export function currentLimit(limits: AdjustmentLimit[], day: string): AdjustmentLimit | null {
  let best: AdjustmentLimit | null = null;
  for (const l of limits)
    if (
      l.valid_from <= day &&
      (!best ||
        l.valid_from > best.valid_from ||
        (l.valid_from === best.valid_from && (l.created_at ?? "") > (best.created_at ?? "")))
    )
      best = l;
  return best;
}

/** Diferença ajustável do CT-e: calculado − cobrado (positiva só quando a tabela deu a mais). */
export function adjustableDiff(record: CteRecord): number | null {
  const audited = value(record.audited);
  const charged = value(record.freight);
  if (audited === null || charged === null || record.auditOutcome !== "abaixo") return null;
  const diff = round2(audited - charged);
  return diff > AUDIT_TOLERANCE ? diff : null;
}

/** Texto do limite, ex.: "até R$ 5,00 e 1% do valor calculado". */
export function limitText(limit: AdjustmentLimit) {
  const parts = [
    limit.max_brl !== null ? brl(limit.max_brl) : null,
    limit.max_pct !== null
      ? `${limit.max_pct.toLocaleString("pt-BR", { maximumFractionDigits: 2 })}% do valor calculado`
      : null,
  ].filter(Boolean);
  return parts.length ? `até ${parts.join(" e ")}` : "sem limite definido";
}

/** Pode ajustar? Responde o motivo quando não pode. */
export function adjustCheck(
  record: CteRecord,
  limit: AdjustmentLimit | null,
): { ok: true; diff: number } | { ok: false; reason: string } {
  const diff = adjustableDiff(record);
  if (diff === null)
    return {
      ok: false,
      reason: "O ajuste manual só vale quando a tabela calcula mais do que o frete cobrado.",
    };
  if (!limit || (limit.max_brl === null && limit.max_pct === null))
    return {
      ok: false,
      reason:
        "Cadastre o limite para ajuste manual em Configurações › Parametrizações para ajustar.",
    };
  const audited = value(record.audited)!;
  const overBrl = limit.max_brl !== null && diff > limit.max_brl + 1e-9;
  const overPct = limit.max_pct !== null && diff > (audited * limit.max_pct) / 100 + 1e-9;
  if (overBrl || overPct)
    return {
      ok: false,
      reason: `Diferença de ${brl(diff)} acima do limite para ajuste manual (${limitText(limit)}).`,
    };
  return { ok: true, diff };
}

/** Componentes que podem ser ajustados: os que têm valor calculado maior que zero. */
export function adjustableComponents(record: CteRecord) {
  return record.components.flatMap((c) => {
    const calc = value(c.audited);
    return calc !== null && calc > 0 ? [{ name: c.name, calculated: calc }] : [];
  });
}

/**
 * Valida os valores digitados (por nome do componente). Cada componente fica entre zero e o
 * calculado; o total ajustado não pode ficar abaixo do frete cobrado, e algo precisa mudar.
 */
export function validateAdjustment(
  record: CteRecord,
  values: Record<string, string>,
  reason: string,
): { ok: true; components: AdjustedComponent[]; total: number } | { ok: false; problem: string } {
  const audited = value(record.audited);
  const charged = value(record.freight);
  if (audited === null || charged === null)
    return { ok: false, problem: "CT-e sem valor auditado." };
  const components: AdjustedComponent[] = [];
  for (const c of adjustableComponents(record)) {
    const raw = (values[c.name] ?? "").trim();
    if (!raw) continue;
    const n = Number(raw.replace(/\./g, "").replace(",", "."));
    if (!Number.isFinite(n) || n < 0) return { ok: false, problem: `Valor inválido em ${c.name}.` };
    if (n > c.calculated + 1e-9)
      return {
        ok: false,
        problem: `${c.name}: o ajuste só reduz o valor calculado (${brl(c.calculated)}).`,
      };
    if (Math.abs(n - c.calculated) > 0.004)
      components.push({ name: c.name, calculated: c.calculated, adjusted: round2(n) });
  }
  if (!components.length) return { ok: false, problem: "Altere ao menos um componente." };
  const total = round2(audited - components.reduce((t, c) => t + c.calculated - c.adjusted, 0));
  if (total < charged - AUDIT_TOLERANCE)
    return {
      ok: false,
      problem: `O total ajustado (${brl(total)}) ficaria abaixo do frete cobrado (${brl(charged)}).`,
    };
  if (reason.trim().length < MIN_REASON)
    return { ok: false, problem: `Escreva a justificativa (mínimo ${MIN_REASON} caracteres).` };
  return { ok: true, components, total };
}

/** Último registro do CT-e; null quando não há ajuste ou ele foi desfeito. */
export function latestAdjustment(list: CteAdjustment[]): CteAdjustment | null {
  let last: CteAdjustment | null = null;
  for (const a of list) if (!last || (a.created_at ?? "") > (last.created_at ?? "")) last = a;
  return last && last.action === "ajuste" ? last : null;
}

/** Agrupa os registros por CT-e e devolve o ajuste em vigor de cada um. */
export function adjustmentsByKey(list: CteAdjustment[]): Map<string, CteAdjustment> {
  const groups = new Map<string, CteAdjustment[]>();
  for (const a of list) groups.set(a.cte_key, [...(groups.get(a.cte_key) ?? []), a]);
  const out = new Map<string, CteAdjustment>();
  for (const [key, items] of groups) {
    const last = latestAdjustment(items);
    if (last) out.set(key, last);
  }
  return out;
}

/**
 * Aplica o ajuste ao CT-e auditado. Se o valor calculado mudou desde o ajuste (tabela nova ou
 * reauditoria), o ajuste não é aplicado e o CT-e fica marcado como "ajuste desatualizado".
 */
export function applyAdjustment(record: CteRecord, adj: CteAdjustment | undefined): CteRecord {
  if (!adj) return record;
  const audited = value(record.audited);
  const charged = value(record.freight);
  if (audited === null || charged === null) return record;
  if (Math.abs(audited - adj.audited_before) > AUDIT_TOLERANCE)
    return { ...record, manualAdjustment: { ...adj, stale: true } };
  const byName = new Map(adj.components.map((c) => [c.name, c]));
  const components = record.components.map((c) => {
    const hit = byName.get(c.name);
    return hit ? { ...c, audited: { status: "informed" as const, value: hit.adjusted } } : c;
  });
  const total = round2(audited - adj.components.reduce((t, c) => t + c.calculated - c.adjusted, 0));
  const diff = round2(charged - total);
  const outcome = Math.abs(diff) <= AUDIT_TOLERANCE ? "conforme" : diff > 0 ? "acima" : "abaixo";
  const statusText =
    outcome === "conforme"
      ? "Conforme após ajuste manual"
      : outcome === "abaixo"
        ? `Cobrado ${brl(-diff)} abaixo da tabela (após ajuste manual)`
        : `Cobrado ${brl(diff)} acima da tabela (após ajuste manual)`;
  const when = adj.created_at ? new Date(adj.created_at).toLocaleDateString("pt-BR") : "";
  const memory = [
    record.calculationMemory,
    `Ajuste manual${adj.created_by_email ? ` por ${adj.created_by_email}` : ""}${when ? ` em ${when}` : ""}: ${adj.components
      .map((c) => `${c.name} ${brl(c.calculated)} → ${brl(c.adjusted)}`)
      .join("; ")}. Total ${brl(audited)} → ${brl(total)}. Motivo: ${adj.reason}`,
  ]
    .filter(Boolean)
    .join("\n");
  return {
    ...record,
    audited: { status: "informed", value: total },
    components,
    auditOutcome: outcome,
    status: statusText,
    calculationMemory: memory,
    manualAdjustment: { ...adj, stale: false },
  };
}
