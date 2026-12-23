import type { CteRecord } from "@/components/audit/cte-detail-data";
import { AUDIT_TOLERANCE } from "./cte-audit";
import { summarizeInvoiceCtes, type InvoiceCteSituation } from "./invoice-pending";

/**
 * Auditoria da fatura: soma o valor auditado (pela tabela de frete vigente) de cada CT-e
 * localizado e compara com o valor da fatura. Nada é estimado: CT-e sem auditoria ou não
 * importado deixa o total auditado incompleto e a divergência não é calculada.
 */

type ItemLike = {
  cte_key: string | null;
  cte_number: string;
  charged_total: number | null;
  cte_situation?: InvoiceCteSituation;
};

export type InvoiceAudit = {
  total: number;
  imported: number;
  missing: string[];
  ambiguous: string[];
  /** Nenhum CT-e importado. */
  waiting: boolean;
  /** Valor da fatura: total da planilha ou, sem ele, a soma dos CT-es. */
  invoiceValue: number | null;
  /** true quando o valor da fatura é a soma de só parte dos CT-es. */
  invoiceValuePartial: boolean;
  /** Soma dos valores auditados dos CT-es localizados. */
  auditedValue: number | null;
  /** CT-es localizados ainda sem valor auditado (sem tabela, dados faltando ou carregando). */
  notAudited: number;
  /** Todos os CT-es da fatura foram localizados e auditados. */
  auditComplete: boolean;
  /** Valor da fatura − valor auditado (só com a auditoria completa). */
  divergence: number | null;
  /** CT-es com valor acima/abaixo da tabela ou auditoria pendente. */
  cteAlerts: number;
  /** Alertas da fatura: CT-es com alerta + diferença no total da fatura. */
  alerts: number;
  /** Todos os CT-es localizados, sem alertas e sem divergência. */
  correct: boolean;
  /** Ainda carregando os CT-es para auditar. */
  loading: boolean;
};

const round = (n: number) => Math.round(n * 100) / 100;
const amount = (a: CteRecord["audited"] | undefined) => (a?.status === "informed" ? a.value : null);

export function auditInvoice(
  invoice: { declared_total: number | null },
  items: ItemLike[],
  auditedByKey: Map<string, CteRecord> | null,
): InvoiceAudit {
  const summary = summarizeInvoiceCtes(items);
  const linked = items.filter((i) => i.cte_key && (i.cte_situation ?? "importado") === "importado");
  const loading = auditedByKey === null && linked.length > 0;

  const charged = items.map((i) => i.charged_total);
  const knownCharged = charged.filter((n): n is number => n !== null);
  const invoiceValue =
    invoice.declared_total !== null
      ? Number(invoice.declared_total)
      : knownCharged.length
        ? round(knownCharged.reduce((t, n) => t + Number(n), 0))
        : null;
  const invoiceValuePartial =
    invoice.declared_total === null && knownCharged.length < charged.length;

  let audited = 0;
  let auditedCount = 0;
  let cteAlerts = 0;
  for (const item of linked) {
    const record = auditedByKey?.get(item.cte_key!);
    const value = amount(record?.audited);
    if (value !== null) {
      audited += value;
      auditedCount++;
    }
    if ((record?.auditOutcome && record.auditOutcome !== "conforme") || record?.findings?.length)
      cteAlerts++;
    else if (auditedByKey && !record) cteAlerts++; // CT-e ligado mas fora da base: pendente
  }
  const notAudited = linked.length - auditedCount;
  const auditComplete =
    !loading && summary.total > 0 && linked.length === summary.total && notAudited === 0;
  const auditedValue = auditedCount ? round(audited) : null;
  const divergence =
    auditComplete && invoiceValue !== null && auditedValue !== null
      ? round(invoiceValue - auditedValue)
      : null;
  const totalDiffers = divergence !== null && Math.abs(divergence) > AUDIT_TOLERANCE;
  // A diferença no total só vira alerta próprio quando nenhum CT-e explica a divergência.
  const alerts = cteAlerts + (totalDiffers && cteAlerts === 0 ? 1 : 0);
  return {
    total: summary.total,
    imported: summary.imported,
    missing: summary.missing,
    ambiguous: summary.ambiguous,
    waiting: summary.waiting,
    invoiceValue,
    invoiceValuePartial,
    auditedValue,
    notAudited,
    auditComplete,
    divergence,
    cteAlerts,
    alerts,
    correct: auditComplete && alerts === 0 && !totalDiffers,
    loading,
  };
}
