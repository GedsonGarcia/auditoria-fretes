import type { CteRecord } from "@/components/audit/cte-detail-data";

/**
 * Desconto ou correção obtidos da transportadora numa fatura auditada (pedido de desconto por
 * cobrança acima da tabela, duplicada ou que deveria ter sido agrupada). Gravado à parte
 * (somente inserção): o estorno é um novo registro que anula o anterior. O valor obtido entra
 * no Saving como realizado da auditoria, no mês em que foi obtido.
 */

export type DiscountKind =
  "desconto_fatura" | "nota_debito" | "cte_substituto" | "cte_anulacao" | "outro";

export const DISCOUNT_KIND_LABEL: Record<DiscountKind, string> = {
  desconto_fatura: "Desconto na fatura",
  nota_debito: "Nota de débito / crédito",
  cte_substituto: "CT-e substituto",
  cte_anulacao: "CT-e de anulação",
  outro: "Outro",
};

export type DiscountCte = { cte_key: string; amount: number };

export type InvoiceDiscount = {
  id: string;
  /** Nulo quando a fatura foi excluída depois; o registro (e o saving) continua. */
  invoice_id: string | null;
  invoice_number: string;
  carrier_id: string;
  branch_id: string | null;
  action: "registrar" | "estornar";
  /** No estorno, o registro anulado. */
  reverses_id: string | null;
  amount: number;
  obtained_on: string;
  kind: DiscountKind;
  document_ref: string;
  ctes: DiscountCte[];
  notes: string;
  created_by_email?: string;
  created_at?: string;
};

/** Registros em vigor: os "registrar" que não foram estornados. */
export function activeDiscounts(list: InvoiceDiscount[]): InvoiceDiscount[] {
  const reversed = new Set(
    list.filter((d) => d.action === "estornar" && d.reverses_id).map((d) => d.reverses_id),
  );
  return list.filter((d) => d.action === "registrar" && !reversed.has(d.id));
}

const round = (n: number) => Math.round(n * 100) / 100;

/**
 * Valor que se pode pedir de desconto em cada CT-e: o que foi cobrado acima da tabela e, no
 * possível agrupamento, a parte da diferença proporcional ao frete do CT-e. Cobrança duplicada
 * não entra sozinha (qual CT-e é o indevido depende da conferência): fica marcada para escolher.
 */
export function suggestedDiscount(record: CteRecord | null): {
  amount: number;
  reasons: string[];
  duplicate: boolean;
} {
  if (!record) return { amount: 0, reasons: [], duplicate: false };
  const reasons: string[] = [];
  let amount = 0;
  const charged = record.freight.status === "informed" ? record.freight.value : null;
  if (charged !== null && record.audited.status === "informed") {
    const over = round(charged - record.audited.value);
    if (over > 0.01) {
      amount += over;
      reasons.push("acima da tabela");
    }
  }
  const grouping = record.findings?.find((f) => f.type === "grouping" && f.grouped);
  if (grouping?.grouped && charged !== null && grouping.grouped.separate > 0) {
    const share = round((grouping.grouped.difference * charged) / grouping.grouped.separate);
    if (share > 0.01) {
      amount += share;
      reasons.push("agrupamento");
    }
  }
  const duplicate = Boolean(record.findings?.some((f) => f.type === "duplicate_nf"));
  if (duplicate) reasons.push("possível duplicidade");
  return { amount: round(amount), reasons, duplicate };
}

/** Total já obtido por fatura (registros em vigor). */
export function discountsByInvoice(list: InvoiceDiscount[]): Map<string, InvoiceDiscount[]> {
  const out = new Map<string, InvoiceDiscount[]>();
  for (const d of activeDiscounts(list)) {
    if (!d.invoice_id) continue;
    out.set(d.invoice_id, [...(out.get(d.invoice_id) ?? []), d]);
  }
  return out;
}

/** Chaves de CT-e cobertas por um desconto em vigor (o Saving não conta a ocorrência de novo). */
export function discountedCteKeys(list: InvoiceDiscount[]): Set<string> {
  return new Set(activeDiscounts(list).flatMap((d) => d.ctes.map((c) => c.cte_key)));
}

/** Confere o registro antes de gravar. */
export function discountProblems(v: {
  amount: number;
  obtained_on: string;
  ctes: DiscountCte[];
  notes: string;
  today: string;
}): string[] {
  const out: string[] = [];
  if (!v.ctes.length) out.push("Marque ao menos um CT-e.");
  if (!(v.amount > 0)) out.push("Informe o valor obtido.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v.obtained_on)) out.push("Informe a data em que foi obtido.");
  else if (v.obtained_on > v.today) out.push("A data não pode ser futura.");
  if (v.notes.trim().length < 10) out.push("Escreva a observação (mínimo 10 caracteres).");
  return out;
}
