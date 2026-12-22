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
import { currentVersions, versionToForm } from "./table-versions";
import { scaleConfiguration, selectedFields, type AdjustScope } from "./saving";

/**
 * BID de frete: compara até 6 transportadoras (tabelas cadastradas ou propostas novas)
 * calculando cada uma com o mesmo motor da auditoria sobre os CT-es reais da filial.
 * Nada é estimado fora do motor: CT-e que a tabela não atende fica "sem cobertura" e entra
 * pelo valor pago hoje; CT-e sem dado para calcular fica "não calculado".
 */

export const BID_MAX_SLOTS = 6;
export type BidSlotKey = "p1" | "p2" | "p3" | "p4" | "p5" | "p6";
export const BID_SLOT_KEYS: BidSlotKey[] = ["p1", "p2", "p3", "p4", "p5", "p6"];
/**
 * Cor fixa de cada participante (segue o participante, nunca a posição na lista). A marca tem
 * três tons para participantes (o Verde é o "melhor"); do 4º ao 6º os tons se repetem com
 * hachura nas barras e tracejado nas linhas, e o nome sempre acompanha a cor.
 */
export const BID_SLOT_STYLE: Record<BidSlotKey, { color: string; hatch: boolean }> = {
  p1: { color: "#003A5D", hatch: false },
  p2: { color: "#668A9E", hatch: false },
  p3: { color: "#4B4F54", hatch: false },
  p4: { color: "#003A5D", hatch: true },
  p5: { color: "#668A9E", hatch: true },
  p6: { color: "#4B4F54", hatch: true },
};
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
  /** Ajuste geral em % (ex.: -8 = desconto de 8%; 5 = reajuste de 5%). */
  adjustPct: string;
  /** Linear: o ajuste vale para todas as taxas. Não linear: só para `adjustFees`. */
  adjustScope: AdjustScope;
  /** Taxas reajustadas no não linear (chaves de `FEE_GROUPS`). */
  adjustFees: string[];
  /** Componentes alterados na proposta, aplicados ao padrão e a todas as praças. */
  overrides: Record<string, string>;
  /** Faixas de peso da proposta (substituem as da base em todas as praças). */
  bands: WeightBand[] | null;
  /** SLA acordado: % de entregas no prazo (0–100). Opcional. */
  sla: string;
};

