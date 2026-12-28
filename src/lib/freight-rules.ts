/**
 * Regras de cálculo do frete rodoviário (padrão de mercado para carga fracionada),
 * com valores padrão por taxa e possibilidade de personalização por tabela.
 *
 * Ordem do cálculo:
 * 1. Peso considerado (real ou taxado = maior entre real e cubado)
 * 2. Frete base = composição de Frete Peso e Frete Valor
 * 3. Frete mínimo (piso sobre o frete base ou sobre o total)
 * 4. Taxas (GRIS, Ad Valorem, Pedágio, Despacho, TDE, TDA…)
 * 5. Adicional de frete (TAC): % sobre o frete sem imposto (itens 2 a 4) ou R$ fixo
 * 6. ICMS (já incluso na tabela ou somado "por dentro"), sobre o frete já com a TAC
 */

import {
  evaluateFormula,
  formulaError,
  formulaFields,
  formulaVariables,
  type FormulaVariable,
} from "./formula";

export type CalcType =
  "faixa_peso" | "por_kg" | "por_kg_excedente" | "por_100kg" | "percentual" | "fixo" | "formula";
export type PercentBase = "nf" | "frete_peso" | "frete_base" | "frete_sem_imposto";
export type Applies = "sempre" | "condicional";
export type RuleMode = "padrao" | "personalizado";

export type FeeRule = {
  key: string;
  label: string;
  mode: RuleMode;
  type: CalcType;
  base: PercentBase;
  rate: string;
  altType: CalcType | "";
  altBase: PercentBase;
  altRate: string;
  minimum: string;
  maximum: string;
  applies: Applies;
  note: string;
  /** Taxa opcional: sem valor preenchido, simplesmente não é cobrada (não fica "faltando"). */
  optional?: boolean;
  /**
   * Quando a taxa deixa de ser cobrada: "" (nunca), "minimo" (frete mínimo aplicado)
   * ou "fee:<chave>" (outra taxa foi cobrada no mesmo CT-e).
   */
  skipWhen?: SkipWhen;
  /**
   * Peso mínimo (kg) para cobrar: a taxa (ou o Frete Peso) só entra quando o peso considerado
   * passa deste valor. Em branco, cobra em qualquer peso.
   */
  minWeight?: string;
  /** Fórmula no formato do Excel (tipo "formula"), ex.: =SE(PESO>100;(PESO-100)*[FRETE PESO (GATILHO)];0). */
  expression?: string;
};

/** Variáveis que a fórmula pode usar em cada regra (o que já foi calculado até ali). */
export function formulaAllowed(key: string): FormulaVariable[] {
  const base: FormulaVariable[] = ["PESO", "PESO_REAL", "PESO_CUBADO", "M3", "NF"];
  if (key === "frete_peso") return base;
  if (key === "frete_valor") return [...base, "FRETE_PESO"];
  return [...base, "FRETE_PESO", "FRETE_VALOR", "FRETE_BASE", "FRETE_SEM_IMPOSTO"];
}

/**
 * Avisos sobre fórmulas que estão corretas, mas provavelmente não calculam o que se quer:
 * campo de % somado como se fosse R$, ou o Frete Valor repetido dentro do Frete Peso.
 */
export function ruleFormulaWarnings(r: FeeRule): string[] {
  if (r.type !== "formula" || ruleFormulaError(r)) return [];
  const expr = r.expression ?? "";
  const fields = [...formulaFields(expr)];
  const up = (f: string) => f.toUpperCase();
  const out: string[] = [];
  if (r.key === "frete_peso" && fields.some((f) => up(f).startsWith("FRETE VALOR")))
    out.push(
      "O Frete Valor já é calculado na regra dele e somado ao frete; usá-lo aqui no Frete Peso cobra duas vezes. Deixe no Frete Peso só a parte do peso.",
    );
  const pct = fields.filter((f) => f.includes("%"));
  if (pct.length && !/\/\s*100\b/.test(expr))
    out.push(
      `[${pct[0]}] traz o percentual (ex.: 1,8), não o valor em R$. Para o valor, use NF*[${pct[0]}]/100.`,
    );
  return out;
}

