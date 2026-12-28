import type { CteRecord } from "@/components/audit/cte-detail-data";
import { auditCte, tariffRoute, type AuditContext, type AuditVersion } from "./cte-audit";
import type { CommercialValues } from "./freight-rules";
import {
  bandsToRecord,
  commercialToRecord,
  regionsFromVersion,
  regionsToRecord,
} from "./table-regions";
import { currentVersions, versionToForm } from "./table-versions";
import type { StoredOccurrence } from "./audit-occurrences";

/**
 * Saving de frete: economia realizada (medida nos CT-es reais) e projetada (simulada antes da
 * vigência) por quatro origens. Todo custo sai do mesmo motor da auditoria, sobre os mesmos
 * CT-es dos dois lados, então volume e mix não entram no saving (só o efeito preço).
 *
 * - Auditoria: diferença cobrado − tabela das ocorrências RESOLVIDAS na Central de Alertas.
 * - Troca de transportadora e BID: Σ (custo pela tabela da transportadora anterior − custo pela
 *   tabela da nova) nos CT-es da nova depois do início.
 * - Negociação de reajuste: Σ (custo com o reajuste pedido − custo com o negociado), os dois
 *   aplicados à tabela anterior ao reajuste. O aumento aceito não é saving.
 */

export type SavingOrigin = "auditoria" | "troca" | "bid" | "reajuste";
export type InitiativeKind = Exclude<SavingOrigin, "auditoria">;
/** Linear: todas as taxas. Não linear: só as taxas escolhidas (`fees`). */
export type AdjustScope = "linear" | "nao_linear";

export const ORIGIN_NAMES: Record<SavingOrigin, string> = {
  auditoria: "Auditoria",
  troca: "Troca de transportadora",
  bid: "BID",
  reajuste: "Negociação de reajuste",
};
export const SCOPE_NAMES: Record<AdjustScope, string> = {
  linear: "Reajuste linear (sobre todas as taxas)",
  nao_linear: "Reajuste não linear (taxas escolhidas)",
};

/**
 * Taxas que podem ser reajustadas, com os campos da tabela comercial de cada uma. O fator de
 * cubagem não é preço e nunca é reajustado. Frete peso inclui as faixas de peso; TDE, TDA e
 * TRT incluem os valores das listas por cidade, CEP ou CNPJ.
 */
export const FEE_GROUPS: { key: string; label: string; fields: string[] }[] = [
  { key: "frete_peso", label: "Frete peso (faixas e excedente)", fields: ["FRETE PESO (GATILHO)"] },
  { key: "frete_minimo", label: "Frete mínimo", fields: ["FRETE MÍNIMO"] },
  { key: "frete_valor", label: "Frete valor", fields: ["FRETE VALOR (% SOBRE $ NF)"] },
  { key: "gris", label: "GRIS", fields: ["GRIS (% SOBRE $ NF)", "GRIS MÍNIMO"] },
  { key: "ad_valorem", label: "Ad valorem", fields: ["AD VALOREM (% SOBRE $ NF)", "ADV MÍNIMO"] },
  { key: "pedagio", label: "Pedágio", fields: ["PEDÁGIO"] },
  { key: "despacho", label: "Despacho (ou coleta)", fields: ["DESPACHO (OU COLETA)"] },
  { key: "tde", label: "TDE", fields: ["TDE", "TDE (%)", "TDE MÍNIMO"] },
  { key: "tda", label: "TDA", fields: ["TDA", "TDA (%)", "TDA MÍNIMO"] },
  { key: "sec_cat", label: "SEC/CAT", fields: ["SEC/CAT"] },
  { key: "tas", label: "TAS", fields: ["TAS"] },
  { key: "trt", label: "TRT", fields: ["TRT", "TRT MÍNIMO"] },
  { key: "emex", label: "EMEX", fields: ["EMEX (R$/100KG)", "EMEX (%)", "EMEX MÍNIMO"] },
  { key: "trf", label: "TRF", fields: ["TRF (%)", "TRF (R$)"] },
  {
    key: "tac",
    label: "Adicional de frete (TAC)",
    fields: ["ADICIONAL DE FRETE - TAC (%)", "ADICIONAL DE FRETE - TAC (R$)"],
  },
];
export const FEE_KEYS = FEE_GROUPS.map((g) => g.key);
/** Taxas reajustadas: nulo = reajuste linear (todas). */
export type FeeSelection = string[] | null;
export const feeLabel = (key: string) => FEE_GROUPS.find((g) => g.key === key)?.label ?? key;
/** Taxas do reajuste gravado. */
export const initiativeFees = (i: Pick<SavingInitiative, "scope" | "fees">): FeeSelection =>
  i.scope === "nao_linear" ? (i.fees ?? []) : null;

