import type { AppliedAdjustment } from "@/lib/cte-adjustment";
import type { CteCorrection, FeeOverride } from "@/lib/cte-correction";

export type FreightAmount =
  | { status: "informed"; value: number }
  | { status: "missing" | "not-applicable" | "unidentified" | "pending" };

export interface CteRecord {
  id: string;
  number: string;
  key: string;
  issuedAt: string;
  carrier: string;
  branch: string;
  recipient: string;
  merchandise: FreightAmount;
  weight: string;
  volumes: string;
  invoices: string;
  freight: FreightAmount;
  audited: FreightAmount;
  invoice: string;
  status: string;
  tableVersion?: string;
  calculationMemory?: string;
  dacteUrl?: string;
  components: { name: string; carrier: FreightAmount; audited: FreightAmount }[];
  /** Dados de identificação lidos do XML do CT-e importado, quando disponíveis. */
  source?: CteSourceDetails;
  /** Preenchido pela auditoria automática (tabela comercial vigente). */
  auditOutcome?: CteAuditOutcome;
  /** true quando a auditoria usou dados aproximados (ex.: peso das NF-es, sem cubagem). */
  auditPreliminary?: boolean;
  /** Peso considerado pela auditoria (maior entre real e cubado), em kg. */
  auditWeightKg?: number;
  /** Ajuste manual em vigor (Auditoria de Faturas); `stale` quando a tabela mudou depois dele. */
  manualAdjustment?: AppliedAdjustment;
  /**
   * Outros erros achados pela auditoria inteligente, além do valor do frete: mercadoria abaixo
   * do mínimo de embarque da tabela, cobrança duplicada de NF-e e CT-es que poderiam ter sido
   * agrupados.
   */
  findings?: CteFinding[];
  /**
   * CT-es do mesmo dia para o mesmo destino cujas notas foram coletadas em dias diferentes.
   * É só informação (explica por que não foram agrupados): não conta como alerta.
   */
  pickupNote?: string;
  /** Correção dos dados de entrada aplicada antes da auditoria (peso, cubagem, destino…). */
  correction?: CteCorrection;
}

export type CteFindingType = "min_goods" | "duplicate_nf" | "grouping";

export type CteFinding = {
  type: CteFindingType;
  /** Descrição curta para a tela e o Excel. */
  text: string;
  /** Números dos outros CT-es envolvidos (duplicidade e agrupamento). */
  related?: string[];
  /** Possível agrupamento: frete pela tabela num único CT-e, cobrado separado e diferença. */
  grouped?: { value: number; separate: number; difference: number };
};

export const CTE_FINDING_LABEL: Record<CteFindingType, string> = {
  min_goods: "Mercadoria abaixo do mínimo de embarque",
  duplicate_nf: "Possível cobrança duplicada",
  grouping: "Possível agrupamento",
};

export interface CteSourceDetails {
  carrierCnpj: string;
  sender: string;
  senderCnpj: string;
  recipientCnpj: string;
  payer: string;
  payerCnpj: string;
  origin: string;
  destination: string;
  cfop: string;
  invoiceKeys: string[];
  /** Data de embarque (AAAA-MM-DD) das NF-es, pela chave; preenchida pela rotina diária. */
  pickupDates?: Record<string, string>;
  senderEmail?: string;
  originCity?: string;
  originState?: string;
  destinationCity?: string;
  destinationState?: string;
  /** Data de emissão (YYYY-MM-DD, Brasília), para achar a tabela vigente. */
  issuedOn?: string;
  /**
   * Peso usado na auditoria: do CT-e (base de cálculo quando maior que o peso real, ou o
   * único informado) ou, sem peso no CT-e, soma do peso bruto das NF-es.
   */
  realWeightKg?: number | null;
  realWeightSource?: "cte" | "cte-base" | "nfe" | null;
  /** Pesos informados no CT-e (real e base de cálculo), para a memória de cálculo. */
  cteWeights?: { realKg: number | null; baseKg: number | null };
  cubicMeters?: number | null;
  /** Peso cubado informado pela transportadora no CT-e (kg). */
  cubedWeightKg?: number | null;
  /** Alíquota de ICMS informada no CT-e (%), usada nas tabelas com ICMS por dentro. */
  icmsRate?: number | null;
  /** CEP do destinatário (8 dígitos), quando o banco guarda; usado na TDA por CEP. */
  recipientCep?: string | null;
  /** TDE/TDA/TRT forçadas por uma correção de dados (cobrar ou não cobrar). */
  feeOverrides?: { tde?: FeeOverride; tda?: FeeOverride; trt?: FeeOverride };
  nfWeight?: {
    total: number;
    withWeight: number;
    grossKg: number | null;
    outsideBase?: number;
    outsideBaseAncora?: number;
  } | null;
}

/** Resultado da auditoria automática de um CT-e. */
export type CteAuditOutcome = "conforme" | "acima" | "abaixo" | "pendente";

export function formatFreight(amount: FreightAmount): string {
  if (amount.status === "informed") {
    return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(
      amount.value,
    );
  }
  return {
    missing: "Não informado",
    "not-applicable": "Não aplicável",
    unidentified: "Não identificado",
    pending: "Pendente de parametrização",
  }[amount.status];
}

export function getDacteUrl(url?: string): string | undefined {
  if (!url) return undefined;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" ? parsed.href : undefined;
  } catch {
    return undefined;
  }
}

/** CT-e com divergência em relação à tabela ou auditoria pendente (aparece em vermelho). */
export function cteHasAlert(record: Pick<CteRecord, "auditOutcome" | "findings">): boolean {
  return (
    Boolean(record.auditOutcome && record.auditOutcome !== "conforme") ||
    Boolean(record.findings?.length)
  );
}