/** Erro da fórmula da regra para a tela ("" quando a regra não é fórmula ou está correta). */
export function ruleFormulaError(r: FeeRule): string {
  if (r.type !== "formula") return "";
  return formulaError(r.expression ?? "", COMMERCIAL_FIELDS, formulaAllowed(r.key));
}

/** Peso a partir do qual a regra é cobrada (kg), ou null quando não há limite. */
export function minWeightOf(r: Pick<FeeRule, "minWeight">): number | null {
  const n = Number((r.minWeight ?? "").replace(",", "."));
  return r.minWeight && Number.isFinite(n) && n > 0 ? n : null;
}

const KG = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 });
/** Texto do limite de peso, ex.: "só quando o peso passa de 100 kg". */
export const describeMinWeight = (r: Pick<FeeRule, "minWeight">) => {
  const w = minWeightOf(r);
  return w === null ? "" : `só quando o peso passa de ${KG.format(w)} kg`;
};

export type SkipWhen = "" | "minimo" | `fee:${string}`;

/** Lê o valor gravado de "não cobrar quando"; qualquer coisa fora do formato vira "". */
export function parseSkipWhen(raw: string): SkipWhen {
  if (raw === "minimo") return "minimo";
  if (/^fee:[a-z0-9_]+$/.test(raw)) return raw as SkipWhen;
  return "";
}

/** Texto da condição de exclusão, ex.: "não cobrada quando o frete mínimo é aplicado". */
export function describeSkipWhen(skip: SkipWhen | undefined, rules: FeeRule[]): string {
  if (!skip) return "";
  if (skip === "minimo") return "não cobrada quando o frete mínimo é aplicado";
  const key = skip.slice(4);
  const other = rules.find((r) => r.key === key);
  return `não cobrada quando ${other ? other.label : key} é cobrada`;
}

export type FreightConfig = {
  peso: "taxado" | "real";
  composicao: "soma" | "maior" | "so_peso" | "so_valor";
  minimoSobre: "frete_base" | "total";
  icms: "incluso" | "por_dentro";
};

export type CommercialValue = { value: string; na: boolean };
export type CommercialValues = Record<string, CommercialValue>;
export type WeightBand = { weight: string; value: string };

/** Campos da tabela comercial (aba 1), na ordem da tabela da transportadora. */
export const COMMERCIAL_FIELDS = [
  "FRETE VALOR (% SOBRE $ NF)",
  "FRETE PESO (GATILHO)",
  "FRETE MÍNIMO",
  "GRIS (% SOBRE $ NF)",
  "GRIS MÍNIMO",
  "AD VALOREM (% SOBRE $ NF)",
  "ADV MÍNIMO",
  "PEDÁGIO",
  "DESPACHO (OU COLETA)",
  "FATOR DE CUBAGEM",
  "TDE",
  "TDE (%)",
  "TDE MÍNIMO",
  "TDA",
  "TDA (%)",
  "TDA MÍNIMO",
  "SEC/CAT",
  "TAS",
  "TRT",
  "TRT MÍNIMO",
  "EMEX (R$/100KG)",
  "EMEX (%)",
  "EMEX MÍNIMO",
  "TRF (%)",
  "TRF (R$)",
  "ADICIONAL DE FRETE - TAC (%)",
  "ADICIONAL DE FRETE - TAC (R$)",
];

/** Adicional de frete (TAC): taxa emergencial ou temporária, em % ou em R$ por CT-e. */
export const TAC_KEY = "tac";
export const TAC_PERCENT_FIELD = "ADICIONAL DE FRETE - TAC (%)";
export const TAC_FIXED_FIELD = "ADICIONAL DE FRETE - TAC (R$)";
/** TDE e TDA: valor fixo por CT-e, percentual sobre o frete base, ou os dois (vale o maior), com mínimo. */
export const TDE_PERCENT_FIELD = "TDE (%)";
export const TDA_PERCENT_FIELD = "TDA (%)";

