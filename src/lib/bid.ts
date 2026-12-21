import type { CteRecord } from "@/components/audit/cte-detail-data";
import { auditCte, tariffRoute, type AuditContext, type AuditVersion } from "./cte-audit";
import {
  COMMERCIAL_FIELDS,
  CUBAGE_FIELD,
  type CommercialValues,
  type WeightBand,
} from "./freight-rules";
import {
  bandsToRecord,
  commercialToRecord,
  regionsFromVersion,
  regionsToRecord,
  type RegionForm,
} from "./table-regions";
import { versionToForm } from "./table-versions";

/**
 * BID de frete: compara até 3 transportadoras (tabelas cadastradas ou propostas novas)
 * calculando cada uma com o mesmo motor da auditoria sobre os CT-es reais da filial.
 * Nada é estimado fora do motor: CT-e que a tabela não atende fica "sem cobertura" e entra
 * pelo valor pago hoje; CT-e sem dado para calcular fica "não calculado".
 */

export const BID_MAX_SLOTS = 3;
export type BidSlotKey = "p1" | "p2" | "p3";
export type BidSlot = {
  key: BidSlotKey;
  /** Tabela cadastrada (com ajuste opcional) ou proposta nova. */
  kind: "cadastrada" | "proposta";
  /** Nome para exibir (proposta) ou razão social da cadastrada. */
  name: string;
  cnpj: string;
  carrierId: string;
  /** Versão usada (cadastrada) ou estrutura copiada (proposta; "" = sem base). */
  versionId: string;
  /** Ajuste geral em % sobre todos os valores (ex.: -8 = desconto de 8%). */
  adjustPct: string;
  /** Componentes alterados na proposta, aplicados ao padrão e a todas as praças. */
  overrides: Record<string, string>;
  /** Faixas de peso da proposta (substituem as da base em todas as praças). */
  bands: WeightBand[] | null;
  /** Prazo médio de entrega informado (dias). */
  leadTime: string;
  /** Nota de qualidade informada (0–10), usada quando não há histórico. */
  quality: string;
  /** Nota das condições comerciais (0–10): prazo de pagamento, seguro, reajuste. */
  conditions: string;
};

export const emptySlot = (key: BidSlotKey, kind: BidSlot["kind"] = "cadastrada"): BidSlot => ({
  key,
  kind,
  name: "",
  cnpj: "",
  carrierId: "",
  versionId: "",
  adjustPct: "",
  overrides: {},
  bands: null,
  leadTime: "",
  quality: "",
  conditions: "",
});

const num = (v: string) => {
  const n = Number(v.trim().replace(",", "."));
  return v.trim() !== "" && Number.isFinite(n) ? n : null;
};
const round4 = (n: number) => Math.round(n * 10000) / 10000;
const scale = (v: string, factor: number) => {
  const n = num(v);
  return n === null || factor === 1 ? v : String(round4(n * factor));
};

/** Aplica as alterações da proposta e o ajuste geral a uma aba de valores. */
function adjustSlot(
  values: CommercialValues,
  bands: WeightBand[],
  slot: Pick<BidSlot, "overrides" | "bands" | "adjustPct">,
): { values: CommercialValues; bands: WeightBand[] } {
  const factor = 1 + (num(slot.adjustPct) ?? 0) / 100;
  const out: CommercialValues = {};
  for (const name of COMMERCIAL_FIELDS) {
    const base = values[name] ?? { value: "", na: false };
    const raw = name in slot.overrides ? slot.overrides[name]! : base.na ? "" : base.value;
    // O fator de cubagem não é preço: não entra no ajuste geral.
    out[name] = { value: name === CUBAGE_FIELD ? raw : scale(raw, factor), na: false };
  }
  const source = slot.bands ?? bands;
  return {
    values: out,
    bands: source.map((b) => ({ weight: b.weight, value: scale(b.value, factor) })),
  };
}

const BID_VALIDITY = "0001-01-01";