/** Iniciativa registrada (tabela `saving_initiatives`, criada pela Lovable). */
export type SavingInitiative = {
  id: string;
  kind: InitiativeKind;
  name: string;
  /** Filial; nulo = todas (só no reajuste). */
  branch_id: string | null;
  /** Transportadora anterior (baseline). No reajuste, a própria transportadora. */
  carrier_from_id: string;
  carrier_to_id: string;
  requested_pct: number | null;
  negotiated_pct: number | null;
  scope: AdjustScope | null;
  /** Reajuste não linear: chaves de `FEE_GROUPS` reajustadas. */
  fees: string[] | null;
  /** Início da vigência (AAAA-MM-DD). */
  start_on: string;
  /** Saving projetado em 12 meses, gravado no registro (simulação antes da vigência). */
  projected_12m: number;
  base_ctes: number;
  base_cost: number;
  notes: string;
  created_at?: string | undefined;
};

const digits = (v: string | undefined | null) => (v ?? "").replace(/\D/g, "");
const round2 = (n: number) => Math.round(n * 100) / 100;
const round4 = (n: number) => Math.round(n * 10000) / 10000;
const OPEN_FROM = "0001-01-01";

/** Campos da tabela comercial reajustados pela seleção (o fator de cubagem nunca). */
export function selectedFields(fees: FeeSelection): Set<string> {
  const keys = fees ?? FEE_KEYS;
  return new Set(FEE_GROUPS.filter((g) => keys.includes(g.key)).flatMap((g) => g.fields));
}

function scaleValues(values: CommercialValues, fields: Set<string>, factor: number) {
  const out: CommercialValues = {};
  for (const [name, cell] of Object.entries(values)) {
    const n = Number(String(cell.value).trim().replace(",", "."));
    const scalable = fields.has(name) && !cell.na && String(cell.value).trim() !== "";
    out[name] =
      scalable && Number.isFinite(n) ? { ...cell, value: String(round4(n * factor)) } : cell;
  }
  return out;
}

/** Aplica o fator às listas TDE, TDA e TRT da configuração (só as das taxas escolhidas). */
export function scaleConfiguration(
  configuration: AuditVersion["configuration"],
  factor: number,
  has: (key: string) => boolean,
): AuditVersion["configuration"] {
  if (!configuration || typeof configuration !== "object" || Array.isArray(configuration))
    return configuration;
  const c = { ...(configuration as Record<string, unknown>) };
  for (const key of ["tde", "tda", "trt"])
    if (has(key) && `${key}_list` in c) c[`${key}_list`] = scaleList(c[`${key}_list`], factor);
  return c as AuditVersion["configuration"];
}

/** Aplica o fator ao valor de cada item de uma lista (TDE, TDA, TRT); valor nulo fica nulo. */
function scaleList(list: unknown, factor: number): unknown {
  if (!Array.isArray(list)) return list;
  return list.map((item) => {
    if (!item || typeof item !== "object") return item;
    const value = (item as { value?: unknown }).value;
    return typeof value === "number" && Number.isFinite(value)
      ? { ...item, value: round4(value * factor) }
      : item;
  });
}

/**
 * Tabela com reajuste: aplica o percentual aos campos das taxas escolhidas (todas, no linear),
 * nos valores padrão e em todas as praças. As faixas de peso seguem o frete peso; as listas de
 * TDE, TDA e TRT seguem a sua taxa.
 */