/** Unidade esperada de cada campo, mostrada na aba 1. */
export function fieldUnit(field: string) {
  if (field === "FRETE PESO (GATILHO)") return "R$/kg — excedente acima da última faixa de peso";
  if (field === "FATOR DE CUBAGEM") return "kg por m³ (ex.: 300)";
  if (field === TAC_PERCENT_FIELD)
    return "% sobre o frete sem imposto (frete + taxas) (ex.: 2 para 2%)";
  if (field === TAC_FIXED_FIELD) return "R$ por CT-e";
  if (field === TDE_PERCENT_FIELD || field === TDA_PERCENT_FIELD)
    return "% sobre o frete base (peso + valor) (ex.: 20 para 20%)";
  if (field.includes("R$/100KG") || field === "PEDÁGIO") return "R$ por fração de 100 kg";
  if (field.includes("%") || ["TRT"].includes(field)) return "% (ex.: 0,30 para 0,30%)";
  return "R$ por CT-e";
}

export const CUBAGE_FIELD = "FATOR DE CUBAGEM";
export const MIN_FREIGHT_FIELD = "FRETE MÍNIMO";

export const DEFAULT_CONFIG: FreightConfig = {
  peso: "taxado",
  composicao: "soma",
  minimoSobre: "frete_base",
  icms: "incluso",
};

export const calcTypeLabels: Record<CalcType, string> = {
  faixa_peso: "Faixa de peso + excedente por kg",
  por_kg: "R$ por kg",
  por_kg_excedente: "R$ por kg excedente (acima do peso mínimo)",
  por_100kg: "R$ por fração de 100 kg",
  percentual: "Percentual (%)",
  fixo: "Valor fixo por CT-e",
  formula: "Fórmula (como no Excel)",
};
export const baseLabels: Record<PercentBase, string> = {
  nf: "valor da NF",
  frete_peso: "Frete Peso",
  frete_base: "frete base (peso + valor)",
  frete_sem_imposto: "frete sem imposto (frete + taxas)",
};
export const appliesLabels: Record<Applies, string> = {
  sempre: "Sempre",
  condicional: "Condicional (destino exige)",
};

function rule(
  key: string,
  label: string,
  type: CalcType,
  rate: string,
  extra: Partial<FeeRule> = {},
): FeeRule {
  return {
    key,
    label,
    mode: "padrao",
    type,
    base: "nf",
    rate,
    altType: "",
    altBase: "nf",
    altRate: "",
    minimum: "",
    maximum: "",
    applies: "sempre",
    note: "",
    ...extra,
  };
}