export const emptySlot = (key: BidSlotKey, kind: BidSlot["kind"] = "cadastrada"): BidSlot => ({
  key,
  kind,
  name: "",
  cnpj: "",
  carrierId: "",
  versionId: "",
  adjustPct: "",
  adjustScope: "linear",
  adjustFees: [],
  overrides: {},
  bands: null,
  sla: "",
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

type AdjustInput = Pick<
  BidSlot,
  "overrides" | "bands" | "adjustPct" | "adjustScope" | "adjustFees"
>;

/** Taxas que recebem o ajuste geral: todas no linear; só as escolhidas no não linear. */
function adjustTarget(slot: Pick<BidSlot, "adjustScope" | "adjustFees">) {
  const fees = slot.adjustScope === "nao_linear" ? slot.adjustFees : null;
  const fields = fees ? selectedFields(fees) : null;
  return {
    /** Campo reajustado? O fator de cubagem não é preço e nunca entra. */
    field: (name: string) => name !== CUBAGE_FIELD && (!fields || fields.has(name)),
    /** Taxa reajustada (frete_peso inclui as faixas; tde/tda/trt incluem as listas). */
    fee: (key: string) => !fees || fees.includes(key),
  };
}

/** Aplica as alterações da proposta e o ajuste geral a uma aba de valores. */
function adjustSlot(
  values: CommercialValues,
  bands: WeightBand[],
  slot: AdjustInput,
): { values: CommercialValues; bands: WeightBand[] } {
  const factor = 1 + (num(slot.adjustPct) ?? 0) / 100;
  const target = adjustTarget(slot);
  const out: CommercialValues = {};
  for (const name of COMMERCIAL_FIELDS) {
    const base = values[name] ?? { value: "", na: false };
    const raw = name in slot.overrides ? slot.overrides[name]! : base.na ? "" : base.value;
    out[name] = { value: target.field(name) ? scale(raw, factor) : raw, na: false };
  }
  const source = slot.bands ?? bands;
  const bandFactor = target.fee("frete_peso") ? factor : 1;
  return {
    values: out,
    bands: source.map((b) => ({ weight: b.weight, value: scale(b.value, bandFactor) })),
  };
}

const BID_VALIDITY = "0001-01-01";

/** Tabela do participante a partir de uma tabela base (ou sem base), com o ajuste aplicado. */
function fromBase(
  slot: BidSlot,
  base: AuditVersion | undefined,
  branchId: string,
  id: string,
  carrierId: string,
): AuditVersion {
  const form = base ? versionToForm(base) : null;
  const main = adjustSlot(form?.values ?? {}, form?.bands ?? [], slot);
  const regions: RegionForm[] = base
    ? regionsFromVersion(base).map((r) => ({
        squareId: r.squareId,
        ...adjustSlot(r.values, r.bands, slot),
      }))
    : [];
  const factor = 1 + (num(slot.adjustPct) ?? 0) / 100;
  return {
    id,
    carrier_id: carrierId,
    previous_version_id: null,
    created_at: "",
    branch_id: branchId,
    square_id: base?.square_id ?? null,
    valid_from: BID_VALIDITY,
    valid_until: null,
    commercial: commercialToRecord(main.values),
    weight_bands: bandsToRecord(main.bands),
    calculation_rules: base?.calculation_rules ?? [],
    // Listas TDE, TDA e TRT seguem o ajuste da sua taxa.
    configuration:
      factor === 1
        ? (base?.configuration ?? {})
        : (scaleConfiguration(base?.configuration ?? {}, factor, adjustTarget(slot).fee) ?? {}),
    regions: regionsToRecord(regions),
  };
}

/** Versão de tabela do participante numa filial, pronta para o motor da auditoria. */
export function offerVersion(
  slot: BidSlot,
  versions: AuditVersion[],
  branchId: string,
): AuditVersion {
  const id = `bid-${slot.key}`;
  return fromBase(
    slot,
    versions.find((v) => v.id === slot.versionId),
    branchId,
    id,
    id,
  );
}

const validOn = (v: AuditVersion, day: string) =>
  v.valid_from <= day && (!v.valid_until || v.valid_until >= day);

/** Tabelas atuais da transportadora (todas as filiais e praças), vigentes no dia. */
export function carrierTables(
  versions: AuditVersion[],
  carrierId: string,
  day: string,
): AuditVersion[] {
  const mine = currentVersions(versions.filter((v) => v.carrier_id === carrierId));
  const onDay = mine.filter((v) => validOn(v, day));
  return onDay.length ? onDay : mine;
}

/**
 * Tabelas do participante. Numa filial: a tabela escolhida (ou a proposta) nessa filial.
 * Em todas as filiais: a cadastrada usa todas as tabelas vigentes da transportadora, cada uma
 * na sua filial; a proposta vale igual em todas as filiais. O ajuste vale para todas.
 */
export function offerVersions(
  slot: BidSlot,
  versions: AuditVersion[],
  target: { branchId: string } | { branchIds: string[]; day: string },
): AuditVersion[] {
  if ("branchId" in target) return [offerVersion(slot, versions, target.branchId)];
  const carrier = `bid-${slot.key}`;
  if (slot.kind === "cadastrada")
    return carrierTables(versions, slot.carrierId, target.day).map((base) =>
      fromBase(slot, base, base.branch_id, `${carrier}-${base.id}`, carrier),
    );
  const base = versions.find((v) => v.id === slot.versionId);
  return target.branchIds.map((b) => fromBase(slot, base, b, `${carrier}-${b}`, carrier));
}

export type BidCost =
  | { status: "ok"; value: number }
  | { status: "uncovered"; reason: string }
  | { status: "failed"; reason: string };

const COVERAGE_GAPS = ["nenhuma praça", "sem tabela", "mais de uma praça", "mais de uma tabela"];

/** Custo do CT-e pela tabela do participante (mesmo cálculo da auditoria). */
export function bidCost(
  record: CteRecord,
  version: AuditVersion | AuditVersion[],
  ctx: AuditContext,
  label = "Participante",
): BidCost {
  const list = Array.isArray(version) ? version : [version];
  if (!list.length) return { status: "uncovered", reason: "sem tabela vigente" };
  // CNPJ fictício só para o motor ligar o CT-e à tabela do participante.
  const fake = "00000000000000";
  const audited = auditCte(
    record.source ? { ...record, source: { ...record.source, carrierCnpj: fake } } : record,
    {
      ...ctx,
      carriers: [{ id: list[0]!.carrier_id, cnpj: fake, legal_name: label, display_name: label }],
      versions: list,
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

/**
 * Agrupa os CT-es pela outra ponta da rota (destino na saída, origem na entrada). Com
 * `byBranch` (todas as filiais), a rota começa pela filial: "ES → SP".
 */
export function groupLanes(
  records: CteRecord[],
  ctx: Pick<AuditContext, "branches">,
  mode: LaneMode,
  byBranch = false,
): Lane[] {
  const lanes = new Map<string, Lane>();
  for (const r of records) {
    if (!r.source) continue;
    const { place, branch } = tariffRoute(ctx, r.source);
    const uf = place.state.trim().toUpperCase() || "?";
    const city = place.city.trim().toUpperCase() || "?";
    const own = mode === "uf" ? uf : `${uf}|${city}`;
    const key = byBranch ? `${branch?.id ?? "?"}>${own}` : own;
    const ownLabel = mode === "uf" ? uf : `${uf} · ${city}`;
    const lane = lanes.get(key) ?? {
      key,
      label: byBranch ? `${branch?.name ?? "filial"} → ${ownLabel}` : ownLabel,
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
  version: AuditVersion | AuditVersion[],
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
  sla: number;
};
export const DEFAULT_WEIGHTS: ScoreWeights = {
  custo: 50,
  prazo: 20,
  cobertura: 15,
  qualidade: 10,
  sla: 5,
};
export type ScoreInput = {
  comparable: number;
  coverage: number;
  /** Prazo médio pela tabela de prazos (dias úteis); null sem tabela de prazos. */
  leadTime: number | null;
  /** Nota de qualidade pelo histórico (0–10); null sem histórico. */
  quality: number | null;
  /** SLA de entregas no prazo (%); null quando não informado. */
  sla: number | null;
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
      sla: i.sla === null ? 5 : clamp(i.sla / 10),
    };
    const final =
      (Object.keys(weights) as (keyof ScoreWeights)[]).reduce((t, k) => t + n[k] * weights[k], 0) /
      sum;
    return { ...n, final: Math.round(final * 10) / 10 };
  });
}

/** Valores de um componente na tabela do participante (padrão e praças), para comparar. */
export function fieldRange(
  version: AuditVersion | AuditVersion[],
  field: string,
): { min: number; max: number } | null {
  const slots = (Array.isArray(version) ? version : [version]).flatMap((v) => [
    versionToForm(v).values,
    ...regionsFromVersion(v).map((r) => r.values),
  ]);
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