export function scaleVersion(
  v: AuditVersion,
  pct: number,
  fees: FeeSelection,
  tag: string,
): AuditVersion {
  const factor = 1 + pct / 100;
  const fields = selectedFields(fees);
  const has = (key: string) => !fees || fees.includes(key);
  const form = versionToForm(v);
  const bands = (list: { weight: string; value: string }[]) =>
    list.map((b) => {
      if (!has("frete_peso")) return b;
      const n = Number(String(b.value).trim().replace(",", "."));
      return String(b.value).trim() !== "" && Number.isFinite(n)
        ? { ...b, value: String(round4(n * factor)) }
        : b;
    });
  const regions = regionsFromVersion(v).map((r) => ({
    squareId: r.squareId,
    values: scaleValues(r.values, fields, factor),
    bands: bands(r.bands),
  }));
  return {
    ...v,
    id: `${v.id}:${tag}`,
    commercial: commercialToRecord(scaleValues(form.values, fields, factor)),
    weight_bands: bandsToRecord(bands(form.bands)),
    regions: regionsToRecord(regions),
    configuration: scaleConfiguration(v.configuration, factor, has),
  };
}

const validOn = (v: AuditVersion, day: string) =>
  v.valid_from <= day && (!v.valid_until || v.valid_until >= day);

/**
 * Tabelas da transportadora (todas as praças) vigentes no dia de referência, sem limite de
 * validade, para valer em qualquer CT-e comparado. Sem tabela vigente no dia, usa as atuais.
 */
export function tablesFor(
  ctx: Pick<AuditContext, "versions">,
  carrierId: string,
  branchId: string | null,
  day: string,
): AuditVersion[] {
  // Só a versão atual de cada tabela: as versões substituídas saem antes do reajuste, que troca
  // os ids e impediria o motor de saber qual versão substituiu qual.
  const mine = currentVersions(
    ctx.versions.filter(
      (v) => v.carrier_id === carrierId && (!branchId || v.branch_id === branchId),
    ),
  );
  const onDay = mine.filter((v) => validOn(v, day));
  const list = onDay.length ? onDay : mine;
  return list.map((v) => ({ ...v, valid_from: OPEN_FROM, valid_until: null }));
}

/** Dia anterior (AAAA-MM-DD). */
export function dayBefore(day: string): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

const FAKE_CNPJ = "00000000000000";
/** Custo do CT-e pelas tabelas dadas (mesmo motor da auditoria); nulo quando não calcula. */
export function costWith(
  record: CteRecord,
  versions: AuditVersion[],
  ctx: AuditContext,
): number | null {
  if (!versions.length || !record.source) return null;
  const id = `saving:${versions[0]!.id}`;
  const audited = auditCte(
    { ...record, source: { ...record.source, carrierCnpj: FAKE_CNPJ } },
    {
      ...ctx,
      carriers: [{ id, cnpj: FAKE_CNPJ, legal_name: "Saving", display_name: "Saving" }],
      versions: versions.map((v) => ({ ...v, carrier_id: id })),
    },
  );
  return audited.audited.status === "informed" ? audited.audited.value : null;
}

/** CT-e usável no cálculo: frete pago, valor da mercadoria, peso e data. */
export const usable = (r: CteRecord) =>
  r.freight.status === "informed" &&
  r.merchandise.status === "informed" &&
  Boolean(r.source?.realWeightKg) &&
  Boolean(r.source?.issuedOn);

/** CT-es da transportadora (e filial, se dada) com os dados que o motor precisa. */
export function carrierRecords(
  records: CteRecord[],
  ctx: Pick<AuditContext, "carriers" | "branches">,
  carrierId: string,
  branchId: string | null,
): CteRecord[] {
  const cnpj = digits(ctx.carriers.find((c) => c.id === carrierId)?.cnpj);
  if (!cnpj) return [];
  return records.filter((r) => {
    if (!usable(r) || digits(r.source!.carrierCnpj) !== cnpj) return false;
    return !branchId || tariffRoute(ctx, r.source!).branch?.id === branchId;
  });
}

export type Comparison = {
  /** CT-es calculados pelos dois lados. */
  ctes: number;
  /** CT-es que uma das tabelas não calcula (fora da praça, sem tabela, dado faltando). */
  skipped: number;
  /** Custo sem a iniciativa (baseline). */
  base: number;
  /** Custo com a iniciativa. */
  novo: number;
  saving: number;
};
const emptyComparison = (): Comparison => ({ ctes: 0, skipped: 0, base: 0, novo: 0, saving: 0 });