/** Regras padrão por taxa — o ponto de partida de toda tabela nova. */
export const DEFAULT_RULES: FeeRule[] = [
  rule("frete_peso", "Frete Peso", "faixa_peso", "FRETE PESO (GATILHO)", {
    note: "Valor da faixa em que o peso se encaixa; acima da última faixa, soma o excedente em R$/kg. Sem faixas, usa R$/kg × peso.",
  }),
  rule("frete_valor", "Frete Valor", "percentual", "FRETE VALOR (% SOBRE $ NF)"),
  rule("gris", "GRIS", "percentual", "GRIS (% SOBRE $ NF)", { minimum: "GRIS MÍNIMO" }),
  rule("ad_valorem", "Ad Valorem", "percentual", "AD VALOREM (% SOBRE $ NF)", {
    minimum: "ADV MÍNIMO",
  }),
  rule("pedagio", "Pedágio", "por_100kg", "PEDÁGIO", {
    note: "Cada fração de 100 kg conta inteira (ex.: 130 kg = 2 frações).",
  }),
  rule("despacho", "Despacho / Coleta", "fixo", "DESPACHO (OU COLETA)"),
  rule("sec_cat", "SEC/CAT", "fixo", "SEC/CAT"),
  rule("tas", "TAS", "fixo", "TAS"),
  rule("tde", "TDE — dificuldade de entrega", "fixo", "TDE", {
    altType: "percentual",
    altBase: "frete_base",
    altRate: TDE_PERCENT_FIELD,
    minimum: "TDE MÍNIMO",
    applies: "condicional",
    note: "Valor fixo por CT-e e/ou percentual sobre o frete base; com os dois, vale o maior. O mínimo vale quando há valor ou percentual.",
  }),
  rule("tda", "TDA — difícil acesso", "fixo", "TDA", {
    altType: "percentual",
    altBase: "frete_base",
    altRate: TDA_PERCENT_FIELD,
    minimum: "TDA MÍNIMO",
    applies: "condicional",
    note: "Valor fixo por CT-e e/ou percentual sobre o frete base; com os dois, vale o maior. O mínimo vale quando há valor ou percentual.",
  }),
  rule("trt", "TRT — restrição de trânsito", "percentual", "TRT", {
    base: "frete_peso",
    minimum: "TRT MÍNIMO",
    applies: "condicional",
  }),
  rule("emex", "EMEX — emergência excepcional", "por_100kg", "EMEX (R$/100KG)", {
    altType: "percentual",
    altBase: "frete_peso",
    altRate: "EMEX (%)",
    minimum: "EMEX MÍNIMO",
    applies: "condicional",
  }),
  rule("trf", "TRF", "percentual", "TRF (%)", {
    base: "frete_base",
    altType: "fixo",
    altRate: "TRF (R$)",
    applies: "condicional",
  }),
  rule(TAC_KEY, "TAC — adicional de frete", "percentual", TAC_PERCENT_FIELD, {
    base: "frete_sem_imposto",
    altType: "fixo",
    altRate: TAC_FIXED_FIELD,
    optional: true,
    note: "Taxa emergencial ou temporária, calculada por último: em %, sobre o frete sem imposto (frete + taxas); em R$, valor fixo por CT-e. O ICMS incide sobre o frete já com a TAC. Vazia, não é cobrada.",
  }),
];

export const defaultRule = (key: string) => DEFAULT_RULES.find((r) => r.key === key);

// Formatadores reutilizados: toLocaleString cria um formatador novo a cada chamada.
const BRL = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
  minimumFractionDigits: 2,
});
const PCT = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 4 });
const brl = (n: number) => BRL.format(n);
const pct = (n: number) => `${PCT.format(n)}%`;
const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** Campo da tabela comercial sem valor: em branco (ou marcado antes como não aplicável). */
export const isUnset = (values: CommercialValues, field: string) => {
  const item = values[field];
  return !item || item.na || item.value.trim() === "";
};
/** Termo da regra sem valor: faixa de peso vale pelas faixas, mesmo sem o excedente. */
const termUnset = (type: CalcType | "", field: string, values: CommercialValues) =>
  type !== "faixa_peso" && isUnset(values, field);

export function readValue(values: CommercialValues, field: string): number | null {
  const item = values[field];
  if (!field || !item || item.na || item.value.trim() === "") return null;
  const number = Number(item.value.replace(",", "."));
  return Number.isFinite(number) ? number : null;
}

function termText(
  type: CalcType,
  base: PercentBase,
  field: string,
  values: CommercialValues,
  minWeight: number | null = null,
) {
  const v = readValue(values, field);
  const shown = (fmt: (n: number) => string) => (v === null ? `[${field || "sem campo"}]` : fmt(v));
  switch (type) {
    case "percentual":
      return `${shown(pct)} × ${baseLabels[base]}`;
    case "fixo":
      return `${shown(brl)} por CT-e`;
    case "formula":
      return "fórmula personalizada";
    case "por_kg":
      return `${shown(brl)}/kg × peso`;
    case "por_kg_excedente":
      return minWeight === null
        ? `${shown(brl)}/kg × peso (informe o peso mínimo para cobrar só o excedente)`
        : `${shown(brl)}/kg × (peso − ${KG.format(minWeight)} kg)`;
    case "por_100kg":
      return `${shown(brl)} × frações de 100 kg`;
    case "faixa_peso":
      return `valor da faixa de peso (excedente: ${shown(brl)}/kg)`;
  }
}

