import { useDeferredValue, useMemo, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Link } from "@tanstack/react-router";
import { Download, FileText, Plus, Trash2, Trophy } from "lucide-react";
import { useAuditData } from "./AuditData";
import { useAuditSession } from "./AuditSession";
import { SectionHead } from "./DashShell";
import { Num, fmtBrl, fmtInt } from "./DashCharts";
import type { CteRecord } from "./cte-detail-data";
import { listOverviewCtes } from "@/lib/cte-source.functions";
import { listSavingInitiatives, saveSavingInitiative } from "@/lib/saving.functions";
import { auditCte, tariffRoute, type AuditVersion } from "@/lib/cte-audit";
import { errorMessage } from "@/lib/audit-schemas";
import { currentVersions, versionNumber, versionToForm } from "@/lib/table-versions";
import { regionsFromVersion } from "@/lib/table-regions";
import { COMMERCIAL_FIELDS, fieldUnit, type WeightBand } from "@/lib/freight-rules";
import { buildXlsx } from "@/lib/xlsx";
import { leadTimesFromConfig, type LeadTimeEntry } from "@/lib/lead-times";
import { CURRENT_COLOR, cteLeadTime, leadStats, type BidReportScenario } from "@/lib/bid-report";
import { BidReportDialog, type BidReportBase } from "./BidReportDialog";
import { FeePicker } from "./FeePicker";
import { Help } from "./Help";
import { SCOPE_NAMES, feeLabel, type AdjustScope } from "@/lib/saving";
import {
  BID_MAX_SLOTS,
  BID_SLOT_KEYS,
  BID_SLOT_STYLE,
  DEFAULT_WEIGHTS,
  bidCost,
  comparable,
  emptySlot,
  fieldRange,
  groupLanes,
  inScenario,
  offerVersions,
  carrierTables,
  periodMonths,
  qualityFromHistory,
  scores,
  laneResult,
  slotResult,
  type BidSlot,
  type BidSlotKey,
  type Lane,
  type LaneMode,
  type ScoreWeights,
  type SlotResult,
} from "@/lib/bid";

/**
 * Aba BID: comparativo de frete entre até 6 transportadoras (tabelas cadastradas ou propostas
 * novas). Cada proposta é calculada com o mesmo motor da auditoria sobre os CT-es reais da
 * filial no período. O BID ainda não é gravado: falta a estrutura no banco (pedido ao Lovable).
 */

type Step = 1 | 2 | 3 | 4 | 5;
type Metric = "mes" | "cte" | "nf" | "kg";
type AllocMode = "rota" | "unica" | "manual";
type Round = { label: string; totals: Partial<Record<BidSlotKey, number>> };

const STEPS: { step: Step; name: string; hint: string }[] = [
  { step: 1, name: "Participantes", hint: `até ${BID_MAX_SLOTS} transportadoras` },
  { step: 2, name: "Cenário", hint: "CT-es reais e rotas" },
  { step: 3, name: "Comparativo", hint: "custo, cobertura e nota" },
  { step: 4, name: "Negociação", hint: "rodadas e alvos" },
  { step: 5, name: "Decisão", hint: "alocação das rotas" },
];
const KEYS: BidSlotKey[] = BID_SLOT_KEYS;
/** Valor do seletor de filial para usar todas as filiais. */
const ALL_BRANCHES = "*";
const WEIGHT_NAMES: Record<keyof ScoreWeights, string> = {
  custo: "Custo",
  prazo: "Prazo de entrega",
  cobertura: "Cobertura",
  qualidade: "Qualidade",
  sla: "SLA (entregas no prazo)",
};
/** Componentes mostrados na comparação lado a lado. */
const COMPARE_FIELDS = [
  "FRETE PESO (GATILHO)",
  "FRETE VALOR (% SOBRE $ NF)",
  "FRETE MÍNIMO",
  "GRIS (% SOBRE $ NF)",
  "GRIS MÍNIMO",
  "AD VALOREM (% SOBRE $ NF)",
  "PEDÁGIO",
  "DESPACHO (OU COLETA)",
  "TDE",
  "TDA",
  "TRT",
  "ADICIONAL DE FRETE - TAC (%)",
  "FATOR DE CUBAGEM",
].filter((f) => (COMMERCIAL_FIELDS as readonly string[]).includes(f));

const todayBr = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
/** Últimos 3 meses fechados. */
function defaultPeriod() {
  const [y, m] = todayBr().split("-").map(Number) as [number, number];
  const end = new Date(Date.UTC(y, m - 1, 0));
  const start = new Date(Date.UTC(y, m - 4, 1));
  return { from: start.toISOString().slice(0, 10), to: end.toISOString().slice(0, 10) };
}
const pct = (v: number, d = 1) =>
  `${v.toLocaleString("pt-BR", { minimumFractionDigits: d, maximumFractionDigits: d })}%`;
const dec = (v: number, d = 2) =>
  v.toLocaleString("pt-BR", { minimumFractionDigits: d, maximumFractionDigits: d });
const toNum = (v: string) => {
  const n = Number(v.trim().replace(",", "."));
  return v.trim() !== "" && Number.isFinite(n) ? n : null;
};
const dateBr = (iso: string) => iso.split("-").reverse().join("/");
const paid = (r: CteRecord) => (r.freight.status === "informed" ? r.freight.value : 0);
const nfOf = (r: CteRecord) => (r.merchandise.status === "informed" ? r.merchandise.value : 0);
const kgOf = (r: CteRecord) => r.source?.realWeightKg ?? 0;
const digits = (v: string | undefined) => (v ?? "").replace(/\D/g, "");