/** Compara o custo dos mesmos CT-es por duas tabelas (saving = base − novo). */
export function compare(
  records: CteRecord[],
  base: AuditVersion[],
  novo: AuditVersion[],
  ctx: AuditContext,
): Comparison {
  const out = emptyComparison();
  for (const r of records) {
    const a = costWith(r, base, ctx);
    const b = a === null ? null : costWith(r, novo, ctx);
    if (a === null || b === null) {
      out.skipped++;
      continue;
    }
    out.ctes++;
    out.base += a;
    out.novo += b;
  }
  out.base = round2(out.base);
  out.novo = round2(out.novo);
  out.saving = round2(out.base - out.novo);
  return out;
}

export type AdjustmentResult = {
  ctes: number;
  skipped: number;
  /** Custo pela tabela atual, sem reajuste. */
  atual: number;
  pedido: number;
  negociado: number;
  /** Economia = pedido − negociado. */
  saving: number;
};

/** Simula o reajuste pedido e o negociado sobre os CT-es (tabela de referência sem reajuste). */
export function simulateAdjustment(
  records: CteRecord[],
  base: AuditVersion[],
  requestedPct: number,
  negotiatedPct: number,
  fees: FeeSelection,
  ctx: AuditContext,
): AdjustmentResult {
  const pedido = base.map((v) => scaleVersion(v, requestedPct, fees, "pedido"));
  const negociado = base.map((v) => scaleVersion(v, negotiatedPct, fees, "negociado"));
  const out: AdjustmentResult = {
    ctes: 0,
    skipped: 0,
    atual: 0,
    pedido: 0,
    negociado: 0,
    saving: 0,
  };
  for (const r of records) {
    const a = costWith(r, base, ctx);
    const p = a === null ? null : costWith(r, pedido, ctx);
    const n = p === null ? null : costWith(r, negociado, ctx);
    if (a === null || p === null || n === null) {
      out.skipped++;
      continue;
    }
    out.ctes++;
    out.atual += a;
    out.pedido += p;
    out.negociado += n;
  }
  out.atual = round2(out.atual);
  out.pedido = round2(out.pedido);
  out.negociado = round2(out.negociado);
  out.saving = round2(out.pedido - out.negociado);
  return out;
}

/** Leva um valor de `months` meses para 12 meses. */
export const annualize = (value: number, months: number) =>
  months > 0 ? round2((value * 12) / months) : 0;

export const monthKey = (day: string) => day.slice(0, 7);

/** Meses (AAAA-MM) de `from` até `to`, inclusive. */
export function monthRange(from: string, to: string): string[] {
  const out: string[] = [];
  let [y, m] = from.slice(0, 7).split("-").map(Number) as [number, number];
  const end = to.slice(0, 7);
  for (let i = 0; i < 240; i++) {
    const key = `${y}-${String(m).padStart(2, "0")}`;
    if (key > end) break;
    out.push(key);
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
  }
  return out;
}

export type InitiativeMonth = Comparison & {
  /** Reajuste: custo sem reajuste (o aumento aceito = novo − semReajuste). */
  semReajuste: number;
};

/**
 * Realizado da iniciativa mês a mês, nos CT-es da transportadora nova (ou reajustada) a partir
 * do início da vigência.
 */
export function initiativeMonths(
  init: SavingInitiative,
  records: CteRecord[],
  ctx: AuditContext,
): Map<string, InitiativeMonth> {
  const out = new Map<string, InitiativeMonth>();
  const list = carrierRecords(records, ctx, init.carrier_to_id, init.branch_id).filter(
    (r) => r.source!.issuedOn! >= init.start_on,
  );
  if (!list.length) return out;
  const before = dayBefore(init.start_on);
  let base: AuditVersion[];
  let novo: AuditVersion[];
  let semReajuste: AuditVersion[] = [];
  if (init.kind === "reajuste") {
    const ref = tablesFor(ctx, init.carrier_from_id, init.branch_id, before);
    const fees = initiativeFees(init);
    base = ref.map((v) => scaleVersion(v, init.requested_pct ?? 0, fees, "pedido"));
    novo = ref.map((v) => scaleVersion(v, init.negotiated_pct ?? 0, fees, "negociado"));
    semReajuste = ref;
  } else {
    base = tablesFor(ctx, init.carrier_from_id, init.branch_id, before);
    novo = tablesFor(ctx, init.carrier_to_id, init.branch_id, init.start_on);
  }
  for (const r of list) {
    const key = monthKey(r.source!.issuedOn!);
    const m = out.get(key) ?? { ...emptyComparison(), semReajuste: 0 };
    const a = costWith(r, base, ctx);
    const b = a === null ? null : costWith(r, novo, ctx);
    const s = b === null || !semReajuste.length ? null : costWith(r, semReajuste, ctx);
    if (a === null || b === null || (semReajuste.length && s === null)) m.skipped++;
    else {
      m.ctes++;
      m.base = round2(m.base + a);
      m.novo = round2(m.novo + b);
      m.saving = round2(m.base - m.novo);
      if (s !== null) m.semReajuste = round2(m.semReajuste + s);
    }
    out.set(key, m);
  }
  return out;
}