/** Texto claro da regra, com os valores da tabela comercial. */
export function describeRule(r: FeeRule, values: CommercialValues): string {
  if (r.type === "formula") {
    const expr = (r.expression ?? "").trim();
    let text = expr
      ? `Fórmula: ${expr.startsWith("=") ? expr : `=${expr}`}`
      : "Fórmula: [escreva a fórmula]";
    if (r.minimum) {
      const min = readValue(values, r.minimum);
      text += `; mínimo ${min === null ? `[${r.minimum}]` : brl(min)}`;
    }
    const max = Number(r.maximum);
    if (r.maximum && Number.isFinite(max) && max > 0) text += `, limitado a ${brl(max)}`;
    const weight = describeMinWeight(r);
    if (weight) text += `; ${weight}`;
    return text;
  }
  const main = termText(r.type, r.base, r.rate, values, minWeightOf(r));
  const alt = r.altType ? termText(r.altType, r.altBase, r.altRate, values, minWeightOf(r)) : "";
  // Um dos dois termos em branco (não aplicável) vale zero: descreve só o outro.
  const terms = !alt
    ? [main]
    : termUnset(r.altType, r.altRate, values)
      ? [main]
      : termUnset(r.type, r.rate, values)
        ? [alt]
        : [main, alt];
  const min = r.minimum ? readValue(values, r.minimum) : null;
  if (r.minimum) terms.push(min === null ? `[${r.minimum}]` : brl(min));
  let text = terms.length > 1 ? `Maior entre ${terms.join(" e ")}` : terms[0]!;
  text = text.charAt(0).toUpperCase() + text.slice(1);
  const max = Number(r.maximum);
  if (r.maximum && Number.isFinite(max) && max > 0) text += `, limitado a ${brl(max)}`;
  const weight = describeMinWeight(r);
  if (weight) text += `; ${weight}`;
  return text;
}

/**
 * Campos da regra preenchidos com valor inválido. Campo em branco não é falta: a taxa
 * simplesmente não se aplica (não é preciso marcar "não aplicável").
 */
export function missingFields(r: FeeRule, values: CommercialValues): string[] {
  if (r.optional) return [];
  if (r.type === "formula") return [];
  return [r.rate, r.altType ? r.altRate : "", r.minimum]
    .filter(Boolean)
    .filter((f) => !isUnset(values, f) && readValue(values, f) === null);
}

/** Regra sem nenhum valor na tabela comercial: não se aplica. */
export function isNotApplicable(r: FeeRule, values: CommercialValues) {
  if (r.type === "formula") return !(r.expression ?? "").trim() || Boolean(ruleFormulaError(r));
  return (
    termUnset(r.type, r.rate, values) && (!r.altType || termUnset(r.altType, r.altRate, values))
  );
}

export type SimulationInput = {
  nf: number;
  pesoReal: number;
  m3: number;
  condicionais: boolean;
  aliquotaIcms: number;
  /**
   * Decisão por taxa condicional (TDE/TDA): valor vindo de uma lista específica da tabela,
   * "rule" para aplicar a regra da Tabela Comercial, ou "skip" para não cobrar.
   */
  conditional?: Partial<Record<string, { value: number; detail: string } | "rule" | "skip">>;
};
export type SimulationLine = { key: string; label: string; value: number; detail: string };
/** Taxa que seria cobrada, mas foi retirada pela condição "não cobrar quando". */
export type SkippedLine = SimulationLine & { reason: string };
export type SimulationResult = {
  pesoCubado: number;
  pesoConsiderado: number;
  fretePeso: number;
  freteValor: number;
  freteBase: number;
  minimoAplicado: boolean;
  lines: SimulationLine[];
  /** Taxas retiradas por "não cobrar quando" (frete mínimo aplicado ou outra taxa cobrada). */
  skipped: SkippedLine[];
  subtotal: number;
  icms: number;
  total: number;
};