/** Versão de tabela do participante, pronta para o motor da auditoria. */
export function offerVersion(
  slot: BidSlot,
  versions: AuditVersion[],
  branchId: string,
): AuditVersion {
  const base = versions.find((v) => v.id === slot.versionId);
  const form = base ? versionToForm(base) : null;
  const main = adjustSlot(form?.values ?? {}, form?.bands ?? [], slot);
  const regions: RegionForm[] = base
    ? regionsFromVersion(base).map((r) => ({
        squareId: r.squareId,
        ...adjustSlot(r.values, r.bands, slot),
      }))
    : [];
  const id = `bid-${slot.key}`;
  return {
    id,
    carrier_id: id,
    previous_version_id: null,
    created_at: "",
    branch_id: branchId,
    square_id: base?.square_id ?? null,
    valid_from: BID_VALIDITY,
    valid_until: null,
    commercial: commercialToRecord(main.values),
    weight_bands: bandsToRecord(main.bands),
    calculation_rules: base?.calculation_rules ?? [],
    configuration: base?.configuration ?? {},
    regions: regionsToRecord(regions),
  };
}

export type BidCost =
  | { status: "ok"; value: number }
  | { status: "uncovered"; reason: string }
  | { status: "failed"; reason: string };

const COVERAGE_GAPS = ["nenhuma praça", "sem tabela", "mais de uma praça", "mais de uma tabela"];

/** Custo do CT-e pela tabela do participante (mesmo cálculo da auditoria). */
export function bidCost(
  record: CteRecord,
  version: AuditVersion,
  ctx: AuditContext,
  label = "Participante",
): BidCost {
  // CNPJ fictício só para o motor ligar o CT-e à tabela do participante.
  const fake = "00000000000000";
  const audited = auditCte(
    record.source ? { ...record, source: { ...record.source, carrierCnpj: fake } } : record,
    {
      ...ctx,
      carriers: [{ id: version.carrier_id, cnpj: fake, legal_name: label, display_name: label }],
      versions: [version],
    },
  );
  if (audited.audited.status === "informed") return { status: "ok", value: audited.audited.value };
  const reason = audited.status.replace(/^Pendente: /, "");
  return COVERAGE_GAPS.some((g) => reason.includes(g))
    ? { status: "uncovered", reason }
    : { status: "failed", reason };
}

/** CT-e entra no cenário quando tem os dados que o motor precisa e frete pago informado. */
export const inScenario = (r: CteRecord) =>
  r.freight.status === "informed" &&
  r.merchandise.status === "informed" &&
  Boolean(r.source?.realWeightKg) &&
  Boolean(r.source?.issuedOn);

export type LaneMode = "uf" | "cidade";
export type Lane = { key: string; label: string; records: CteRecord[] };

/** Agrupa os CT-es pela outra ponta da rota (destino na saída, origem na entrada). */
export function groupLanes(
  records: CteRecord[],
  ctx: Pick<AuditContext, "branches">,
  mode: LaneMode,
): Lane[] {
  const lanes = new Map<string, Lane>();
  for (const r of records) {
    if (!r.source) continue;
    const { place } = tariffRoute(ctx, r.source);
    const uf = place.state.trim().toUpperCase() || "?";
    const city = place.city.trim().toUpperCase() || "?";
    const key = mode === "uf" ? uf : `${uf}|${city}`;
    const lane = lanes.get(key) ?? {
      key,
      label: mode === "uf" ? uf : `${uf} · ${city}`,
      records: [],
    };
    lane.records.push(r);
    lanes.set(key, lane);
  }
  return [...lanes.values()].sort(
    (a, b) => b.records.length - a.records.length || a.label.localeCompare(b.label),
  );
}

export type SlotLaneResult = {
  /** Soma do custo nos CT-es calculados. */
  cost: number;
  /** Quanto foi pago hoje nos CT-es calculados (comparação justa por rota). */
  paidCovered: number;
  covered: number;
  uncovered: number;
  failed: number;
  /** Pago hoje nos CT-es sem cobertura ou não calculados (completa o total comparável). */
  paidGap: number;
};
export type SlotResult = SlotLaneResult & {
  lanes: Record<string, SlotLaneResult>;
  reasons: Record<string, number>;
};

const zero = (): SlotLaneResult => ({
  cost: 0,
  paidCovered: 0,
  covered: 0,
  uncovered: 0,
  failed: 0,
  paidGap: 0,
});
const paid = (r: CteRecord) => (r.freight.status === "informed" ? r.freight.value : 0);
const cents = (n: number) => Math.round(n * 100) / 100;

/** Resultado do participante numa rota; rota que não está no resultado conta como vazia. */
export const laneResult = (result: SlotResult, key: string): SlotLaneResult =>
  result.lanes[key] ?? zero();

