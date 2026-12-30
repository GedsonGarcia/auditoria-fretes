import { cteHasAlert, formatFreight, type CteRecord } from "@/components/audit/cte-detail-data";
import { nfNumberFromKey } from "./cte-cross-checks";
import type { InvoiceCteSituation } from "./invoice-pending";
import { CTE_NOT_IMPORTED } from "./invoice-sheet";
import { ctePpvText, type CtePpv } from "./ppv";

/**
 * Planilha dos CT-es de uma fatura (botão Ver CT-es): uma linha por CT-e, com os dados do XML,
 * o frete cobrado, o frete auditado e a descrição do alerta, ordenada por destinatário (A–Z).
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
  /** Números das NF-es do CT-e (pelas chaves do XML), ex.: "123, 456". */
  invoices: string;
  state: string;
  city: string;
  merchandise: string;
  weight: string;
  freight: string;
  audited: string;
  /** Frete cobrado e auditado em número, para os totais (null quando não há valor). */
  freightValue: number | null;
  auditedValue: number | null;
  merchandiseValue: number | null;
  /** % de frete do CT-e: frete cobrado ÷ valor da mercadoria (fração; 0,025 = 2,5%). */
  freightPct: number | null;
  /** PPV do CT-e (% de frete sobre a mercadoria e limite), quando disponível. */
  ppv: CtePpv | null;
  ppvText: string;
  /** Descrição do alerta; vazio quando o CT-e confere com a tabela. */
  alert: string;
  /** Informação que não é alerta (notas coletadas em dias diferentes). */
  info: string;
  record: CteRecord | null;
};

export const INVOICE_CTE_COLUMNS = [
  "Nº CT-e",
  "Data de emissão",
  "Destinatário",
  "Notas fiscais",
  "UF de destino",
  "Cidade de destino",
  "Valor da mercadoria",
  "Peso taxado",
  "Valor do frete",
  "Frete auditado",
  "% frete",
  "% frete / PPV",
  "Alerta",
] as const;

/** Frete ÷ mercadoria, como fração; null sem os dois valores. */
const pctOf = (freight: number | null, merchandise: number | null) =>
  freight !== null && merchandise ? freight / merchandise : null;