type FeeContext = {
  nf: number;
  peso: number;
  pesoReal: number;
  pesoCubado: number;
  m3: number;
  fretePeso: number;
  freteValor: number;
  freteBase: number;
  freteSemImposto: number;
  bands: WeightBand[];
};

function bandFreight(peso: number, bands: WeightBand[], excedente: number | null) {
  const list = bands
    .map((b) => ({ weight: Number(b.weight), value: Number(b.value) }))
    .filter((b) => b.weight > 0 && Number.isFinite(b.value))
    .sort((a, b) => a.weight - b.weight);
  if (!list.length) return (excedente ?? 0) * peso;
  const band = list.find((b) => peso <= b.weight);
  if (band) return band.value;
  const last = list[list.length - 1]!;
  return last.value + (peso - last.weight) * (excedente ?? 0);
}

function term(
  type: CalcType,
  base: PercentBase,
  field: string,
  values: CommercialValues,
  ctx: FeeContext,
  minWeight: number | null = null,
) {
  const v = readValue(values, field);
  switch (type) {
    case "faixa_peso":
      return bandFreight(ctx.peso, ctx.bands, v);
    case "por_kg":
      return (v ?? 0) * ctx.peso;
    case "por_kg_excedente":
      return (v ?? 0) * Math.max(0, ctx.peso - (minWeight ?? 0));
    case "por_100kg":
      return (v ?? 0) * Math.ceil(ctx.peso / 100);
    case "fixo":
      return v ?? 0;
    case "formula":
      return 0; // calculada em applyRule, que tem a expressão
    case "percentual": {
      const amount = {
        nf: ctx.nf,
        frete_peso: ctx.fretePeso,
        frete_base: ctx.freteBase,
        frete_sem_imposto: ctx.freteSemImposto,
      }[base];
      return ((v ?? 0) / 100) * amount;
    }
  }
}

/** Campo da aba 1 pelo nome escrito na fórmula (sem diferenciar maiúsculas e acentos). */
const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .trim();
const FIELD_BY_NAME = new Map(COMMERCIAL_FIELDS.map((f) => [fold(f), f]));

function formulaValue(r: FeeRule, values: CommercialValues, ctx: FeeContext): number {
  if (ruleFormulaError(r)) return 0;
  try {
    return evaluateFormula(
      r.expression ?? "",
      {
        PESO: ctx.peso,
        PESO_REAL: ctx.pesoReal,
        PESO_CUBADO: ctx.pesoCubado,
        M3: ctx.m3,
        NF: ctx.nf,
        FRETE_PESO: ctx.fretePeso,
        FRETE_VALOR: ctx.freteValor,
        FRETE_BASE: ctx.freteBase,
        FRETE_SEM_IMPOSTO: ctx.freteSemImposto,
      },
      (name) => readValue(values, FIELD_BY_NAME.get(fold(name)) ?? name),
    );
  } catch {
    // Erro só no cálculo (ex.: divisão por zero com este CT-e): a parcela vale zero.
    return 0;
  }
}

function applyRule(r: FeeRule, values: CommercialValues, ctx: FeeContext) {
  const w = minWeightOf(r);
  let value =
    r.type === "formula"
      ? formulaValue(r, values, ctx)
      : term(r.type, r.base, r.rate, values, ctx, w);
  if (r.altType && r.type !== "formula")
    value = Math.max(value, term(r.altType, r.altBase, r.altRate, values, ctx, w));
  const min = r.minimum ? readValue(values, r.minimum) : null;
  if (min !== null) value = Math.max(value, min);
  const max = Number(r.maximum);
  if (r.maximum && Number.isFinite(max) && max > 0) value = Math.min(value, max);
  return round2(value);
}

