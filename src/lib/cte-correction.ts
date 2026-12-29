import type { CteRecord } from "@/components/audit/cte-detail-data";

/**
 * Correção dos dados de entrada da auditoria de um CT-e (peso, cubagem, mercadoria, destino e
 * taxas condicionais), quando o XML veio sem o dado ou com o dado errado. O XML importado não
 * muda: a correção fica gravada à parte (somente inserção, com justificativa) e é aplicada ao
 * registro antes do cálculo, que continua sendo feito pela tabela de frete.
 */

export type FeeOverride = "aplica" | "nao_aplica";

export type CorrectionFields = {
  real_weight_kg?: number;
  cubic_meters?: number;
  cubed_weight_kg?: number;
  merchandise_value?: number;
  recipient_cep?: string;
  destination_city?: string;
  destination_state?: string;
  tde?: FeeOverride;
  tda?: FeeOverride;
  trt?: FeeOverride;
};

export type CteCorrection = {
  id: string;
  cte_key: string;
  action: "corrigir" | "desfazer";
  fields: CorrectionFields;
  /** Valores do XML no momento da correção (para mostrar o antes). */
  original: CorrectionFields;
  reason: string;
  created_by_email?: string;
  created_at?: string;
};

export const CORRECTION_LABELS: Record<keyof CorrectionFields, string> = {
  real_weight_kg: "Peso real (kg)",
  cubic_meters: "Cubagem (m³)",
  cubed_weight_kg: "Peso cubado (kg)",
  merchandise_value: "Valor da mercadoria (R$)",
  recipient_cep: "CEP do destinatário",
  destination_city: "Cidade de destino",
  destination_state: "UF de destino",
  tde: "TDE",
  tda: "TDA",
  trt: "TRT",
};

/** Correção em vigor por CT-e: a última gravada, se não for um "desfazer". */
export function correctionsByKey(list: CteCorrection[]): Map<string, CteCorrection> {
  const last = new Map<string, CteCorrection>();
  for (const c of list) last.set(c.cte_key, c);
  const out = new Map<string, CteCorrection>();
  for (const [key, c] of last) if (c.action === "corrigir") out.set(key, c);
  return out;
}

/** Valores atuais do registro nos campos que podem ser corrigidos. */
export function currentFields(record: CteRecord): CorrectionFields {
  const s = record.source;
  const out: CorrectionFields = {};
  if (s?.realWeightKg != null) out.real_weight_kg = s.realWeightKg;
  if (s?.cubicMeters != null) out.cubic_meters = s.cubicMeters;
  if (s?.cubedWeightKg != null) out.cubed_weight_kg = s.cubedWeightKg;
  if (record.merchandise.status === "informed") out.merchandise_value = record.merchandise.value;
  if (s?.recipientCep) out.recipient_cep = s.recipientCep;
  if (s?.destinationCity) out.destination_city = s.destinationCity;
  if (s?.destinationState) out.destination_state = s.destinationState;
  return out;
}

const fmt = (key: keyof CorrectionFields, v: unknown) => {
  if (v === undefined || v === null || v === "") return "não informado";
  if (key === "tde" || key === "tda" || key === "trt")
    return v === "aplica" ? "cobrar" : "não cobrar";
  if (typeof v === "number")
    return key === "merchandise_value"
      ? v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })
      : v.toLocaleString("pt-BR", { maximumFractionDigits: 3 });
  return String(v);
};

/** Linhas "campo: corrigido (XML: original)" para a tela e a memória de cálculo. */
export function describeCorrection(c: CteCorrection): string[] {
  return (Object.keys(c.fields) as (keyof CorrectionFields)[]).map((k) => {
    const fee = k === "tde" || k === "tda" || k === "trt";
    return fee
      ? `${CORRECTION_LABELS[k]}: ${fmt(k, c.fields[k])} (definido na correção)`
      : `${CORRECTION_LABELS[k]}: ${fmt(k, c.fields[k])} (XML: ${fmt(k, c.original[k])})`;
  });
}

/**
 * Aplica a correção ao registro antes da auditoria. Sem correção, devolve o mesmo objeto.
 * Peso corrigido passa a ser o peso da auditoria (fonte "cte"); m³ e peso cubado substituem os
 * do XML; as taxas condicionais ficam forçadas (cobrar / não cobrar).
 */
export function applyCorrection(record: CteRecord, c: CteCorrection | undefined): CteRecord {
  if (!c || !record.source) return record;
  const f = c.fields;
  const source = { ...record.source };
  if (f.real_weight_kg !== undefined) {
    source.realWeightKg = f.real_weight_kg;
    source.realWeightSource = "cte";
  }
  if (f.cubic_meters !== undefined) source.cubicMeters = f.cubic_meters;
  if (f.cubed_weight_kg !== undefined) source.cubedWeightKg = f.cubed_weight_kg;
  if (f.recipient_cep !== undefined) source.recipientCep = f.recipient_cep;
  if (f.destination_city !== undefined) source.destinationCity = f.destination_city;
  if (f.destination_state !== undefined) source.destinationState = f.destination_state;
  const fees: NonNullable<typeof source.feeOverrides> = {};
  if (f.tde) fees.tde = f.tde;
  if (f.tda) fees.tda = f.tda;
  if (f.trt) fees.trt = f.trt;
  if (Object.keys(fees).length) source.feeOverrides = fees;
  return {
    ...record,
    source,
    ...(f.merchandise_value !== undefined
      ? { merchandise: { status: "informed" as const, value: f.merchandise_value } }
      : {}),
    correction: c,
  };
}

/** Confere os campos digitados: só números positivos, CEP de 8 dígitos e UF de 2 letras. */
export function correctionProblems(f: CorrectionFields): string[] {
  const out: string[] = [];
  const pos = (k: keyof CorrectionFields) => {
    const v = f[k];
    if (v !== undefined && !(typeof v === "number" && Number.isFinite(v) && v >= 0))
      out.push(`${CORRECTION_LABELS[k]} inválido.`);
  };
  pos("real_weight_kg");
  pos("cubic_meters");
  pos("cubed_weight_kg");
  pos("merchandise_value");
  if (f.real_weight_kg === 0) out.push("O peso real precisa ser maior que zero.");
  if (f.recipient_cep !== undefined && !/^\d{8}$/.test(f.recipient_cep))
    out.push("O CEP precisa ter 8 dígitos.");
  if (f.destination_state !== undefined && !/^[A-Z]{2}$/.test(f.destination_state))
    out.push("A UF precisa ter 2 letras.");
  if (!Object.keys(f).length) out.push("Corrija ao menos um dado.");
  return out;
}