function download(name: string, rows: string[][], widths: number[]) {
  const bytes = buildXlsx("BID", rows, widths);
  const url = URL.createObjectURL(
    new Blob([bytes as BlobPart], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

function Panel({
  title,
  sub,
  actions,
  children,
  className = "",
}: {
  title: string;
  sub?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`panel ${className}`}>
      <div className="panel-head">
        <div>
          <div className="panel-title">{title}</div>
          {sub && <div className="panel-sub">{sub}</div>}
        </div>
        {actions}
      </div>
      <div className="panel-body">{children}</div>
    </div>
  );
}

function Seg<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="bid-seg" role="group" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Editor dos componentes e faixas da proposta (ou da simulação de uma cadastrada). */
function OfferEditor({
  slot,
  base,
  onChange,
}: {
  slot: BidSlot;
  base: AuditVersion | undefined;
  onChange: (patch: Partial<BidSlot>) => void;
}) {
  const form = useMemo(() => (base ? versionToForm(base) : null), [base]);
  const regions = base ? regionsFromVersion(base).length : 0;
  const bands: WeightBand[] = slot.bands ?? form?.bands.filter((b) => b.weight || b.value) ?? [];
  const setBand = (i: number, patch: Partial<WeightBand>) =>
    onChange({ bands: bands.map((b, j) => (j === i ? { ...b, ...patch } : b)) });
  return (
    <div className="bid-offer">
      <div className="bid-offer-grid">
        {COMMERCIAL_FIELDS.map((name) => {
          const baseValue = form?.values[name];
          const placeholder =
            baseValue && !baseValue.na && baseValue.value.trim()
              ? `${baseValue.value} (base)`
              : regions
                ? "por praça / não aplicável"
                : "não aplicável";
          return (
            <label key={name} className={name in slot.overrides ? "changed" : ""}>
              <span title={fieldUnit(name)}>{name}</span>
              <input
                type="number"
                min="0"
                step="0.0001"
                placeholder={placeholder}
                value={slot.overrides[name] ?? ""}
                onChange={(e) => {
                  const overrides = { ...slot.overrides };
                  if (e.target.value === "" && !(name in (slot.overrides ?? {}))) return;
                  if (e.target.value === "") delete overrides[name];
                  else overrides[name] = e.target.value;
                  onChange({ overrides });
                }}
              />
            </label>
          );
        })}
      </div>
      <div className="bid-bands">
        <span className="bid-label">Faixas de peso (até kg → R$)</span>
        {bands.map((b, i) => (
          <span key={i} className="bid-band">
            <input
              type="number"
              min="0"
              aria-label={`Peso até da faixa ${i + 1}`}
              value={b.weight}
              onChange={(e) => setBand(i, { weight: e.target.value })}
            />
            <input
              type="number"
              min="0"
              step="0.01"
              aria-label={`Valor da faixa ${i + 1}`}
              value={b.value}
              onChange={(e) => setBand(i, { value: e.target.value })}
            />
            <button
              type="button"
              className="bid-icon"
              aria-label={`Remover faixa ${i + 1}`}
              onClick={() => onChange({ bands: bands.filter((_, j) => j !== i) })}
            >
              <Trash2 aria-hidden="true" />
            </button>
          </span>
        ))}
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => onChange({ bands: [...bands, { weight: "", value: "" }] })}
        >
          ＋ Faixa
        </button>
        {slot.bands && (
          <button type="button" className="bid-link" onClick={() => onChange({ bands: null })}>
            Voltar às faixas da base
          </button>
        )}
      </div>
      <p className="bid-note">
        Valor digitado substitui o da base no padrão e em todas as praças; em branco mantém a base.
        O ajuste geral (%) vale para todos os valores, menos o fator de cubagem.
      </p>
    </div>
  );
}

export function BidWorkspace() {
  const { data, canWrite } = useAuditData();
  const queryClient = useQueryClient();
  const fetchInitiatives = useServerFn(listSavingInitiatives);
  const saveInitiative = useServerFn(saveSavingInitiative);
  const { user } = useAuditSession();
  const fetchCtes = useServerFn(listOverviewCtes);
  const [step, setStep] = useState<Step>(1);
  const [period, setPeriod] = useState(defaultPeriod);
  const [branchId, setBranchId] = useState("");
  const [leg, setLeg] = useState<"todos" | "saída" | "entrada">("todos");
  const [historyCarrier, setHistoryCarrier] = useState("");
  const [laneMode, setLaneMode] = useState<LaneMode>("uf");
  const [slots, setSlots] = useState<BidSlot[]>(() => [
    emptySlot("p1", "cadastrada"),
    emptySlot("p2", "proposta"),
  ]);
  const [weights, setWeights] = useState<ScoreWeights>(DEFAULT_WEIGHTS);
  const [metric, setMetric] = useState<Metric>("mes");
  const [rounds, setRounds] = useState<Round[]>([]);
  const [allocMode, setAllocMode] = useState<AllocMode>("rota");
  const [single, setSingle] = useState<BidSlotKey>("p1");
  const [manual, setManual] = useState<Record<string, BidSlotKey | "atual">>({});
  const [counterKey, setCounterKey] = useState<BidSlotKey | "">("");
  const [curveLane, setCurveLane] = useState("");
  const [report, setReport] = useState<BidReportBase | null>(null);
  /** Participante com a janela de taxas do reajuste não linear aberta. */
  const [feeSlot, setFeeSlot] = useState<BidSlotKey | null>(null);

  // Filial do cenário ou todas as filiais (negociação de reajuste que vale para a rede toda).
  const allBranches = branchId === ALL_BRANCHES;
  const branch = allBranches ? undefined : data.branches.find((b) => b.id === branchId);
  const hasBase = allBranches || Boolean(branch);
  const branchLabel = allBranches ? "Todas as filiais" : (branch?.name ?? "");
  const today = todayBr();
  const enabled = Boolean(user) && data.roles.length > 0 && hasBase;
  // Iniciativas de saving: a negociação de reajuste simulada aqui é registrada no Saving.
  const initiatives = useQuery({
    queryKey: ["saving-initiatives", user?.id],
    queryFn: () => fetchInitiatives(),
    enabled: Boolean(user) && data.roles.length > 0,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
  const initiativesAvailable = initiatives.data?.available ?? false;
  const [negotiation, setNegotiation] = useState<{
    pedido: BidSlotKey | "";
    negociado: BidSlotKey | "";
    start: string;
  }>({ pedido: "", negociado: "", start: todayBr() });
  const [negotiationMsg, setNegotiationMsg] = useState<{ tone: string; text: string } | null>(null);
  const [registering, setRegistering] = useState(false);
  const query = useQuery({
    queryKey: [
      "bid-ctes",
      period.from,
      period.to,
      allBranches ? ALL_BRANCHES : (branch?.cnpj ?? ""),
    ],
    queryFn: () =>
      fetchCtes({ data: { from: period.from, to: period.to, branchCnpj: branch?.cnpj } }),
    enabled,
    staleTime: 10 * 60_000,
    refetchOnWindowFocus: false,
    retry: false,
  });

  const versions = useMemo(() => currentVersions(data.versions), [data.versions]);
  const carrierName = (id: string) => {
    const c = data.carriers.find((x) => x.id === id);
    return c ? c.display_name || c.legal_name : "";
  };
  const versionLabel = (v: AuditVersion) => {
    const b = data.branches.find((x) => x.id === v.branch_id)?.name ?? "filial";
    const sq = v.square_id ? (data.squares.find((s) => s.id === v.square_id)?.name ?? "praça") : "";
    const regions = regionsFromVersion(v).length;
    return `${b}${sq ? ` · ${sq}` : regions ? ` · ${regions} praça(s)` : ""} · v${versionNumber(data.versions, v.id)} · ${dateBr(v.valid_from)}${v.valid_until ? ` a ${dateBr(v.valid_until)}` : ""}`;
  };

  // Cenário: CT-es reais da filial (ou de todas) no período, com os dados que o motor precisa.
  const scenario = useMemo(() => {
    if (!hasBase) return [];
    return (query.data?.records ?? []).filter((r) => {
      if (!inScenario(r) || !r.source) return false;
      const route = tariffRoute(data, r.source);
      if (!route.branch || (branch && route.branch.id !== branch.id)) return false;
      if (leg !== "todos" && route.leg !== leg) return false;
      if (historyCarrier) {
        const c = data.carriers.find((x) => x.id === historyCarrier);
        if (!c || digits(c.cnpj) !== digits(r.source.carrierCnpj)) return false;
      }
      return true;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query.data, branch, allBranches, data, leg, historyCarrier]);
  const liveLanes = useMemo(
    () => groupLanes(scenario, data, laneMode, allBranches),
    [scenario, data, laneMode, allBranches],
  );
  const months = periodMonths(period.from, period.to);
  const paidTotal = scenario.reduce((t, r) => t + paid(r), 0);
  const history = useMemo(() => scenario.map((r) => auditCte(r, data)), [scenario, data]);

  const slotName = (s: BidSlot) =>
    s.kind === "cadastrada" ? carrierName(s.carrierId) || "Cadastrada" : s.name || "Proposta";
  const ready = (s: BidSlot) =>
    s.kind === "cadastrada"
      ? Boolean(s.carrierId && (allBranches || s.versionId))
      : Boolean(
          s.name.trim() &&
          (s.versionId || Object.keys(s.overrides).length || (s.bands && s.bands.length)),
        );
  const offers = useMemo(
    () =>
      slots.map((s) => ({
        slot: s,
        version:
          ready(s) && hasBase
            ? offerVersions(
                s,
                data.versions,
                branch
                  ? { branchId: branch.id }
                  : { branchIds: data.branches.map((b) => b.id), day: today },
              )
            : null,
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [slots, data.versions, branch, allBranches, today],
  );
  // O cálculo roda sobre cópias adiadas (a tela não trava ao digitar). Tudo o que é desenhado com
  // os resultados usa essas mesmas cópias: rotas e participantes do resultado sempre batem.
  const deferredOffers = useDeferredValue(offers);
  const lanes = useDeferredValue(liveLanes);
  const results = useMemo(
    () =>
      deferredOffers.map((o) =>
        o.version ? slotResult(lanes, o.version, data, slotName(o.slot)) : null,
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [deferredOffers, lanes, data],
  );
  const calculating = deferredOffers !== offers || lanes !== liveLanes;

  // Prazo médio pela tabela de prazos (guia 8) da tabela cadastrada escolhida. Com o cenário
  // carregado, é a média dos prazos dos destinos dos CT-es; antes dele, a média da tabela.
  // Sem tabela de prazos (ou proposta nova), fica em branco.
  const leadKey = slots
    .map((s) => `${s.key}:${s.kind}:${s.carrierId}:${s.versionId}:${allBranches}`)
    .join("|");
  /** Tabelas cuja guia 8 dá o prazo do participante (só cadastradas). */
  const leadTables = (s: BidSlot): AuditVersion[] => {
    if (s.kind !== "cadastrada" || !s.carrierId) return [];
    if (allBranches) return carrierTables(data.versions, s.carrierId, today);
    const v = data.versions.find((x) => x.id === s.versionId);
    return v ? [v] : [];
  };
  /** Prazo do CT-e pela guia 8 da tabela do participante na filial do CT-e. */
  const leadOfCte = (r: CteRecord, tables: AuditVersion[]) => {
    const own =
      tables.length === 1
        ? tables[0]
        : r.source
          ? tables.find((t) => t.branch_id === tariffRoute(data, r.source!).branch?.id)
          : undefined;
    return own ? cteLeadTime(r, leadTimesFromConfig(own.configuration), data) : null;
  };
  const slotLead = useMemo(() => {
    const out = new Map<BidSlotKey, { avg: number; known: number; byCte: boolean } | null>();
    for (const s of slots) {
      const tables = leadTables(s);
      const all = tables.flatMap((t) => leadTimesFromConfig(t.configuration));
      if (!all.length) {
        out.set(s.key, null);
        continue;
      }
      const values = scenario.length
        ? scenario.map((r) => leadOfCte(r, tables)).filter((d): d is number => d !== null)
        : all.map((e) => e.days);
      out.set(
        s.key,
        values.length
          ? {
              avg: values.reduce((t, d) => t + d, 0) / values.length,
              known: values.length,
              byCte: scenario.length > 0,
            }
          : null,
      );
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leadKey, scenario, data]);
  const leadText = (key: BidSlotKey) => {
    const l = slotLead.get(key);
    return l ? `${dec(l.avg, 1)} dias` : "—";
  };

  const quality = slots.map((s) => {
    if (s.kind !== "cadastrada" || !s.carrierId) return null;
    const c = data.carriers.find((x) => x.id === s.carrierId);
    return c
      ? qualityFromHistory(history.filter((r) => digits(r.source?.carrierCnpj) === digits(c.cnpj)))
      : null;
  });
  const active = deferredOffers
    .map((o, i) => ({
      slot: o.slot,
      result: results[i],
      version: o.version,
      i: slots.findIndex((s) => s.key === o.slot.key),
    }))
    .filter((x): x is { slot: BidSlot; result: SlotResult; version: AuditVersion[]; i: number } =>
      Boolean(x.result && x.version),
    );
  const noteOf = (x: (typeof active)[number]) => ({
    comparable: comparable(x.result),
    coverage: scenario.length ? x.result.covered / scenario.length : 0,
    leadTime: slotLead.get(x.slot.key)?.avg ?? null,
    quality: quality[x.i]?.note ?? null,
    sla: toNum(x.slot.sla),
  });
  const notes = scores(active.map(noteOf), weights);
  const best = active.length
    ? active.reduce((b, x) => (comparable(x.result) < comparable(b.result) ? x : b))
    : null;
  const leader = active.length
    ? active[notes.reduce((b, n, i) => (n.final > notes[b]!.final ? i : b), 0)]
    : null;
  const monthly = (v: number) => v / months;

  const updateSlot = (key: BidSlotKey, patch: Partial<BidSlot>) =>
    setSlots((list) => list.map((s) => (s.key === key ? { ...s, ...patch } : s)));
  const addSlot = () => {
    const key = KEYS.find((k) => !slots.some((s) => s.key === k));
    if (key) setSlots((list) => [...list, emptySlot(key, "proposta")]);
  };

  // Melhor por rota (entre os participantes), comparando o total comparável da rota.
  const laneBest = (lane: Lane) => {
    let bestKey: BidSlotKey | null = null;
    let bestValue = Infinity;
    for (const x of active) {
      const r = x.result.lanes[lane.key];
      if (!r || r.covered === 0) continue;
      const v = comparable(r);
      if (v < bestValue) {
        bestValue = v;
        bestKey = x.slot.key;
      }
    }
    return { key: bestKey, value: bestValue };
  };
  const lanePaid = (lane: Lane) => lane.records.reduce((t, r) => t + paid(r), 0);

  const allocation = lanes.map((lane) => {
    const paidLane = lanePaid(lane);
    let key: BidSlotKey | "atual" =
      allocMode === "unica"
        ? single
        : allocMode === "manual"
          ? (manual[lane.key] ?? laneBest(lane).key ?? "atual")
          : (laneBest(lane).key ?? "atual");
    const r =
      key === "atual" ? null : active.find((x) => x.slot.key === key)?.result.lanes[lane.key];
    if (key !== "atual" && (!r || r.covered === 0)) key = "atual";
    const cost = key === "atual" || !r ? paidLane : comparable(r);
    return { lane, key, cost, paid: paidLane };
  });
  const allocTotal = allocation.reduce((t, a) => t + a.cost, 0);
  /** Custo pela melhor de cada rota (rota sem cobertura fica com o pago hoje). */
  const bestByLane = lanes.reduce((t, l) => {
    const b = laneBest(l);
    return t + (b.key ? b.value : lanePaid(l));
  }, 0);
  /** Diferença positiva (pago hoje − novo custo) é economia; negativa é aumento. */
  const gainWord = (diff: number) => (diff >= 0 ? "Economia" : "Aumento");

  // Análise para aprovação: monta os cenários (pago hoje, propostas e decisão) sob demanda.
  const openReport = () => {
    if (!hasBase || !scenario.length || !active.length) return;
    const index = new Map(scenario.map((r, i) => [r, i]));
    // Prazo atual: lista de prazos da tabela vigente da transportadora que levou o CT-e, na
    // filial do CT-e.
    const listOf = new Map<string, LeadTimeEntry[]>();
    const currentList = (r: CteRecord) => {
      const cnpj = digits(r.source?.carrierCnpj);
      const branchOf = r.source ? tariffRoute(data, r.source).branch?.id : undefined;
      const key = `${cnpj}|${branchOf ?? ""}`;
      if (!listOf.has(key)) {
        const carrier = data.carriers.find((c) => digits(c.cnpj) === cnpj);
        const own = carrier ? versions.filter((v) => v.carrier_id === carrier.id) : [];
        const v = own.find((x) => x.branch_id === branchOf) ?? own[0];
        listOf.set(key, v ? leadTimesFromConfig(v.configuration) : []);
      }
      return listOf.get(key)!;
    };
    const currentLeads = scenario.map((r) => cteLeadTime(r, currentList(r), data));
    // Prazo do participante: guia 8 da tabela cadastrada (na filial do CT-e); sem ela, em branco.
    const slotLeads = new Map(
      active.map((x) => {
        const tables = leadTables(x.slot);
        const has = tables.some((t) => leadTimesFromConfig(t.configuration).length);
        const days = scenario.map((r) => (has ? leadOfCte(r, tables) : null));
        const source = has ? "tabela (guia 8)" : "sem tabela de prazos";
        return [x.slot.key, { days, source }];
      }),
    );
    const laneAvg = (lane: Lane, days: (number | null)[]) => {
      const known = lane.records
        .map((r) => days[index.get(r)!])
        .filter((d): d is number => d !== null);
      return known.length ? known.reduce((t, d) => t + d, 0) / known.length : null;
    };
    const nameOfKey = (key: BidSlotKey | "atual") =>
      key === "atual" ? "Mantém hoje" : slotName(active.find((x) => x.slot.key === key)!.slot);
    const keys = new Set(allocation.map((a) => a.key));
    const single = keys.size === 1 && !keys.has("atual") ? [...keys][0] : null;
    const decisionDays = scenario.map((r, i) => {
      const a = allocation.find((x) => x.lane.records.includes(r));
      return !a || a.key === "atual" ? currentLeads[i]! : (slotLeads.get(a.key)?.days[i] ?? null);
    });
    const adjust = (s: BidSlot) =>
      !toNum(s.adjustPct)
        ? "sem ajuste"
        : s.adjustScope === "nao_linear"
          ? `ajuste ${s.adjustPct}% não linear (${s.adjustFees.map(feeLabel).join(", ")})`
          : `ajuste ${s.adjustPct}% linear`;
    const slaOf = (s: BidSlot) => (toNum(s.sla) !== null ? ` · SLA ${s.sla}%` : "");
    const scenarios: BidReportScenario[] = [
      {
        id: "atual",
        name: "Hoje",
        sub: "pago nos CT-es",
        color: CURRENT_COLOR,
        cost: paidTotal,
        covered: scenario.length,
        current: true,
        lead: leadStats(currentLeads, currentLeads),
        leadSource: "tabela atual (guia 8)",
      },
      ...active.map((x) => ({
        id: x.slot.key,
        name: slotName(x.slot),
        sub:
          x.slot.kind === "cadastrada"
            ? `cadastrada · ${adjust(x.slot)}${slaOf(x.slot)}`
            : `proposta · ${adjust(x.slot)}${slaOf(x.slot)}`,
        color: BID_SLOT_STYLE[x.slot.key].color,
        hatch: BID_SLOT_STYLE[x.slot.key].hatch,
        cost: comparable(x.result),
        covered: x.result.covered,
        chosen: single === x.slot.key,
        lead: leadStats(currentLeads, slotLeads.get(x.slot.key)!.days),
        leadSource: slotLeads.get(x.slot.key)!.source,
      })),
    ];
    if (!single)
      scenarios.push({
        id: "decisao",
        name: [...keys].map(nameOfKey).join(" + "),
        sub: allocMode === "manual" ? "alocação manual" : "melhor por rota",
        color: "#3DAE2B",
        cost: allocTotal,
        covered: scenario.length,
        chosen: true,
        lead: leadStats(currentLeads, decisionDays),
        leadSource: "conforme a alocação",
      });
    const monthsPaid = new Map<string, number>();
    for (const r of scenario) {
      const m = r.source!.issuedOn!.slice(0, 7);
      monthsPaid.set(m, (monthsPaid.get(m) ?? 0) + paid(r));
    }
    const sameCarrier =
      active.length > 0 &&
      active.every(
        (x) => x.slot.kind === "cadastrada" && x.slot.carrierId === active[0]!.slot.carrierId,
      );
    setReport({
      suggestedKind: sameCarrier ? "reajuste" : "bid",
      suggestedHeading: sameCarrier
        ? `${carrierName(active[0]!.slot.carrierId)} · ${branchLabel}`
        : `${branchLabel}${leg !== "todos" ? ` · ${leg}` : ""}`,
      branch: branchLabel,
      from: period.from,
      to: period.to,
      months,
      generatedAt: new Date(),
      ctes: scenario.length,
      nf: scenario.reduce((t, r) => t + nfOf(r), 0),
      kg: scenario.reduce((t, r) => t + kgOf(r), 0),
      laneLabel: laneMode === "uf" ? "UF de destino" : "Cidade de destino",
      scenarios,
      lanes: allocation.map((a) => ({
        label: a.lane.label,
        ctes: a.lane.records.length,
        nf: a.lane.records.reduce((t, r) => t + nfOf(r), 0),
        chosen: nameOfKey(a.key),
        cells: Object.fromEntries([
          ["atual", { cost: a.paid, lead: laneAvg(a.lane, currentLeads) }],
          ...active.map((x) => {
            const r = laneResult(x.result, a.lane.key);
            return [
              x.slot.key,
              {
                cost: r.covered ? comparable(r) : null,
                lead: laneAvg(a.lane, slotLeads.get(x.slot.key)!.days),
              },
            ];
          }),
          ["decisao", { cost: a.cost, lead: laneAvg(a.lane, decisionDays) }],
        ]),
      })),
      history: [...monthsPaid.entries()].sort().map(([month, v]) => ({ month, paid: v })),
      rounds,
      allocation:
        allocMode === "unica"
          ? `vencedora única (${nameOfKey(single ?? "atual")})`
          : allocMode === "manual"
            ? "rota a rota, escolhida manualmente"
            : "a proposta mais barata em cada rota",
    });
  };

  const exportComparison = () => {
    const header = [
      "Rota",
      "CT-es no período",
      "Pago hoje (R$/mês)",
      ...active.flatMap((x) => [
        `${slotName(x.slot)} (R$/mês)`,
        `${slotName(x.slot)} · CT-es atendidos`,
      ]),
      "Melhor",
    ];
    const rows = lanes.map((lane) => {
      const b = laneBest(lane);
      return [
        lane.label,
        String(lane.records.length),
        dec(monthly(lanePaid(lane))),
        ...active.flatMap((x) => {
          const r = laneResult(x.result, lane.key);
          return [r.covered ? dec(monthly(comparable(r))) : "sem cobertura", String(r.covered)];
        }),
        b.key ? slotName(active.find((x) => x.slot.key === b.key)!.slot) : "",
      ];
    });
    download(
      `bid_${allBranches ? "todas-filiais" : (branch?.name ?? "filial")}_${period.from}_a_${period.to}.xlsx`,
      [header, ...rows],
      [26, 12, 16, ...active.flatMap(() => [20, 14]), 24],
    );
  };

  const status = !user
    ? "Entre para usar o BID."
    : !data.roles.length
      ? "Acesso pendente de autorização do administrador."
      : !hasBase
        ? "Escolha a filial de origem (ou todas as filiais) no cenário."
        : query.isFetching
          ? "Buscando os CT-es do período…"
          : query.error
            ? errorMessage(query.error)
            : query.data
              ? `${fmtInt(scenario.length)} CT-e(s) no cenário · ${dateBr(period.from)} a ${dateBr(period.to)}${query.data.truncated ? " (limite de 20.000 atingido: reduza o período)" : ""}`
              : "";

  /* ------------------------------ Etapa 1 ------------------------------ */
  const stepParticipants = (
    <>
      <div className="bid-slots">
        {slots.map((s, i) => {
          const carrierVersions = versions.filter((v) => v.carrier_id === s.carrierId);
          const base = data.versions.find((v) => v.id === s.versionId);
          const q = quality[i];
          return (
            <div key={s.key} className={`panel bid-slot bid-${s.key}`}>
              <div className="bid-slot-top">
                <b>
                  <i className="bid-dot" aria-hidden="true" />
                  Participante {i + 1}
                </b>
                <Seg
                  label={`Tipo do participante ${i + 1}`}
                  value={s.kind}
                  options={[
                    { value: "cadastrada", label: "Cadastrada" },
                    { value: "proposta", label: "Proposta nova" },
                  ]}
                  onChange={(kind) => updateSlot(s.key, { ...emptySlot(s.key, kind) })}
                />
                {slots.length > 1 && (
                  <button
                    type="button"
                    className="bid-icon"
                    aria-label={`Remover participante ${i + 1}`}
                    onClick={() => setSlots((list) => list.filter((x) => x.key !== s.key))}
                  >
                    <Trash2 aria-hidden="true" />
                  </button>
                )}
              </div>
              {s.kind === "cadastrada" ? (
                <>
                  <label className="bid-field">
                    <span>
                      Transportadora cadastrada
                      <Help text="Transportadora já cadastrada, com tabela em Tabelas de Frete. Para quem ainda não tem tabela, use Proposta nova." />
                    </span>
                    <select
                      value={s.carrierId}
                      onChange={(e) => {
                        const carrierId = e.target.value;
                        const own = versions.filter((v) => v.carrier_id === carrierId);
                        const pick = own.find((v) => v.branch_id === branchId) ?? own[0];
                        updateSlot(s.key, { carrierId, versionId: pick?.id ?? "" });
                      }}
                    >
                      <option value="">Escolha…</option>
                      {data.carriers.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.display_name || c.legal_name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="bid-field">
                    <span>
                      Tabela
                      <Help text="Versão da tabela usada no cálculo. Em Todas as filiais, cada CT-e usa a tabela vigente da filial dele." />
                    </span>
                    {allBranches ? (
                      <select
                        disabled
                        title="Em todas as filiais, cada CT-e usa a tabela vigente da transportadora na filial dele."
                      >
                        <option>
                          {s.carrierId
                            ? `Todas as tabelas vigentes (${carrierTables(data.versions, s.carrierId, today).length})`
                            : "Todas as tabelas vigentes"}
                        </option>
                      </select>
                    ) : (
                      <select
                        value={s.versionId}
                        disabled={!s.carrierId}
                        onChange={(e) => updateSlot(s.key, { versionId: e.target.value })}
                      >
                        {!carrierVersions.length && <option value="">Sem tabela cadastrada</option>}
                        {carrierVersions.map((v) => (
                          <option key={v.id} value={v.id}>
                            {versionLabel(v)}
                          </option>
                        ))}
                      </select>
                    )}
                  </label>
                  {s.carrierId && (
                    <div className="bid-info">
                      <span>
                        Qualidade no histórico
                        <b>
                          {q
                            ? `${dec(q.note, 1)} · ${fmtInt(q.audited)} CT-e(s) auditados`
                            : "sem CT-es auditados no cenário"}
                        </b>
                      </span>
                    </div>
                  )}
                </>
              ) : (
                <>
                  <div className="bid-row">
                    <label className="bid-field">
                      <span>
                        Razão social
                        <Help text="Nome da transportadora da proposta." />
                      </span>
                      <input
                        value={s.name}
                        maxLength={200}
                        onChange={(e) => updateSlot(s.key, { name: e.target.value })}
                      />
                    </label>
                    <label className="bid-field">
                      <span>
                        CNPJ (opcional)
                        <Help text="Identifica a transportadora quando ela for cadastrada depois." />
                      </span>
                      <input
                        value={s.cnpj}
                        maxLength={18}
                        inputMode="numeric"
                        onChange={(e) => updateSlot(s.key, { cnpj: e.target.value })}
                      />
                    </label>
                  </div>
                  <label className="bid-field">
                    <span>
                      Estrutura base (praças, regras e valores)
                      <Help text="Tabela cadastrada copiada como ponto de partida da proposta: praças, regras e valores. Ajuste os valores abaixo." />
                    </span>
                    <select
                      value={s.versionId}
                      onChange={(e) => updateSlot(s.key, { versionId: e.target.value })}
                    >
                      <option value="">Sem base: atende todos os destinos</option>
                      {versions.map((v) => (
                        <option key={v.id} value={v.id}>
                          {carrierName(v.carrier_id)} · {versionLabel(v)}
                        </option>
                      ))}
                    </select>
                  </label>
                </>
              )}
              <div className="bid-row bid-row-2">
                <label className="bid-field">
                  <span>
                    Ajuste geral (%)
                    <Help text="Reajuste (ou desconto) aplicado sobre a tabela para simular a oferta. Ex.: 5 para +5%, -8 para -8%." />
                  </span>
                  <input
                    type="number"
                    step="0.1"
                    placeholder="ex.: -8"
                    value={s.adjustPct}
                    onChange={(e) => updateSlot(s.key, { adjustPct: e.target.value })}
                  />
                </label>
                <div className="bid-field">
                  <label className="bid-field">
                    <span>
                      Tipo de reajuste
                      <Help text="Linear: o ajuste vale para todas as taxas. Não linear: só para as taxas escolhidas." />
                    </span>
                    <select
                      value={s.adjustScope}
                      onChange={(e) => {
                        const next = e.target.value as AdjustScope;
                        updateSlot(s.key, { adjustScope: next });
                        if (next === "nao_linear") setFeeSlot(s.key);
                      }}
                    >
                      <option value="linear">{SCOPE_NAMES.linear}</option>
                      <option value="nao_linear">Reajuste não linear</option>
                    </select>
                  </label>
                  {s.adjustScope === "nao_linear" && (
                    <div className="sav-fees-sum">
                      <span>
                        {s.adjustFees.length
                          ? `${s.adjustFees.length} taxa(s): ${s.adjustFees.map(feeLabel).join(", ")}`
                          : "Nenhuma taxa marcada"}
                      </span>
                      <button className="link" type="button" onClick={() => setFeeSlot(s.key)}>
                        Escolher taxas
                      </button>
                    </div>
                  )}
                </div>
              </div>
              <div className="bid-row bid-row-2">
                <label className="bid-field">
                  <span>
                    Prazo médio (dias)
                    <Help text="Calculado pela tabela de prazos (guia 8) nos destinos dos CT-es do cenário. Sem tabela de prazos, fica em branco." />
                  </span>
                  <input
                    readOnly
                    tabIndex={-1}
                    className="bid-readonly"
                    value={slotLead.get(s.key) ? dec(slotLead.get(s.key)!.avg, 1) : ""}
                    placeholder={s.kind === "cadastrada" && s.versionId ? "sem tabela" : ""}
                    title={
                      slotLead.get(s.key)?.byCte
                        ? `Média dos prazos da guia 8 nos destinos de ${fmtInt(slotLead.get(s.key)!.known)} CT-e(s) do cenário`
                        : slotLead.get(s.key)
                          ? "Média da tabela de prazos (guia 8). Com a filial escolhida, passa a ser a média nos destinos dos CT-es."
                          : "Calculado pela tabela de prazos (guia 8) da tabela cadastrada. Sem tabela de prazos, fica em branco."
                    }
                  />
                </label>
                <label className="bid-field">
                  <span>
                    SLA (% no prazo)
                    <Help text="Opcional. Percentual de entregas no prazo informado ou acordado. Entra na nota com o peso de SLA." />
                  </span>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="0.1"
                    placeholder="opcional"
                    title="Percentual de entregas no prazo acordado com a transportadora (opcional)"
                    value={s.sla}
                    onChange={(e) => updateSlot(s.key, { sla: e.target.value })}
                  />
                </label>
              </div>
              <details className="bid-details" open={s.kind === "proposta" && !s.versionId}>
                <summary>
                  {s.kind === "proposta"
                    ? "Componentes e faixas da proposta"
                    : "Simular outra condição (opcional)"}
                  {Object.keys(s.overrides).length > 0 &&
                    ` · ${Object.keys(s.overrides).length} alterado(s)`}
                </summary>
                <OfferEditor slot={s} base={base} onChange={(patch) => updateSlot(s.key, patch)} />
              </details>
              {!ready(s) && (
                <p className="bid-note">
                  {s.kind === "cadastrada"
                    ? "Escolha a transportadora e a tabela."
                    : "Informe a razão social e a estrutura base ou os componentes."}
                </p>
              )}
            </div>
          );
        })}
        {slots.length < BID_MAX_SLOTS && (
          <button type="button" className="panel bid-slot-add" onClick={addSlot}>
            <Plus aria-hidden="true" />
            <b>Adicionar participante</b>
            <span>até {BID_MAX_SLOTS} por BID</span>
          </button>
        )}
      </div>
      <p className="bid-note">
        Cadastrada: usa uma tabela do cadastro (regras, praças e listas de TDA/TDE/TRT). Proposta:
        transportadora ainda não cadastrada ou tabela nova; copie a estrutura de uma tabela
        cadastrada e altere os valores, ou preencha os componentes. Campo em branco é não aplicável.
      </p>
    </>
  );

  /* ------------------------------ Etapa 2 ------------------------------ */
  const stepScenario = (
    <>
      <Panel
        title="Base de comparação"
        sub="As tabelas são calculadas sobre os CT-es reais da filial no período"
      >
        <div className="bid-filters">
          <label className="bid-field">
            <span>
              Filial de origem
              <Help text="Filial cujos CT-es formam o cenário. Todas as filiais usa os CT-es de todas, cada um pela tabela da sua filial." />
            </span>
            <select value={branchId} onChange={(e) => setBranchId(e.target.value)}>
              <option value="">Escolha…</option>
              <option value={ALL_BRANCHES}>Todas as filiais</option>
              {data.branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
          <label className="bid-field">
            <span>
              De
              <Help text="Primeiro dia de emissão dos CT-es do cenário." />
            </span>
            <input
              type="date"
              value={period.from}
              max={period.to}
              onChange={(e) => setPeriod((p) => ({ ...p, from: e.target.value }))}
            />
          </label>
          <label className="bid-field">
            <span>
              Até
              <Help text="Último dia de emissão dos CT-es do cenário." />
            </span>
            <input
              type="date"
              value={period.to}
              min={period.from}
              onChange={(e) => setPeriod((p) => ({ ...p, to: e.target.value }))}
            />
          </label>
          <label className="bid-field">
            <span>
              Sentido
              <Help text="Saída: CT-es de distribuição a partir da filial. Entrada: coletas que chegam à filial." />
            </span>
            <select value={leg} onChange={(e) => setLeg(e.target.value as typeof leg)}>
              <option value="todos">Saída e entrada</option>
              <option value="saída">Saída (distribuição)</option>
              <option value="entrada">Entrada (coleta)</option>
            </select>
          </label>
          <label className="bid-field">
            <span>
              Embarques de
              <Help text="Usa só os CT-es emitidos por esta transportadora (ou de todas)." />
            </span>
            <select value={historyCarrier} onChange={(e) => setHistoryCarrier(e.target.value)}>
              <option value="">Todas as transportadoras</option>
              {data.carriers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.display_name || c.legal_name}
                </option>
              ))}
            </select>
          </label>
          <label className="bid-field">
            <span>
              Agrupar rotas por
              <Help text="Como as rotas são agrupadas no comparativo: por UF de destino ou por UF e cidade." />
            </span>
            <select value={laneMode} onChange={(e) => setLaneMode(e.target.value as LaneMode)}>
              <option value="uf">UF</option>
              <option value="cidade">UF e cidade</option>
            </select>
          </label>
        </div>
        <p className="bid-status" role="status">
          {status}
        </p>
        {scenario.length > 0 && (
          <div className="bid-summary">
            <span>
              CT-es no período<b>{fmtInt(scenario.length)}</b>
            </span>
            <span>
              Média mensal<b>{fmtInt(scenario.length / months)}</b>
            </span>
            <span>
              Rotas<b>{fmtInt(lanes.length)}</b>
            </span>
            <span>
              Peso médio
              <b>{fmtInt(scenario.reduce((t, r) => t + kgOf(r), 0) / scenario.length)} kg</b>
            </span>
            <span>
              NF média<b>{fmtBrl(scenario.reduce((t, r) => t + nfOf(r), 0) / scenario.length)}</b>
            </span>
            <span>
              Pago hoje<b>{fmtBrl(monthly(paidTotal))}/mês</b>
            </span>
          </div>
        )}
      </Panel>
      {lanes.length > 0 && (
        <Panel
          title="Rotas do cenário"
          sub="Outra ponta da rota: destino na saída, origem na entrada"
        >
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Rota</th>
                  <th className="num">CT-es/mês</th>
                  <th className="num">Peso médio</th>
                  <th className="num">NF média</th>
                  <th className="num">Pago hoje/mês</th>
                </tr>
              </thead>
              <tbody>
                {lanes.slice(0, 60).map((l) => (
                  <tr key={l.key}>
                    <td>{l.label}</td>
                    <td className="num">{dec(l.records.length / months, 1)}</td>
                    <td className="num">
                      {fmtInt(l.records.reduce((t, r) => t + kgOf(r), 0) / l.records.length)} kg
                    </td>
                    <td className="num">
                      {fmtBrl(l.records.reduce((t, r) => t + nfOf(r), 0) / l.records.length)}
                    </td>
                    <td className="num">{fmtBrl(monthly(lanePaid(l)))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {lanes.length > 60 && (
            <p className="bid-note">Mostrando as 60 rotas com mais CT-es de {lanes.length}.</p>
          )}
        </Panel>
      )}
      <p className="bid-note">
        Entram no cenário os CT-es com frete, valor da mercadoria, peso e data informados. Cada
        participante é calculado com o mesmo motor da auditoria (regras, praças, listas de
        TDA/TDE/TRT, TAC por último e ICMS do CT-e). A referência é o valor pago hoje nos mesmos
        CT-es.
      </p>
    </>
  );

  /* ------------------------------ Etapa 3 ------------------------------ */
  const metricValue = (r: { cost: number; paidGap: number; covered: number }, lane: Lane) => {
    const total = r.cost + r.paidGap;
    const nf = lane.records.reduce((t, x) => t + nfOf(x), 0);
    const kg = lane.records.reduce((t, x) => t + kgOf(x), 0);
    return metric === "mes"
      ? total / months
      : metric === "cte"
        ? total / lane.records.length
        : metric === "nf"
          ? (total / (nf || 1)) * 100
          : total / (kg || 1);
  };
  const metricFmt = (v: number) =>
    metric === "nf" ? pct(v, 2) : metric === "kg" ? `R$ ${dec(v)}` : fmtBrl(v);

  const noData = !scenario.length || !active.length;
  const emptyNote = !hasBase
    ? "Escolha a filial (ou todas as filiais) no cenário (etapa 2)."
    : !scenario.length
      ? status || "Sem CT-es no cenário."
      : "Complete ao menos um participante (etapa 1).";

  const curveKey = curveLane || lanes[0]?.key || "";
  const curve = useMemo(() => {
    const lane = lanes.find((l) => l.key === curveKey);
    if (!lane || !active.length) return null;
    // CT-e típico da rota (NF mediana), variando só o peso.
    const sorted = [...lane.records].sort((a, b) => nfOf(a) - nfOf(b));
    const sample = sorted[Math.floor(sorted.length / 2)]!;
    const weightsKg = Array.from({ length: 26 }, (_, i) => Math.max(5, i * 20));
    return {
      lane,
      sample,
      series: active.map((x) => ({
        key: x.slot.key,
        name: slotName(x.slot),
        points: weightsKg.map((w) => {
          const rec = {
            ...sample,
            source: { ...sample.source!, realWeightKg: w, cubicMeters: null, cubedWeightKg: null },
          } as CteRecord;
          const c = bidCost(rec, x.version, data);
          return c.status === "ok" ? ([w, c.value] as const) : null;
        }),
      })),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [curveKey, lanes, deferredOffers, data]);

  const stepComparison = noData ? (
    <div className="panel">
      <div className="panel-body empty">{emptyNote}</div>
    </div>
  ) : (
    <>
      {best && (
        <div className="panel bid-verdict">
          <span className="bid-trophy" aria-hidden="true">
            <Trophy />
          </span>
          <div>
            <h3>
              {slotName(best.slot)} tem o menor custo: {fmtBrl(monthly(comparable(best.result)))}
              /mês
              {" ("}
              {pct(Math.abs((comparable(best.result) - paidTotal) / paidTotal) * 100)}{" "}
              {comparable(best.result) <= paidTotal ? "abaixo" : "acima"} do pago hoje)
            </h3>
            <p>
              {gainWord(paidTotal - comparable(best.result))} de{" "}
              <b>{fmtBrl(Math.abs(monthly(paidTotal - comparable(best.result))))}/mês</b> (
              <b>{fmtBrl(Math.abs(monthly(paidTotal - comparable(best.result)) * 12))}/ano</b>) com
              uma vencedora única
              {best.result.covered < scenario.length &&
                `; ${fmtInt(scenario.length - best.result.covered)} CT-e(s) sem cobertura entram pelo valor pago hoje`}
              . Pela melhor de cada rota: {gainWord(paidTotal - bestByLane).toLowerCase()} de{" "}
              <b>{fmtBrl(Math.abs(monthly(paidTotal - bestByLane)))}/mês</b>.
              {leader && ` Na nota ponderada, lidera ${slotName(leader.slot)}.`}
              {calculating && " Recalculando…"}
            </p>
          </div>
          <button type="button" className="btn btn-primary" onClick={() => setStep(5)}>
            Ver alocação
          </button>
        </div>
      )}
      <div className="kpis bid-kpis">
        {active.map((x, j) => {
          const total = comparable(x.result);
          const d = total - paidTotal;
          const nf = scenario.reduce((t, r) => t + nfOf(r), 0);
          const kg = scenario.reduce((t, r) => t + kgOf(r), 0);
          return (
            <div
              key={x.slot.key}
              className={`kpi bid-kpi bid-${x.slot.key} ${best?.slot.key === x.slot.key ? "bid-best" : ""}`}
            >
              <div className="bid-kpi-top">
                <b>{slotName(x.slot)}</b>
                <span
                  className={`tag ${best?.slot.key === x.slot.key ? "green" : x.slot.kind === "proposta" ? "gray" : ""}`}
                >
                  {best?.slot.key === x.slot.key
                    ? "Menor custo"
                    : x.slot.kind === "proposta"
                      ? "Proposta"
                      : "Cadastrada"}
                </span>
              </div>
              <div className="kpi-val">
                <Num value={monthly(total)} format={fmtBrl} />
              </div>
              <div className="kpi-foot">
                por mês ·{" "}
                <b className={d <= 0 ? "bid-up" : "bid-down"}>
                  {d <= 0 ? "▼" : "▲"} {fmtBrl(Math.abs(monthly(d)))} (
                  {pct(Math.abs(d / (paidTotal || 1)) * 100)})
                </b>{" "}
                vs. pago hoje
              </div>
              <div className="bid-kpi-mini">
                <span>
                  Frete/NF<b>{pct((total / (nf || 1)) * 100, 2)}</b>
                </span>
                <span>
                  R$/kg<b>{dec(total / (kg || 1))}</b>
                </span>
                <span>
                  Cobertura
                  <b className={x.result.covered < scenario.length ? "bid-down" : ""}>
                    {pct((x.result.covered / scenario.length) * 100, 0)}
                  </b>
                </span>
                <span>
                  Prazo<b>{leadText(x.slot.key)}</b>
                </span>
                <span>
                  Não calculados<b>{fmtInt(x.result.failed)}</b>
                </span>
                <span>
                  Nota<b>{dec(notes[j]!.final, 1)}</b>
                </span>
              </div>
            </div>
          );
        })}
      </div>

      <Panel
        title="Custo por rota"
        sub="Total comparável de cada participante: custo pela tabela onde atende + valor pago hoje onde não atende. Verde = melhor da rota."
        actions={
          <Seg
            label="Métrica"
            value={metric}
            options={[
              { value: "mes", label: "R$/mês" },
              { value: "cte", label: "R$/CT-e" },
              { value: "nf", label: "% da NF" },
              { value: "kg", label: "R$/kg" },
            ]}
            onChange={setMetric}
          />
        }
        className="table-panel"
      >
        <div className="table-wrap bid-matrix">
          <table>
            <thead>
              <tr>
                <th>Rota</th>
                <th className="num">CT-es/mês</th>
                <th className="num">Pago hoje</th>
                {active.map((x) => (
                  <th key={x.slot.key} className={`num bid-${x.slot.key}`}>
                    <i className="bid-dot" aria-hidden="true" /> {slotName(x.slot)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {lanes.map((lane) => {
                const b = laneBest(lane);
                const paidV = metricValue({ cost: lanePaid(lane), paidGap: 0, covered: 1 }, lane);
                const values = active.map((x) => {
                  const r = laneResult(x.result, lane.key);
                  return r.covered ? metricValue(r, lane) : null;
                });
                const min = Math.min(...values.filter((v): v is number => v !== null));
                return (
                  <tr key={lane.key}>
                    <td>{lane.label}</td>
                    <td className="num">{dec(lane.records.length / months, 1)}</td>
                    <td className="num">{metricFmt(paidV)}</td>
                    {active.map((x, j) => {
                      const r = laneResult(x.result, lane.key);
                      const v = values[j];
                      if (v === null || v === undefined)
                        return (
                          <td key={x.slot.key} className="num bid-gap">
                            sem cobertura
                          </td>
                        );
                      const partial = r.covered < lane.records.length;
                      return (
                        <td
                          key={x.slot.key}
                          className={`num ${b.key === x.slot.key ? "bid-cell-best" : ""}`}
                        >
                          {metricFmt(v)}
                          <small>
                            {b.key === x.slot.key ? "melhor" : `+${pct(((v - min) / min) * 100)}`}
                            {partial &&
                              ` · atende ${pct((r.covered / lane.records.length) * 100, 0)}`}
                          </small>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr>
                <td>Total</td>
                <td className="num">{dec(scenario.length / months, 1)}</td>
                <td className="num">{fmtBrl(monthly(paidTotal))}</td>
                {active.map((x) => (
                  <td key={x.slot.key} className="num">
                    {fmtBrl(monthly(comparable(x.result)))}
                    {x.result.paidGap > 0 && (
                      <small>
                        inclui {fmtBrl(monthly(x.result.paidGap))} pagos hoje sem cobertura
                      </small>
                    )}
                  </td>
                ))}
              </tr>
            </tfoot>
          </table>
        </div>
      </Panel>

      <div className="dash-grid">
        <Panel
          title="Curva de custo por peso"
          sub="Custo de um CT-e típico da rota (NF mediana) variando o peso. Mostra onde uma proposta passa a ganhar da outra."
          actions={
            <select
              className="bid-select bid-curve-select"
              aria-label="Rota da curva"
              value={curveKey}
              onChange={(e) => setCurveLane(e.target.value)}
            >
              {lanes.slice(0, 60).map((l) => (
                <option key={l.key} value={l.key}>
                  {l.label}
                </option>
              ))}
            </select>
          }
        >
          {curve ? <CostCurve curve={curve} /> : <div className="empty">Sem rota.</div>}
        </Panel>
        <Panel title="Nota ponderada" sub="Ajuste o peso de cada critério. Notas de 0 a 10.">
          <div className="bid-weights">
            {(Object.keys(weights) as (keyof ScoreWeights)[]).map((k) => (
              <label key={k}>
                <span>{WEIGHT_NAMES[k]}</span>
                <input
                  type="range"
                  min="0"
                  max="100"
                  step="5"
                  value={weights[k]}
                  onChange={(e) => setWeights((w) => ({ ...w, [k]: Number(e.target.value) }))}
                />
                <b>{weights[k]}%</b>
              </label>
            ))}
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Critério</th>
                  {active.map((x) => (
                    <th key={x.slot.key} className={`num bid-${x.slot.key}`}>
                      <i className="bid-dot" aria-hidden="true" /> {slotName(x.slot)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(Object.keys(weights) as (keyof ScoreWeights)[]).map((k) => (
                  <tr key={k}>
                    <td>{WEIGHT_NAMES[k]}</td>
                    {active.map((x, j) => (
                      <td key={x.slot.key} className="num">
                        {dec(notes[j]![k], 1)}
                      </td>
                    ))}
                  </tr>
                ))}
                <tr className="bid-final">
                  <td>Nota final</td>
                  {active.map((x, j) => (
                    <td
                      key={x.slot.key}
                      className={`num ${leader?.slot.key === x.slot.key ? "bid-up" : ""}`}
                    >
                      {dec(notes[j]!.final, 1)}
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
          <p className="bid-note">
            Custo e cobertura são calculados. Prazo: média da tabela de prazos (guia 8) nos destinos
            dos CT-es. Qualidade: % de CT-es conformes na auditoria do cenário. SLA: informado na
            etapa 1 (95% = nota 9,5). Sem informação, o critério recebe nota 5.
          </p>
        </Panel>
      </div>

      <Panel title="Pontos de atenção" sub="Gerados pelo comparativo">
        <div className="insights-grid">
          {active.flatMap((x) => {
            const items: { tone: string; title: string; text: string }[] = [];
            const reasons = Object.entries(x.result.reasons).sort((a, b) => b[1] - a[1]);
            if (x.result.uncovered)
              items.push({
                tone: "vermelho",
                title: `${slotName(x.slot)} não atende ${fmtInt(x.result.uncovered)} CT-e(s)`,
                text: `Principal motivo: ${reasons[0]?.[0] ?? "praça não cadastrada"}. Esses CT-es entram pelo valor pago hoje.`,
              });
            if (x.result.failed)
              items.push({
                tone: "",
                title: `${fmtInt(x.result.failed)} CT-e(s) não calculados para ${slotName(x.slot)}`,
                text: reasons.find(([r]) => !r.includes("praça"))?.[0] ?? "Dados faltando no CT-e.",
              });
            if (x.slot.kind === "proposta")
              items.push({
                tone: "",
                title: `${slotName(x.slot)}: proposta sem histórico`,
                text: "Peça referências e apólices (RCTR-C/RCF-DC) e considere começar com parte das rotas.",
              });
            const tac = fieldRange(x.version, "ADICIONAL DE FRETE - TAC (%)");
            if (tac && tac.max > 0)
              items.push({
                tone: "",
                title: `${slotName(x.slot)} cobra TAC de ${pct(tac.max, 1)}`,
                text: "Taxa sobre o frete com todas as outras taxas: negocie a retirada ou um teto.",
              });
            return items.map((it) => (
              <div className={`insight ${it.tone}`} key={`${x.slot.key}-${it.title}`}>
                <b>{it.title}</b>
                <p>{it.text}</p>
              </div>
            ));
          })}
          <div className="insight verde">
            <b>Volume para negociar</b>
            <p>
              {fmtInt(scenario.length / months)} CT-es/mês e {fmtBrl(monthly(paidTotal))}/mês pagos
              hoje: use o volume como contrapartida de desconto.
            </p>
          </div>
        </div>
      </Panel>
    </>
  );

  /* ------------------------------ Etapa 4 ------------------------------ */
  const bestTotal = best ? comparable(best.result) : 0;
  const counter = active.find((x) => x.slot.key === counterKey) ?? active.find((x) => x !== best);
  const losses = (x: (typeof active)[number]) =>
    lanes
      .map((lane) => {
        const r = laneResult(x.result, lane.key);
        const b = laneBest(lane);
        if (!r.covered || !b.key || b.key === x.slot.key) return null;
        const gap = comparable(r) - b.value;
        return gap > 0 ? { lane, gap, pct: (gap / comparable(r)) * 100 } : null;
      })
      .filter((v): v is { lane: Lane; gap: number; pct: number } => Boolean(v))
      .sort((a, b) => b.gap - a.gap);
  const counterText = counter
    ? `Prezados, agradecemos a proposta. Para seguir no BID de frete da ${allBranches ? "rede (todas as filiais)" : (branch?.name ?? "filial")} (${fmtInt(scenario.length / months)} CT-es/mês), precisamos de uma redução de ${pct(((comparable(counter.result) - bestTotal) / comparable(counter.result)) * 100)} no custo total, principalmente nas rotas indicadas na planilha anexa. Aguardamos a nova rodada.`
    : "";

  const stepNegotiation = noData ? (
    <div className="panel">
      <div className="panel-body empty">{emptyNote}</div>
    </div>
  ) : (
    <>
      <div className="dash-grid">
        <Panel
          title="Rodadas"
          sub="Registre cada rodada para acompanhar a evolução (fica só nesta tela por enquanto)"
          actions={
            <button
              type="button"
              className="btn btn-sm"
              onClick={() =>
                setRounds((list) => [
                  ...list,
                  {
                    label: `R${list.length + 1}`,
                    totals: Object.fromEntries(
                      active.map((x) => [x.slot.key, comparable(x.result)]),
                    ),
                  },
                ])
              }
            >
              ＋ Registrar rodada
            </button>
          }
        >
          {rounds.length ? (
            <div className="bid-rounds">
              {active.map((x) => {
                const trail = rounds
                  .map((r) => ({ label: r.label, v: r.totals[x.slot.key] }))
                  .filter((r): r is { label: string; v: number } => r.v !== undefined);
                return (
                  <div key={x.slot.key} className={`bid-round bid-${x.slot.key}`}>
                    <b>
                      <i className="bid-dot" aria-hidden="true" /> {slotName(x.slot)}
                    </b>
                    <span>
                      {trail.map((t, k) => (
                        <span key={t.label} className="bid-step-chip">
                          {t.label} <b>{fmtBrl(monthly(t.v))}</b>
                          {k > 0 && trail[k - 1]!.v > 0 && (
                            <em className={t.v <= trail[k - 1]!.v ? "bid-up" : "bid-down"}>
                              {t.v <= trail[k - 1]!.v ? "▼" : "▲"}{" "}
                              {pct(Math.abs((t.v - trail[k - 1]!.v) / trail[k - 1]!.v) * 100)}
                            </em>
                          )}
                        </span>
                      ))}
                    </span>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="empty">
              Nenhuma rodada registrada. Registre a R1 com as propostas atuais; depois de alterar
              valores (etapa 1), registre a R2.
            </div>
          )}
        </Panel>
        <Panel
          title="Alvo de negociação"
          sub="Quanto cada um precisa reduzir para empatar com o melhor"
        >
          <div className="bid-targets">
            {active.map((x) => {
              const total = comparable(x.result);
              if (x === best)
                return (
                  <div key={x.slot.key} className="insight verde">
                    <b>{slotName(x.slot)} · melhor proposta</b>
                    <p>
                      Peça validade de 12 meses, reajuste por índice com gatilho e inclusão das
                      rotas sem cobertura.
                    </p>
                  </div>
                );
              return (
                <div key={x.slot.key} className={`insight bid-target bid-${x.slot.key}`}>
                  <b>
                    {slotName(x.slot)}: reduzir {pct(((total - bestTotal) / total) * 100)} (
                    {fmtBrl(monthly(total - bestTotal))}/mês)
                  </b>
                  <ul>
                    {losses(x)
                      .slice(0, 4)
                      .map((l) => (
                        <li key={l.lane.key}>
                          {l.lane.label}: <b>−{pct(l.pct)}</b> ({fmtBrl(monthly(l.gap))}/mês)
                        </li>
                      ))}
                  </ul>
                </div>
              );
            })}
          </div>
        </Panel>
      </div>
      <Panel
        title="Componentes comparados"
        sub="Valores das tabelas (com o ajuste geral). Faixa mín.–máx. quando varia por praça. Verde = menor."
        className="table-panel"
      >
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Componente</th>
                {active.map((x) => (
                  <th key={x.slot.key} className={`num bid-${x.slot.key}`}>
                    <i className="bid-dot" aria-hidden="true" /> {slotName(x.slot)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {COMPARE_FIELDS.map((f) => {
                const ranges = active.map((x) => fieldRange(x.version, f));
                const mins = ranges.filter(Boolean).map((r) => r!.min);
                const lowest = mins.length > 1 ? Math.min(...mins) : null;
                const higherIsBetter = f === "FATOR DE CUBAGEM";
                const highest =
                  mins.length > 1 ? Math.max(...ranges.filter(Boolean).map((r) => r!.max)) : null;
                return (
                  <tr key={f}>
                    <td>{f}</td>
                    {ranges.map((r, j) => {
                      const good =
                        r &&
                        (higherIsBetter ? r.max === highest : r.min === lowest && r.max === lowest);
                      return (
                        <td key={active[j]!.slot.key} className={`num ${good ? "bid-up" : ""}`}>
                          {!r
                            ? "não aplicável"
                            : r.min === r.max
                              ? dec(r.min, r.min % 1 ? 2 : 0)
                              : `${dec(r.min)} – ${dec(r.max)}`}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Panel>
      {counter && (
        <Panel
          title="Contraproposta"
          sub="Mensagem e planilha de alvos por rota, sem valores nem nomes das concorrentes"
        >
          <div className="bid-row">
            <label className="bid-field">
              <span>Transportadora</span>
              <select
                value={counter.slot.key}
                onChange={(e) => setCounterKey(e.target.value as BidSlotKey)}
              >
                {active
                  .filter((x) => x !== best)
                  .map((x) => (
                    <option key={x.slot.key} value={x.slot.key}>
                      {slotName(x.slot)}
                    </option>
                  ))}
              </select>
            </label>
          </div>
          <textarea className="bid-text" readOnly value={counterText} rows={4} />
          <div className="bid-actions">
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void navigator.clipboard?.writeText(counterText)}
            >
              Copiar mensagem
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() =>
                download(
                  `alvos_${slotName(counter.slot)}.xlsx`,
                  [
                    ["Rota", "CT-es/mês", "Proposta atual (R$/mês)", "Alvo (R$/mês)", "Redução"],
                    ...losses(counter).map((l) => {
                      const r = laneResult(counter.result, l.lane.key);
                      return [
                        l.lane.label,
                        dec(l.lane.records.length / months, 1),
                        dec(monthly(comparable(r))),
                        dec(monthly(comparable(r) - l.gap)),
                        pct(l.pct),
                      ];
                    }),
                  ],
                  [26, 12, 22, 18, 12],
                )
              }
            >
              <Download aria-hidden="true" /> Planilha de alvos (.xlsx)
            </button>
          </div>
          <p className="bid-note">
            O portal não envia e-mail: copie a mensagem e anexe a planilha no seu canal.
          </p>
        </Panel>
      )}
    </>
  );

  /* ------------------------------ Etapa 5 ------------------------------ */
  /* ------------------- Negociação de reajuste → Saving ------------------- */
  // Mesma transportadora cadastrada em dois ou mais participantes: um com o reajuste pedido e
  // outro com o negociado. A diferença entre os dois, levada a 12 meses, é o saving.
  const negotiationSlots =
    active.length >= 2 &&
    active.every(
      (x) => x.slot.kind === "cadastrada" && x.slot.carrierId === active[0]!.slot.carrierId,
    )
      ? active
      : [];
  const byAdjust = [...negotiationSlots].sort(
    (a, b) => (toNum(b.slot.adjustPct) ?? 0) - (toNum(a.slot.adjustPct) ?? 0),
  );
  const pedidoX =
    negotiationSlots.find((x) => x.slot.key === negotiation.pedido) ?? byAdjust[0] ?? null;
  const negociadoX =
    negotiationSlots.find((x) => x.slot.key === negotiation.negociado) ??
    byAdjust[byAdjust.length - 1] ??
    null;
  const pedPct = pedidoX ? (toNum(pedidoX.slot.adjustPct) ?? 0) : 0;
  const negPct = negociadoX ? (toNum(negociadoX.slot.adjustPct) ?? 0) : 0;
  const negotiationSaving =
    pedidoX && negociadoX
      ? monthly(comparable(pedidoX.result) - comparable(negociadoX.result)) * 12
      : 0;
  const sameTaxes =
    pedidoX &&
    negociadoX &&
    pedidoX.slot.adjustScope === negociadoX.slot.adjustScope &&
    (pedidoX.slot.adjustScope === "linear" ||
      [...pedidoX.slot.adjustFees].sort().join() === [...negociadoX.slot.adjustFees].sort().join());
  const negotiationProblem =
    !pedidoX || !negociadoX
      ? "Escolha o participante do pedido e o do negociado."
      : pedidoX.slot.key === negociadoX.slot.key
        ? "O pedido e o negociado precisam ser participantes diferentes."
        : negPct > pedPct
          ? "O reajuste negociado não pode ser maior que o pedido."
          : negPct < 0 || pedPct > 100
            ? "O Saving registra reajustes de 0% a 100%; para redução de tabela, use BID ou troca."
            : !sameTaxes
              ? "Use o mesmo tipo de reajuste e as mesmas taxas no pedido e no negociado."
              : "";
  const registerNegotiation = async () => {
    if (!pedidoX || !negociadoX || negotiationProblem) return;
    setRegistering(true);
    setNegotiationMsg(null);
    try {
      const s = negociadoX.slot;
      await saveInitiative({
        data: {
          kind: "reajuste",
          name: `Reajuste ${carrierName(s.carrierId)}: pedido ${pct(pedPct)} → negociado ${pct(negPct)}${allBranches ? "" : ` · ${branchLabel}`}`.slice(
            0,
            160,
          ),
          branch_id: branch?.id ?? null,
          carrier_from_id: s.carrierId,
          carrier_to_id: s.carrierId,
          requested_pct: pedPct,
          negotiated_pct: negPct,
          scope: s.adjustScope,
          fees: s.adjustScope === "nao_linear" ? s.adjustFees : null,
          start_on: negotiation.start,
          projected_12m: Math.round(negotiationSaving * 100) / 100,
          base_ctes: scenario.length,
          base_cost: Math.round(monthly(paidTotal) * 12 * 100) / 100,
          notes: `Simulado no BID (${dateBr(period.from)} a ${dateBr(period.to)}, ${branchLabel}).`,
        },
      });
      await queryClient.invalidateQueries({ queryKey: ["saving-initiatives"] });
      setNegotiationMsg({ tone: "ok", text: "Negociação registrada no Saving." });
    } catch (e) {
      setNegotiationMsg({ tone: "error", text: errorMessage(e) });
    } finally {
      setRegistering(false);
    }
  };
  const negotiationPanel = negotiationSlots.length ? (
    <Panel
      title="Negociação de reajuste"
      sub="Mesma transportadora com o reajuste pedido e o negociado: registre a economia no Saving"
    >
      <div className="bid-filters">
        <label className="bid-field">
          <span>
            Reajuste pedido
            <Help text="Participante com o reajuste que a transportadora pediu." />
          </span>
          <select
            value={pedidoX?.slot.key ?? ""}
            onChange={(e) =>
              setNegotiation((n) => ({ ...n, pedido: e.target.value as BidSlotKey }))
            }
          >
            {negotiationSlots.map((x) => (
              <option key={x.slot.key} value={x.slot.key}>
                Participante {x.i + 1} · {x.slot.adjustPct || "0"}%
              </option>
            ))}
          </select>
        </label>
        <label className="bid-field">
          <span>
            Reajuste negociado
            <Help text="Participante com o reajuste fechado na negociação." />
          </span>
          <select
            value={negociadoX?.slot.key ?? ""}
            onChange={(e) =>
              setNegotiation((n) => ({ ...n, negociado: e.target.value as BidSlotKey }))
            }
          >
            {negotiationSlots.map((x) => (
              <option key={x.slot.key} value={x.slot.key}>
                Participante {x.i + 1} · {x.slot.adjustPct || "0"}%
              </option>
            ))}
          </select>
        </label>
        <label className="bid-field">
          <span>
            Início da vigência
            <Help text="Data a partir da qual o reajuste negociado vale. O Saving mede a economia a partir dela." />
          </span>
          <input
            type="date"
            value={negotiation.start}
            onChange={(e) => setNegotiation((n) => ({ ...n, start: e.target.value }))}
          />
        </label>
      </div>
      <div className="bid-summary">
        <span>
          Pedido<b>{pct(pedPct)}</b>
        </span>
        <span>
          Negociado<b>{pct(negPct)}</b>
        </span>
        <span>
          Economia em 12 meses<b>{fmtBrl(negotiationSaving)}</b>
        </span>
        <span>
          Aumento aceito em 12 meses
          <b>
            {negociadoX ? fmtBrl(monthly(comparable(negociadoX.result) - paidTotal) * 12) : "—"}
          </b>
        </span>
      </div>
      <p className="bid-note">
        Economia = custo com o pedido − custo com o negociado, nos CT-es do cenário ({branchLabel}),
        levada a 12 meses. O aumento aceito (negociado − pago hoje) não é saving.
        {negotiationProblem && ` ${negotiationProblem}`}
      </p>
      {negotiationMsg && (
        <p className={`bid-note ${negotiationMsg.tone === "error" ? "bid-down" : "bid-up"}`}>
          {negotiationMsg.text}
        </p>
      )}
      <div className="bid-actions">
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={
            !initiativesAvailable || !canWrite || Boolean(negotiationProblem) || registering
          }
          title={
            !initiativesAvailable
              ? "Aguardando a tabela de iniciativas no banco"
              : !canWrite
                ? "Seu perfil não pode registrar"
                : negotiationProblem || undefined
          }
          onClick={() => void registerNegotiation()}
        >
          {registering ? "Registrando…" : "Registrar negociação no Saving"}
        </button>
      </div>
    </Panel>
  ) : null;

  const stepDecision = noData ? (
    <div className="panel">
      <div className="panel-body empty">{emptyNote}</div>
    </div>
  ) : (
    <>
      <Panel
        title="Alocação das rotas"
        sub="Uma vencedora para tudo, a melhor de cada rota ou ajuste rota a rota"
        className="table-panel"
        actions={
          <Seg
            label="Modo de alocação"
            value={allocMode}
            options={[
              { value: "unica", label: "Vencedora única" },
              { value: "rota", label: "Melhor por rota" },
              { value: "manual", label: "Manual" },
            ]}
            onChange={setAllocMode}
          />
        }
      >
        {allocMode === "unica" && (
          <label className="bid-field bid-single">
            <span>
              Vencedora
              <Help text="Transportadora que fica com todas as rotas na alocação por vencedora única." />
            </span>
            <select value={single} onChange={(e) => setSingle(e.target.value as BidSlotKey)}>
              {active.map((x) => (
                <option key={x.slot.key} value={x.slot.key}>
                  {slotName(x.slot)}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Rota</th>
                <th className="num">CT-es/mês</th>
                <th>Transportadora</th>
                <th className="num">Custo/mês</th>
                <th className="num">Pago hoje/mês</th>
                <th className="num">Variação/mês</th>
              </tr>
            </thead>
            <tbody>
              {allocation.map((a) => (
                <tr key={a.lane.key}>
                  <td>{a.lane.label}</td>
                  <td className="num">{dec(a.lane.records.length / months, 1)}</td>
                  <td>
                    {allocMode === "manual" ? (
                      <select
                        className="bid-select"
                        value={a.key}
                        onChange={(e) =>
                          setManual((m) => ({
                            ...m,
                            [a.lane.key]: e.target.value as BidSlotKey | "atual",
                          }))
                        }
                      >
                        <option value="atual">Manter atual</option>
                        {active
                          .filter((x) => x.result.lanes[a.lane.key]?.covered)
                          .map((x) => (
                            <option key={x.slot.key} value={x.slot.key}>
                              {slotName(x.slot)}
                            </option>
                          ))}
                      </select>
                    ) : a.key === "atual" ? (
                      <span className="tag gray">Mantém atual (sem cobertura)</span>
                    ) : (
                      <span className={`bid-who bid-${a.key}`}>
                        <i className="bid-dot" aria-hidden="true" />
                        {slotName(active.find((x) => x.slot.key === a.key)!.slot)}
                      </span>
                    )}
                  </td>
                  <td className="num">{fmtBrl(monthly(a.cost))}</td>
                  <td className="num">{fmtBrl(monthly(a.paid))}</td>
                  <td
                    className={`num ${a.paid - a.cost > 0 ? "bid-up" : a.paid - a.cost < 0 ? "bid-down" : ""}`}
                  >
                    {a.paid - a.cost > 0
                      ? `−${fmtBrl(monthly(a.paid - a.cost))}`
                      : a.paid - a.cost < 0
                        ? `+${fmtBrl(monthly(a.cost - a.paid))}`
                        : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="bid-totals">
          <span>
            Custo mensal<b>{fmtBrl(monthly(allocTotal))}</b>
          </span>
          <span>
            Pago hoje/mês<b>{fmtBrl(monthly(paidTotal))}</b>
          </span>
          <span>
            {gainWord(paidTotal - allocTotal)} mensal
            <b className={paidTotal - allocTotal >= 0 ? "bid-up" : "bid-down"}>
              {fmtBrl(Math.abs(monthly(paidTotal - allocTotal)))} (
              {pct(Math.abs((paidTotal - allocTotal) / (paidTotal || 1)) * 100)})
            </b>
          </span>
          <span>
            {gainWord(paidTotal - allocTotal)} em 12 meses
            <b className={paidTotal - allocTotal >= 0 ? "bid-up" : "bid-down"}>
              {fmtBrl(Math.abs(monthly(paidTotal - allocTotal) * 12))}
            </b>
          </span>
          <span>
            Transportadoras<b>{new Set(allocation.map((a) => a.key)).size}</b>
          </span>
        </div>
      </Panel>
      <Panel title="Aprovação" sub="Próximos passos depois da escolha">
        <div className="bid-approve">
          <p>
            A gravação do BID (participantes, rodadas e decisão) e o cadastro automático da tabela
            vencedora dependem de tabelas novas no banco, que precisam ser criadas pelo Lovable.
            Enquanto isso:
          </p>
          <ol>
            <li>
              Gere a análise para aprovação e envie ao gestor; exporte o comparativo para registrar
              a decisão.
            </li>
            <li>
              Cadastre a transportadora vencedora (se for nova) e a tabela em{" "}
              <Link to="/tabelas-frete">Tabelas de Frete</Link>, com a vigência combinada.
            </li>
            <li>A auditoria passa a conferir os CT-es emitidos a partir da vigência.</li>
          </ol>
          <div className="bid-actions">
            <button type="button" className="btn btn-primary btn-sm" onClick={openReport}>
              <FileText aria-hidden="true" /> Gerar análise para aprovação
            </button>
            <button type="button" className="btn btn-sm" onClick={exportComparison}>
              <Download aria-hidden="true" /> Exportar comparativo (.xlsx)
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled
              title="Aguarda a estrutura no banco"
            >
              Aprovar BID
            </button>
          </div>
        </div>
      </Panel>
      {negotiationPanel}
    </>
  );

  const body = {
    1: stepParticipants,
    2: stepScenario,
    3: stepComparison,
    4: stepNegotiation,
    5: stepDecision,
  }[step];

  return (
    <>
      <SectionHead
        title="BID de Frete"
        text="Compare até 6 transportadoras — cadastradas ou com proposta nova — calculando as tabelas sobre os CT-es reais da filial, negocie por rodadas e decida a alocação das rotas."
        actions={
          <div className="bid-actions">
            <button type="button" className="btn" disabled={noData} onClick={exportComparison}>
              <Download aria-hidden="true" /> Exportar comparativo
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={noData}
              onClick={openReport}
              title="Gera um arquivo HTML com o comparativo para o gestor aprovar"
            >
              <FileText aria-hidden="true" /> Gerar análise para aprovação
            </button>
          </div>
        }
      />
      <nav className="bid-steps" role="tablist" aria-label="Etapas do BID">
        {STEPS.map((s) => (
          <button
            key={s.step}
            type="button"
            role="tab"
            aria-selected={step === s.step}
            className={step > s.step ? "done" : ""}
            onClick={() => setStep(s.step)}
          >
            <b>{s.step}</b>
            <span>
              {s.name}
              <small>{s.hint}</small>
            </span>
          </button>
        ))}
      </nav>
      <section className="bid-step" key={step}>
        {body}
      </section>
      {report && <BidReportDialog base={report} onClose={() => setReport(null)} />}
      {feeSlot && (
        <FeePicker
          initial={slots.find((x) => x.key === feeSlot)?.adjustFees ?? []}
          onCancel={() => {
            const slot = slots.find((x) => x.key === feeSlot);
            if (slot && !slot.adjustFees.length) updateSlot(feeSlot, { adjustScope: "linear" });
            setFeeSlot(null);
          }}
          onConfirm={(list) => {
            updateSlot(feeSlot, { adjustFees: list });
            setFeeSlot(null);
          }}
        />
      )}
      <div className="bid-nav">
        {step > 1 ? (
          <button type="button" className="btn" onClick={() => setStep((step - 1) as Step)}>
            ← {STEPS[step - 2]!.name}
          </button>
        ) : (
          <span />
        )}
        {step < 5 && (
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => setStep((step + 1) as Step)}
          >
            {STEPS[step]!.name} →
          </button>
        )}
      </div>
    </>
  );
}

/** Curva de custo de um CT-e típico da rota conforme o peso, uma linha por participante. */
function CostCurve({
  curve,
}: {
  curve: {
    lane: Lane;
    sample: CteRecord;
    series: { key: BidSlotKey; name: string; points: (readonly [number, number] | null)[] }[];
  };
}) {
  const W = 560;
  const H = 240;
  const L = 64;
  const B = 28;
  const T = 12;
  const R = 12;
  const pts = curve.series.flatMap((s) => s.points.filter(Boolean).map((p) => p![1]));
  if (!pts.length) return <div className="empty">Nenhum participante atende esta rota.</div>;
  const maxX = 500;
  const maxY = Math.max(...pts) * 1.08;
  const x = (kg: number) => L + (kg / maxX) * (W - L - R);
  const y = (v: number) => T + (1 - v / maxY) * (H - T - B);
  const avgKg = curve.lane.records.reduce((t, r) => t + kgOf(r), 0) / curve.lane.records.length;
  return (
    <div className="bid-curve">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`Custo por peso na rota ${curve.lane.label}`}
      >
        {[0, 1, 2, 3, 4].map((i) => {
          const v = (maxY / 4) * i;
          return (
            <g key={i}>
              <line className="bid-grid" x1={L} x2={W - R} y1={y(v)} y2={y(v)} />
              <text x={L - 6} y={y(v) + 4} textAnchor="end">
                {fmtBrl(v)}
              </text>
            </g>
          );
        })}
        {[0, 100, 200, 300, 400, 500].map((kg) => (
          <text key={kg} x={x(kg)} y={H - 8} textAnchor="middle">
            {kg} kg
          </text>
        ))}
        {avgKg <= maxX && (
          <g className="bid-ref">
            <line x1={x(avgKg)} x2={x(avgKg)} y1={T} y2={H - B} />
            <text x={x(avgKg) + 4} y={T + 10}>
              peso médio {fmtInt(avgKg)} kg
            </text>
          </g>
        )}
        {curve.series.map((s) => (
          <polyline
            key={s.key}
            className={`bid-line bid-${s.key}`}
            points={s.points
              .filter(Boolean)
              .map((p) => `${x(p![0])},${y(p![1])}`)
              .join(" ")}
          >
            <title>{s.name}</title>
          </polyline>
        ))}
      </svg>
      <div className="chart-key">
        {curve.series.map((s) => (
          <span key={s.key} className={`bid-${s.key}`}>
            <i className="bid-dot" aria-hidden="true" />
            {s.name}
            {s.points.some(Boolean) ? "" : " · não atende"}
          </span>
        ))}
        <span>NF de referência: {fmtBrl(nfOf(curve.sample))}</span>
      </div>
    </div>
  );
}