/** Simula o frete de um CT-e com as regras e os valores informados. */
export function simulate(
  input: SimulationInput,
  values: CommercialValues,
  bands: WeightBand[],
  rules: FeeRule[],
  config: FreightConfig,
): SimulationResult {
  const fator = readValue(values, CUBAGE_FIELD) ?? 0;
  const pesoCubado = round2(input.m3 * fator);
  const pesoConsiderado =
    config.peso === "taxado" ? Math.max(input.pesoReal, pesoCubado) : input.pesoReal;
  const ctx: FeeContext = {
    nf: input.nf,
    peso: pesoConsiderado,
    pesoReal: input.pesoReal,
    pesoCubado,
    m3: input.m3,
    fretePeso: 0,
    freteValor: 0,
    freteBase: 0,
    freteSemImposto: 0,
    bands,
  };
  const byKey = (key: string) => rules.find((r) => r.key === key);
  const pesoRule = byKey("frete_peso");
  const valorRule = byKey("frete_valor");
  // Abaixo do peso mínimo da regra, o Frete Peso não é cobrado (vale o frete mínimo, se houver).
  const belowWeight = (r: FeeRule) => {
    const w = minWeightOf(r);
    return w !== null && pesoConsiderado <= w;
  };
  const fretePeso =
    pesoRule && !isNotApplicable(pesoRule, values) && !belowWeight(pesoRule)
      ? applyRule(pesoRule, values, ctx)
      : 0;
  ctx.fretePeso = fretePeso;
  const freteValor =
    valorRule && !isNotApplicable(valorRule, values) && !belowWeight(valorRule)
      ? applyRule(valorRule, values, ctx)
      : 0;
  ctx.freteValor = freteValor;
  let freteBase =
    config.composicao === "soma"
      ? fretePeso + freteValor
      : config.composicao === "maior"
        ? Math.max(fretePeso, freteValor)
        : config.composicao === "so_peso"
          ? fretePeso
          : freteValor;
  const minimo = readValue(values, MIN_FREIGHT_FIELD);
  let minimoAplicado = false;
  if (config.minimoSobre === "frete_base" && minimo !== null && freteBase < minimo) {
    freteBase = minimo;
    minimoAplicado = true;
  }
  ctx.freteBase = round2(freteBase);

  const lines: SimulationLine[] = [];
  const skipped: SkippedLine[] = [];
  const ruleOf = (key: string) => rules.find((r) => r.key === key);
  // Retira as taxas cuja condição "não cobrar quando outra taxa for cobrada" se cumpriu.
  // Na ordem das regras: uma taxa já retirada não retira outra (evita ciclo A↔B zerar as duas).
  const dropByOtherFee = (added: SimulationLine[]) => {
    const kept: SimulationLine[] = [];
    added.forEach((line, i) => {
      const skip = ruleOf(line.key)?.skipWhen ?? "";
      if (skip.startsWith("fee:")) {
        const other = skip.slice(4);
        const charged =
          lines.some((l) => l.key === other) ||
          kept.some((l) => l.key === other) ||
          added.slice(i + 1).some((l) => l.key === other);
        if (charged) {
          skipped.push({ ...line, reason: describeSkipWhen(skip, rules) });
          return;
        }
      }
      kept.push(line);
    });
    return kept;
  };
  const charge = (list: FeeRule[]) => {
    const added: SimulationLine[] = [];
    for (const r of list) {
      const decision = input.conditional?.[r.key];
      if (decision === "skip") continue;
      if (decision && typeof decision === "object") {
        // Lista específica da tabela: substitui a regra genérica (nunca soma as duas).
        if (decision.value > 0)
          added.push({
            key: r.key,
            label: r.label,
            value: round2(decision.value),
            detail: decision.detail,
          });
        continue;
      }
      if (isNotApplicable(r, values)) continue;
      if (r.applies === "condicional" && !input.condicionais && decision !== "rule") continue;
      const value = applyRule(r, values, ctx);
      if (value <= 0) continue;
      const line = { key: r.key, label: r.label, value, detail: describeRule(r, values) };
      if (belowWeight(r)) {
        skipped.push({
          ...line,
          reason: `não cobrada: peso de ${KG.format(pesoConsiderado)} kg não passa de ${KG.format(minWeightOf(r)!)} kg`,
        });
        continue;
      }
      if (r.skipWhen === "minimo" && minimoAplicado) {
        skipped.push({ ...line, reason: describeSkipWhen(r.skipWhen, rules) });
        continue;
      }
      added.push(line);
    }
    const kept = dropByOtherFee(added);
    lines.push(...kept);
    return kept.reduce((sum, l) => sum + l.value, 0);
  };
  const fees = rules.filter((r) => r.key !== "frete_peso" && r.key !== "frete_valor");
  // Ordem: (1) taxas comuns; frete mínimo sobre o total; (2) taxas sobre o frete sem imposto
  // (ex.: TRT personalizado), que não incluem a TAC; (3) TAC por último, sobre o frete
  // sem imposto com todas as outras taxas.
  const isTac = (r: FeeRule) => r.key === TAC_KEY;
  const onTotal = (r: FeeRule) =>
    !isTac(r) &&
    (r.type === "formula"
      ? formulaVariables(r.expression ?? "").has("FRETE_SEM_IMPOSTO")
      : r.base === "frete_sem_imposto" ||
        (Boolean(r.altType) && r.altBase === "frete_sem_imposto"));
  let subtotal = round2(ctx.freteBase + charge(fees.filter((r) => !isTac(r) && !onTotal(r))));
  if (config.minimoSobre === "total" && minimo !== null && subtotal < minimo) {
    subtotal = minimo;
    minimoAplicado = true;
    // O mínimo cobre o total: taxas "não cobrar quando o frete mínimo é aplicado" saem
    // da decomposição (o subtotal continua sendo o mínimo).
    for (let i = lines.length - 1; i >= 0; i--) {
      const r = ruleOf(lines[i]!.key);
      if (r?.skipWhen === "minimo") {
        skipped.push({ ...lines[i]!, reason: describeSkipWhen(r.skipWhen, rules) });
        lines.splice(i, 1);
      }
    }
  }
  ctx.freteSemImposto = subtotal;
  subtotal = round2(subtotal + charge(fees.filter(onTotal)));
  ctx.freteSemImposto = subtotal;
  subtotal = round2(subtotal + charge(fees.filter(isTac)));
  const icms =
    config.icms === "por_dentro" && input.aliquotaIcms > 0 && input.aliquotaIcms < 100
      ? round2(subtotal / (1 - input.aliquotaIcms / 100) - subtotal)
      : 0;
  return {
    pesoCubado,
    pesoConsiderado: round2(pesoConsiderado),
    fretePeso,
    freteValor,
    freteBase: ctx.freteBase,
    minimoAplicado,
    lines,
    skipped,
    subtotal,
    icms,
    total: round2(subtotal + icms),
  };
}

