import type { CteRecord } from "@/components/audit/cte-detail-data";

/**
 * Ocorrências da Central de Alertas, derivadas da auditoria de todos os CT-es (não do período
 * consultado na tela de CT-es). Cada ocorrência tem id estável (chave do CT-e + tipo), então
 * reauditar atualiza a mesma linha em vez de duplicar, e o status dado pelo usuário é mantido:
 * uma ocorrência RESOLVIDA nunca volta a PENDENTE por causa de uma nova auditoria.
 */

export const OCCURRENCE_STATUSES = ["PENDENTE", "EM ANÁLISE", "RESOLVIDO"] as const;
export type OccurrenceStatus = (typeof OCCURRENCE_STATUSES)[number];

export const OCCURRENCE_TYPES = {
  freight_difference: "Diferença de frete",
  audit_pending: "Auditoria pendente",
  min_goods: "Mercadoria abaixo do mínimo de embarque",
  duplicate_nf: "Possível cobrança duplicada",
  grouping: "Possível agrupamento",
} as const;

/** Tipos que o banco aceita desde o início (os demais dependem do pedido de banco, item 9). */
export const LEGACY_OCCURRENCE_TYPES: readonly OccurrenceType[] = [
  "freight_difference",
  "audit_pending",
];
export type OccurrenceType = keyof typeof OCCURRENCE_TYPES;

/** Dados calculados pela auditoria (o que a reauditoria pode atualizar). */
export type DerivedOccurrence = {
  id: string;
  cte_key: string;
  cte_number: string;
  type: OccurrenceType;
  carrier: string;
  branch: string;
  issued_on: string | null;
  description: string;
  /** Diferença cobrado − tabela (R$); nulo quando a auditoria ficou pendente. */
  amount: number | null;
};

export type StoredOccurrence = DerivedOccurrence & {
  status: OccurrenceStatus;
  updated_at?: string | undefined;
};

export const occurrenceId = (cteKey: string, type: OccurrenceType) => `${cteKey}:${type}`;

const value = (amount: CteRecord["freight"]) =>
  amount.status === "informed" ? amount.value : null;

/** Ocorrências de um conjunto de CT-es já auditados (conforme não gera ocorrência). */
export function deriveOccurrences(records: CteRecord[]): DerivedOccurrence[] {
  const list: DerivedOccurrence[] = [];
  for (const r of records) {
    if (!/^\d{44}$/.test(r.key)) continue;
    for (const f of r.findings ?? [])
      list.push({
        cte_key: r.key,
        cte_number: r.number,
        carrier: r.carrier,
        branch: r.branch,
        issued_on: r.source?.issuedOn ?? null,
        id: occurrenceId(r.key, f.type),
        type: f.type,
        description: f.text,
        amount: f.type === "min_goods" ? null : value(r.freight),
      });
    if (!r.auditOutcome || r.auditOutcome === "conforme") continue;
    const base = {
      cte_key: r.key,
      cte_number: r.number,
      carrier: r.carrier,
      branch: r.branch,
      issued_on: r.source?.issuedOn ?? null,
    };
    if (r.auditOutcome === "pendente") {
      list.push({
        ...base,
        id: occurrenceId(r.key, "audit_pending"),
        type: "audit_pending",
        description: r.status || "Auditoria pendente.",
        amount: null,
      });
      continue;
    }
    const charged = value(r.freight);
    const audited = value(r.audited);
    list.push({
      ...base,
      id: occurrenceId(r.key, "freight_difference"),
      type: "freight_difference",
      description: r.status,
      amount:
        charged !== null && audited !== null ? Math.round((charged - audited) * 100) / 100 : null,
    });
  }
  return list;
}

/**
 * Linhas a gravar (upsert por id) depois de uma auditoria. Ocorrência nova entra PENDENTE;
 * ocorrência existente mantém o status. Ocorrências que deixaram de existir não são apagadas.
 */
export function occurrencesToUpsert(
  derived: DerivedOccurrence[],
  stored: StoredOccurrence[],
): StoredOccurrence[] {
  const byId = new Map(stored.map((o) => [o.id, o]));
  const seen = new Set<string>();
  const rows: StoredOccurrence[] = [];
  for (const d of derived) {
    if (seen.has(d.id)) continue;
    seen.add(d.id);
    const old = byId.get(d.id);
    const status = old?.status ?? "PENDENTE";
    if (
      old &&
      old.description === d.description &&
      old.amount === d.amount &&
      old.carrier === d.carrier &&
      old.branch === d.branch &&
      old.issued_on === d.issued_on
    )
      continue;
    rows.push({ ...d, status });
  }
  return rows;
}

/** Filtro da tela: resolvidas ficam ocultas, salvo quando o filtro pede. */
export function filterOccurrences(
  list: StoredOccurrence[],
  filter: {
    status?: OccurrenceStatus | "all" | "open";
    type?: OccurrenceType | "all";
    carrier?: string;
  },
): StoredOccurrence[] {
  const status = filter.status ?? "open";
  return list.filter(
    (o) =>
      (status === "all" || (status === "open" ? o.status !== "RESOLVIDO" : o.status === status)) &&
      (!filter.type || filter.type === "all" || o.type === filter.type) &&
      (!filter.carrier || filter.carrier === "all" || o.carrier === filter.carrier),
  );
}

/**
 * Lista da tela: as ocorrências gravadas (com o status do usuário) e as calculadas agora que
 * ainda não foram gravadas (PENDENTE). Os dados da auditoria mais recente prevalecem.
 * `separatePickup`: CT-es com notas coletadas em dias diferentes; o alerta de agrupamento
 * gravado antes de a data de embarque chegar sai da lista enquanto estiver em aberto.
 */
export function occurrencesForDisplay(
  derived: DerivedOccurrence[],
  stored: StoredOccurrence[],
  separatePickup: ReadonlySet<string> = new Set(),
): StoredOccurrence[] {
  const byId = new Map(stored.map((o) => [o.id, o]));
  const seen = new Set<string>();
  const list: StoredOccurrence[] = [];
  for (const d of derived) {
    if (seen.has(d.id)) continue;
    seen.add(d.id);
    const old = byId.get(d.id);
    list.push({
      ...d,
      status: old?.status ?? "PENDENTE",
      ...(old?.updated_at ? { updated_at: old.updated_at } : {}),
    });
  }
  for (const o of stored) {
    if (seen.has(o.id)) continue;
    if (o.type === "grouping" && o.status !== "RESOLVIDO" && separatePickup.has(o.cte_key))
      continue;
    list.push(o);
  }
  return list.sort(
    (a, b) => (b.issued_on ?? "").localeCompare(a.issued_on ?? "") || a.id.localeCompare(b.id),
  );
}