/** Percentual no formato da tela, ex.: "2,35%". */
export const pctText = (fraction: number | null) =>
  fraction === null
    ? "—"
    : `${(fraction * 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;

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

/** Números das NF-es do CT-e, sem repetição, na ordem do XML. */
export function cteInvoiceNumbers(record: CteRecord): string {
  const keys = record.source?.invoiceKeys ?? [];
  return [...new Set(keys.map(nfNumberFromKey).filter(Boolean))].join(", ");
}

/** Texto do alerta do CT-e auditado (divergência ou auditoria pendente). */
export function cteAlertText(record: CteRecord): string {
  if (!cteHasAlert(record)) return "";
  const freight =
    record.auditOutcome && record.auditOutcome !== "conforme"
      ? record.status || "Auditoria pendente."
      : "";
  return [freight, ...(record.findings ?? []).map((f) => f.text)].filter(Boolean).join(" · ");
}

/** Texto da coluna Alerta: o alerta e, depois dele, a informação de coleta. */
export const alertCell = (row: Pick<InvoiceCteRow, "alert" | "info">) =>
  [row.alert, row.info].filter(Boolean).join(" · ");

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
        invoices: cteInvoiceNumbers(record),
        state: record.source?.destinationState ?? "",
        city: record.source?.destinationCity ?? "",
        merchandise: formatFreight(record.merchandise),
        weight: taxedWeight(record),
        freight: formatFreight(record.freight),
        audited: formatFreight(record.audited),
        freightValue: record.freight.status === "informed" ? record.freight.value : null,
        auditedValue: record.audited.status === "informed" ? record.audited.value : null,
        merchandiseValue:
          record.merchandise.status === "informed" ? record.merchandise.value : null,
        freightPct: pctOf(
          record.freight.status === "informed" ? record.freight.value : null,
          record.merchandise.status === "informed" ? record.merchandise.value : null,
        ),
        ppv,
        ppvText: ppv ? ctePpvText(ppv) : "",
        alert: cteAlertText(record),
        info: record.pickupNote ?? "",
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
      invoices: "",
      state: "",
      city: "",
      merchandise: "",
      weight: "",
      freight: brl(item.charged_total),
      audited: auditedByKey ? "—" : "Auditando…",
      freightValue: item.charged_total,
      auditedValue: null,
      merchandiseValue: null,
      freightPct: null,
      ppv: null,
      ppvText: "",
      alert,
      info: "",
      record: null,
    };
  });
  const num = (n: string) => Number(n.replace(/\D/g, "")) || 0;
  // Ordem por destinatário (A–Z), para os CT-es do mesmo cliente ficarem juntos e o possível
  // agrupamento aparecer lado a lado; depois emissão e número. Sem XML (sem destinatário) no fim.
  const day = (r: InvoiceCteRow) => r.record?.source?.issuedOn ?? "";
  return rows.sort(
    (a, b) =>
      Number(!a.recipient) - Number(!b.recipient) ||
      a.recipient.localeCompare(b.recipient, "pt-BR", { sensitivity: "base" }) ||
      day(a).localeCompare(day(b)) ||
      num(a.number) - num(b.number),
  );
}

export type InvoiceCteTotals = {
  /** Total da fatura: soma do frete cobrado de todos os CT-es. */
  charged: number;
  /** Total auditado: soma do frete pela tabela dos CT-es auditados. */
  audited: number;
  /** Frete cobrado só dos CT-es auditados (base de comparação com o total auditado). */
  chargedAudited: number;
  /** Cobrado − auditado, nos CT-es auditados (positivo = cobrado acima da tabela). */
  difference: number;
  auditedCount: number;
  total: number;
  /** Valor da mercadoria e frete cobrado dos CT-es que têm os dois (base do % geral). */
  merchandise: number;
  /** % de frete geral da fatura: Σ frete ÷ Σ mercadoria (fração), nos CT-es com mercadoria. */
  freightPct: number | null;
  pctCount: number;
};

const cents = (n: number) => Math.round(n * 100) / 100;

/** Totais da fatura (cobrado) e da auditoria (tabela), em centavos exatos. */
export function invoiceCteTotals(rows: InvoiceCteRow[]): InvoiceCteTotals {
  let charged = 0;
  let audited = 0;
  let chargedAudited = 0;
  let auditedCount = 0;
  let merchandise = 0;
  let pctFreight = 0;
  let pctCount = 0;
  for (const r of rows) {
    if (r.merchandiseValue && r.freightValue !== null) {
      merchandise += r.merchandiseValue;
      pctFreight += r.freightValue;
      pctCount += 1;
    }
    charged += r.freightValue ?? 0;
    if (r.auditedValue !== null) {
      audited += r.auditedValue;
      chargedAudited += r.freightValue ?? 0;
      auditedCount += 1;
    }
  }
  return {
    charged: cents(charged),
    audited: cents(audited),
    chargedAudited: cents(chargedAudited),
    difference: cents(chargedAudited - audited),
    auditedCount,
    total: rows.length,
    merchandise: cents(merchandise),
    freightPct: merchandise ? pctFreight / merchandise : null,
    pctCount,
  };
}

/** Linhas para o Excel (cabeçalho + CT-es + total) e quais linhas vão em vermelho. */
export function invoiceCteSheet(rows: InvoiceCteRow[]): { table: string[][]; red: Set<number> } {
  const t = invoiceCteTotals(rows);
  const table = [
    [...INVOICE_CTE_COLUMNS],
    ...rows.map((r) => [
      r.number,
      r.issuedAt,
      r.recipient,
      r.invoices,
      r.state,
      r.city,
      r.merchandise,
      r.weight,
      r.freight,
      r.audited,
      pctText(r.freightPct),
      r.ppvText,
      alertCell(r),
    ]),
    [
      "Total",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      brl(t.charged),
      brl(t.audited),
      pctText(t.freightPct),
      "",
      t.auditedCount < t.total
        ? `${t.auditedCount} de ${t.total} CT-es auditados; diferença nos auditados ${brl(t.difference)}`
        : `Diferença (cobrado − auditado) ${brl(t.difference)}`,
    ],
  ];
  const red = new Set(rows.flatMap((r, i) => (r.alert ? [i + 1] : [])));
  return { table, red };
}