/** Converte a regra para o formato gravado em calculation_rules (somente texto). */
export function ruleToRecord(r: FeeRule, values: CommercialValues): Record<string, string> {
  return {
    component: r.key,
    label: r.label,
    mode: r.mode,
    type: r.type,
    base: r.base,
    rate: r.rate,
    alt_type: r.altType,
    alt_base: r.altBase,
    alt_rate: r.altRate,
    minimum: r.minimum,
    maximum: r.maximum,
    applies: r.applies,
    note: r.note,
    skip_when: r.skipWhen ?? "",
    min_weight: minWeightOf(r) === null ? "" : String(minWeightOf(r)),
    expression: r.type === "formula" ? (r.expression ?? "").trim() : "",
    formula: describeRule(r, values),
  };
}

export function isCustomized(r: FeeRule) {
  const d = defaultRule(r.key);
  if (!d) return true;
  const keys: (keyof FeeRule)[] = [
    "type",
    "base",
    "rate",
    "altType",
    "altBase",
    "altRate",
    "minimum",
    "maximum",
    "applies",
  ];
  return (
    keys.some((k) => d[k] !== r[k]) ||
    (d.skipWhen ?? "") !== (r.skipWhen ?? "") ||
    minWeightOf(d) !== minWeightOf(r) ||
    (r.type === "formula" && (d.expression ?? "") !== (r.expression ?? ""))
  );
}
