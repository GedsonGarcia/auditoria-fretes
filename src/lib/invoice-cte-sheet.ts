import { cteHasAlert, formatFreight, type CteRecord } from "@/components/audit/cte-detail-data";
import type { InvoiceCteSituation } from "./invoice-pending";
import { CTE_NOT_IMPORTED } from "./invoice-sheet";
import { ctePpvText, type CtePpv } from "./ppv";

/**
 * Planilha dos CT-es de uma fatura (botão Ver CT-es): uma linha por CT-e, com os dados do XML,
 * o frete cobrado, o frete auditado e a descrição do alerta. CT-es com alerta vêm primeiro.
 */

type ItemLike = {
  id: string;
  cte_key: string | null;
  cte_number: string;
  charged_total: number | null;
  cte_situation?: InvoiceCteSituation;
};

export type InvoiceCteRow = {
  id: string;
  number: string;
  issuedAt: string;
  recipient: string;
  state: string;
  city: string;
  merchandise: string;
  weight: string;
  freight: string;
  audited: string;
  /** PPV do CT-e (% de frete sobre a mercadoria e limite), quando disponível. */
  ppv: CtePpv | null;
  ppvText: string;
  /** Descrição do alerta; vazio quando o CT-e confere com a tabela. */
  alert: string;
  record: CteRecord | null;
};

export const INVOICE_CTE_COLUMNS = [
  "Nº CT-e",
  "Data de emissão",
  "Destinatário",
  "UF de destino",
  "Cidade de destino",
  "Valor da mercadoria",
  "Peso taxado",
  "Valor do frete",
  "Frete auditado",
  "% frete / PPV",
  "Alerta",
] as const;

const kg = (n: number) =>
  `${n.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} kg`;
const brl = (n: number | null) =>
  n === null ? "—" : n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/** Peso taxado: o da base de cálculo do CT-e; sem ele, o considerado pela auditoria. */
export function taxedWeight(record: CteRecord): string {
  const base = record.source?.cteWeights?.baseKg;
  if (base) return kg(base);
  if (record.auditWeightKg) return kg(record.auditWeightKg);
  const real = record.source?.realWeightKg;
  if (real) return kg(real);
  return record.weight ? `${record.weight} kg` : "Não informado";
}

/** Texto do alerta do CT-e auditado (divergência ou auditoria pendente). */
export function cteAlertText(record: CteRecord): string {
  if (!cteHasAlert(record)) return "";
  return record.status || "Auditoria pendente.";
}

export function buildInvoiceCteRows(
  items: ItemLike[],
  auditedByKey: Map<string, CteRecord> | null,
  ppvByKey: Map<string, CtePpv> | null = null,
): InvoiceCteRow[] {
  const rows = items.map((item): InvoiceCteRow => {
    const situation = item.cte_situation ?? (item.cte_key ? "importado" : "nao_importado");
    const record = item.cte_key ? (auditedByKey?.get(item.cte_key) ?? null) : null;
    const ppv = (item.cte_key && ppvByKey?.get(item.cte_key)) || null;
    if (record)
      return {
        id: item.id,
        number: record.number,
        issuedAt: record.issuedAt,
        recipient: record.recipient,
        state: record.source?.destinationState ?? "",
        city: record.source?.destinationCity ?? "",
        merchandise: formatFreight(record.merchandise),
        weight: taxedWeight(record),
        freight: formatFreight(record.freight),
        audited: formatFreight(record.audited),
        ppv,
        ppvText: ppv ? ctePpvText(ppv) : "",
        alert: cteAlertText(record),
        record,
      };
    const alert =
      situation === "nao_importado"
        ? `${CTE_NOT_IMPORTED}: importe o XML na Auditoria de CT-es.`
        : situation === "ambiguo"
          ? "Mais de um CT-e importado com este número na transportadora: informe a chave de 44 dígitos."
          : auditedByKey
            ? "CT-e não encontrado na base (guardada por 6 meses)."
            : "";
    return {
      id: item.id,
      number: item.cte_number,
      issuedAt: "",
      recipient: "",
      state: "",
      city: "",
      merchandise: "",
      weight: "",
      freight: brl(item.charged_total),
      audited: auditedByKey ? "—" : "Auditando…",
      ppv: null,
      ppvText: "",
      alert,
      record: null,
    };
  });
  const num = (n: string) => Number(n.replace(/\D/g, "")) || 0;
  return rows.sort(
    (a, b) => Number(Boolean(b.alert)) - Number(Boolean(a.alert)) || num(a.number) - num(b.number),
  );
}

/** Linhas para o Excel (cabeçalho + CT-es) e quais linhas vão em vermelho. */
export function invoiceCteSheet(rows: InvoiceCteRow[]): { table: string[][]; red: Set<number> } {
  const table = [
    [...INVOICE_CTE_COLUMNS],
    ...rows.map((r) => [
      r.number,
      r.issuedAt,
      r.recipient,
      r.state,
      r.city,
      r.merchandise,
      r.weight,
      r.freight,
      r.audited,
      r.ppvText,
      r.alert,
    ]),
  ];
  const red = new Set(rows.flatMap((r, i) => (r.alert ? [i + 1] : [])));
  return { table, red };
}