/** Soma os meses do período. */
export function sumMonths(months: Map<string, InitiativeMonth>, keys: string[]): InitiativeMonth {
  const t = { ...emptyComparison(), semReajuste: 0 };
  for (const k of keys) {
    const m = months.get(k);
    if (!m) continue;
    t.ctes += m.ctes;
    t.skipped += m.skipped;
    t.base += m.base;
    t.novo += m.novo;
    t.saving += m.saving;
    t.semReajuste += m.semReajuste;
  }
  t.base = round2(t.base);
  t.novo = round2(t.novo);
  t.saving = round2(t.saving);
  t.semReajuste = round2(t.semReajuste);
  return t;
}

/** Meses de vigência da iniciativa dentro do período (inteiros, contando o mês do início). */
export function activeMonths(init: SavingInitiative, keys: string[]): number {
  const start = monthKey(init.start_on);
  return keys.filter((k) => k >= start).length;
}

/** Captura: realizado ÷ projetado proporcional aos meses em vigor. Nulo sem meses em vigor. */
export function capture(realized: number, projected12: number, months: number): number | null {
  const expected = (projected12 / 12) * months;
  return months > 0 && expected > 0 ? realized / expected : null;
}

export type AuditSavingItem = {
  id: string;
  cte_key: string;
  /** "desconto": valor obtido registrado na fatura; "ocorrencia": diferença do alerta. */
  source?: "ocorrencia" | "desconto";
  month: string;
  carrier: string;
  branch: string;
  amount: number;
  status: StoredOccurrence["status"];
};

/**
 * Saving da auditoria: cobranças acima da tabela. Realizado = ocorrências RESOLVIDAS (mês da
 * resolução; sem a data, o mês de emissão). Em contestação = PENDENTE ou EM ANÁLISE.
 * Cobrança abaixo da tabela não entra (não é economia).
 */
export function auditSavingItems(
  rows: StoredOccurrence[],
  /** CT-es com desconto registrado na fatura: o valor obtido substitui a diferença do alerta. */
  discounted: Set<string> = new Set(),
): AuditSavingItem[] {
  const out: AuditSavingItem[] = [];
  for (const o of rows) {
    if (o.type !== "freight_difference" || o.amount === null || o.amount <= 0) continue;
    if (discounted.has(o.cte_key)) continue;
    const day =
      o.status === "RESOLVIDO" && o.updated_at ? o.updated_at.slice(0, 10) : (o.issued_on ?? "");
    if (!day) continue;
    out.push({
      id: o.id,
      cte_key: o.cte_key,
      month: monthKey(day),
      carrier: o.carrier,
      branch: o.branch,
      amount: o.amount,
      status: o.status,
    });
  }
  return out;
}

/**
 * Saving obtido por desconto/correção registrado na fatura: realizado no mês em que foi obtido,
 * com o valor efetivamente obtido (não a diferença calculada).
 */
export function discountSavingItems(
  active: {
    id: string;
    invoice_number: string;
    carrier_id: string;
    branch_id: string | null;
    amount: number;
    obtained_on: string;
  }[],
): (AuditSavingItem & { carrierId: string; branchId: string })[] {
  return active
    .filter((d) => d.amount > 0 && d.obtained_on)
    .map((d) => ({
      id: `desconto:${d.id}`,
      cte_key: "",
      source: "desconto" as const,
      month: monthKey(d.obtained_on),
      carrier: "",
      branch: "",
      amount: d.amount,
      status: "RESOLVIDO" as const,
      carrierId: d.carrier_id,
      branchId: d.branch_id ?? "",
    }));
}

/** Status da iniciativa no período. */
export function initiativeStatus(init: SavingInitiative, today: string): "projetada" | "vigente" {
  return init.start_on > today ? "projetada" : "vigente";
}