/** Resultado de um participante em todas as rotas do cenário. */
export function slotResult(
  lanes: Lane[],
  version: AuditVersion,
  ctx: AuditContext,
  label?: string,
): SlotResult {
  const total: SlotResult = { ...zero(), lanes: {}, reasons: {} };
  for (const lane of lanes) {
    const acc = zero();
    for (const r of lane.records) {
      const c = bidCost(r, version, ctx, label);
      if (c.status === "ok") {
        acc.cost += c.value;
        acc.paidCovered += paid(r);
        acc.covered++;
      } else {
        acc.paidGap += paid(r);
        if (c.status === "uncovered") acc.uncovered++;
        else acc.failed++;
        total.reasons[c.reason] = (total.reasons[c.reason] ?? 0) + 1;
      }
    }
    for (const k of Object.keys(acc) as (keyof SlotLaneResult)[]) {
      if (k === "cost" || k === "paidCovered" || k === "paidGap") acc[k] = cents(acc[k]);
      total[k] += acc[k];
    }
    total.lanes[lane.key] = acc;
  }
  total.cost = cents(total.cost);
  total.paidCovered = cents(total.paidCovered);
  total.paidGap = cents(total.paidGap);
  return total;
}

/** Total comparável: custo onde a tabela atende + valor pago hoje onde não atende. */
export const comparable = (r: SlotLaneResult) => cents(r.cost + r.paidGap);

/** Meses do período (para projetar o custo mensal). */
export function periodMonths(from: string, to: string): number {
  const days = (Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000 + 1;
  return Math.max(days, 1) / (365.25 / 12);
}

export type ScoreWeights = {
  custo: number;
  prazo: number;
  cobertura: number;
  qualidade: number;
  condicoes: number;
};
export const DEFAULT_WEIGHTS: ScoreWeights = {
  custo: 50,
  prazo: 20,
  cobertura: 15,
  qualidade: 10,
  condicoes: 5,
};
export type ScoreInput = {
  comparable: number;
  coverage: number;
  leadTime: number | null;
  quality: number | null;
  conditions: number | null;
};
/** Notas de 0 a 10 por critério e nota final ponderada. Sem informação, nota 5 (neutra). */
export function scores(items: ScoreInput[], weights: ScoreWeights) {
  const costs = items.map((i) => i.comparable).filter((v) => v > 0);
  const leads = items.map((i) => i.leadTime).filter((v): v is number => v !== null && v > 0);
  const minCost = costs.length ? Math.min(...costs) : 0;
  const minLead = leads.length ? Math.min(...leads) : 0;
  const sum = Object.values(weights).reduce((t, v) => t + v, 0) || 1;
  const clamp = (v: number) => Math.max(0, Math.min(10, v));
  return items.map((i) => {
    const n: ScoreWeights = {
      custo: i.comparable > 0 && minCost ? clamp((10 * minCost) / i.comparable) : 0,
      prazo: i.leadTime && minLead ? clamp((10 * minLead) / i.leadTime) : 5,
      cobertura: clamp(10 * i.coverage),
      qualidade: i.quality === null ? 5 : clamp(i.quality),
      condicoes: i.conditions === null ? 5 : clamp(i.conditions),
    };
    const final =
      (Object.keys(weights) as (keyof ScoreWeights)[]).reduce((t, k) => t + n[k] * weights[k], 0) /
      sum;
    return { ...n, final: Math.round(final * 10) / 10 };
  });
}

/** Valores de um componente na tabela do participante (padrão e praças), para comparar. */
export function fieldRange(
  version: AuditVersion,
  field: string,
): { min: number; max: number } | null {
  const form = versionToForm(version);
  const slots = [form.values, ...regionsFromVersion(version).map((r) => r.values)];
  const nums = slots
    .map((v) => (v[field] && !v[field]!.na ? num(v[field]!.value) : null))
    .filter((v): v is number => v !== null);
  return nums.length ? { min: Math.min(...nums), max: Math.max(...nums) } : null;
}

/** Nota de qualidade pelo histórico: % de CT-es conformes entre os auditados (0–10). */
export function qualityFromHistory(records: CteRecord[]): { note: number; audited: number } | null {
  const audited = records.filter(
    (r) =>
      r.auditOutcome === "conforme" || r.auditOutcome === "acima" || r.auditOutcome === "abaixo",
  );
  if (!audited.length) return null;
  const ok = audited.filter((r) => r.auditOutcome === "conforme").length;
  return { note: Math.round((100 * ok) / audited.length) / 10, audited: audited.length };
}
