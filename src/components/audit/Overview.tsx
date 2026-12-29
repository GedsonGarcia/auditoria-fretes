import { useEffect, useMemo, useRef, useState } from "react";
import { withCrossFindings } from "@/lib/cte-cross-checks";
import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Link } from "@tanstack/react-router";
import { ChevronDown, Download, SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SectionHead, TOPO_TOOLS_ID } from "./DashShell";
import { Help, HelpLabel } from "./Help";
import { PpvCarrierChart } from "./PpvCarrierChart";
import { usePpvRules } from "./usePpvRules";
import { fmtPct, invoicePpv, ppvByCarrier } from "@/lib/ppv";
import {
  Donut,
  MonthColumns,
  Num,
  RankBars,
  Ring,
  Sparkline,
  fmtBrl,
  fmtBrlShort,
  fmtInt,
} from "./DashCharts";
import { useAuditData } from "./AuditData";
import { useCteAdjustments } from "./useCteAdjustments";
import { useCteCorrections } from "./useCteCorrections";
import { useAuditSession } from "./AuditSession";
import { cteHasAlert, formatFreight, type CteRecord } from "./cte-detail-data";
import { listOverviewCtes } from "@/lib/cte-source.functions";
import { auditCte } from "@/lib/cte-audit";
import { linkInvoices } from "@/lib/cte-mapping";
import { errorMessage } from "@/lib/audit-schemas";
import { auditInvoice } from "@/lib/invoice-audit";
import { alertSeverity, cteDifference, overviewStats } from "@/lib/overview-stats";
import {
  branchCards,
  branchStates,
  heroStats,
  recordBranchId,
  recordCarrierId,
  resultSlices,
  toggleSelection,
  vsAverage,
} from "@/lib/overview-dash";
import { buildXlsx } from "@/lib/xlsx";
import { helpFor } from "@/lib/field-help";

type Period = { from: string; to: string };

const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const num = (v: number) => v.toLocaleString("pt-BR");
const dateBr = (v: string | undefined) => (v ? v.split("-").reverse().join("/") : "—");

const todayBrasilia = (now = new Date()) =>
  now.toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });

type Preset = "30d" | "mes" | "2m";
const PRESETS: { key: Preset; label: string }[] = [
  { key: "30d", label: "30 dias" },
  { key: "mes", label: "Mês atual" },
  { key: "2m", label: "2 meses" },
];
/** Período de cada botão do topo, sempre até hoje (horário de Brasília). */
export function presetPeriod(preset: Preset, now = new Date()): Period {
  const to = todayBrasilia(now);
  if (preset === "2m") return defaultOverviewPeriod(now);
  if (preset === "mes") return { from: `${to.slice(0, 8)}01`, to };
  const d = new Date(`${to}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 29);
  return { from: d.toISOString().slice(0, 10), to };
}

/** Período inicial: do primeiro dia do mês anterior até hoje (horário de Brasília). */
export function defaultOverviewPeriod(now = new Date()): Period {
  const to = todayBrasilia(now);
  const [y, m] = to.split("-").map(Number) as [number, number];
  const from = m === 1 ? `${y - 1}-12-01` : `${y}-${String(m - 1).padStart(2, "0")}-01`;
  return { from, to };
}

function exportOverview(records: CteRecord[], period: Period) {
  const header = [
    "Nº CT-e",
    "Emissão",
    "Transportadora",
    "Filial",
    "Destinatário",
    "UF de destino",
    "Cidade de destino",
    "Frete cobrado",
    "Frete auditado",
    "Diferença",
    "Fatura",
    "Resultado da auditoria",
  ];
  const sorted = [...records].sort((a, b) => Number(cteHasAlert(b)) - Number(cteHasAlert(a)));
  const rows = sorted.map((r) => {
    const diff = cteDifference(r);
    return [
      r.number,
      r.issuedAt,
      r.carrier,
      r.branch,
      r.recipient,
      r.source?.destinationState ?? "",
      r.source?.destinationCity ?? "",
      formatFreight(r.freight),
      formatFreight(r.audited),
      diff === null ? "" : brl(diff),
      r.invoice || "Sem fatura",
      r.status,
    ];
  });
  const red = new Set(sorted.flatMap((r, i) => (cteHasAlert(r) ? [i + 1] : [])));
  const bytes = buildXlsx(
    "Visão geral",
    [header, ...rows],
    [12, 12, 34, 22, 34, 8, 22, 16, 16, 14, 14, 48],
    red,
  );
  const url = URL.createObjectURL(
    new Blob([bytes as BlobPart], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = `visao_geral_${period.from}_a_${period.to}.xlsx`;
  a.click();
  URL.revokeObjectURL(url);
}

type Option = { id: string; label: string };

/** Seleção múltipla com busca, "Selecionar todos" e "Limpar" (lista vazia = todas). */
function Drop({
  label,
  all,
  options,
  value,
  onChange,
}: {
  label: string;
  all: string;
  options: Option[];
  value: string[];
  onChange: (next: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [term, setTerm] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (
        e instanceof KeyboardEvent ? e.key === "Escape" : !ref.current?.contains(e.target as Node)
      )
        setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);
  const needle = term.trim().toLowerCase();
  const shown = options.filter((o) => !needle || o.label.toLowerCase().includes(needle));
  const summary =
    value.length === 0
      ? all
      : value.length === 1
        ? (options.find((o) => o.id === value[0])?.label ?? all)
        : `${value.length} selecionadas`;
  return (
    <div className="drop" ref={ref}>
      <span className="drop-label">{label}</span>
      <button
        type="button"
        className={`drop-btn ${value.length ? "on" : ""}`}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <span>{summary}</span>
        <ChevronDown aria-hidden="true" />
      </button>
      {open && (
        <div className="drop-menu" role="dialog" aria-label={label}>
          <input
            type="search"
            placeholder="Buscar…"
            value={term}
            autoFocus
            onChange={(e) => setTerm(e.target.value)}
          />
          <div className="drop-acts">
            <button type="button" onClick={() => onChange(options.map((o) => o.id))}>
              Selecionar todos
            </button>
            <button type="button" onClick={() => onChange([])}>
              Limpar
            </button>
          </div>
          <ul>
            {shown.map((o) => (
              <li key={o.id}>
                <label>
                  <input
                    type="checkbox"
                    checked={value.includes(o.id)}
                    onChange={() => onChange(toggleSelection(value, o.id, true))}
                  />
                  <span>{o.label}</span>
                </label>
              </li>
            ))}
            {!shown.length && <li className="drop-none">Nada encontrado.</li>}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Variação do dia sobre a média, com seta; `badUp` pinta de Vermelho quando subir é ruim. */
function Versus({ value, average, badUp }: { value: number; average: number; badUp?: boolean }) {
  const v = vsAverage(value, average);
  if (v === null) return <span className="vs">sem média</span>;
  const tone = v === 0 ? "" : badUp && v > 0 ? "ruim" : !badUp && v > 0 ? "bom" : "";
  return (
    <span className={`vs ${tone}`}>
      {v > 0 ? "▲" : v < 0 ? "▼" : "="} {Math.abs(v).toLocaleString("pt-BR")}% vs. média
    </span>
  );
}

const SLICE_COLORS: Record<string, string> = {
  conforme: "var(--verde)",
  acima: "var(--vermelho)",
  abaixo: "#668A9E",
  pendente: "#9AA2A5",
};

/**
 * Visão Geral no padrão dos dashboards da Logística Nacional. Busca os CT-es do período
 * (botões do topo ou datas no painel de filtros), audita cada um pela tabela vigente e filtra
 * na tela por transportadora e por UF das filiais.
 */
export function Overview({ onOpenCte }: { onOpenCte: (record: CteRecord) => void }) {
  const { data } = useAuditData();
  const { user } = useAuditSession();
  const fetchCtes = useServerFn(listOverviewCtes);
  const [preset, setPreset] = useState<Preset | "custom">("2m");
  const [period, setPeriod] = useState<Period>(() => presetPeriod("2m"));
  const [draft, setDraft] = useState<Period>(period);
  const [carriers, setCarriers] = useState<string[]>([]);
  const [ufs, setUfs] = useState<string[]>([]);
  const [panelOpen, setPanelOpen] = useState(false);
  const [nonce, setNonce] = useState(0);
  const [tools, setTools] = useState<HTMLElement | null>(null);
  useEffect(() => setTools(document.getElementById(TOPO_TOOLS_ID)), []);
  const enabled = Boolean(user) && data.roles.length > 0;

  const query = useQuery({
    queryKey: ["overview-ctes", period.from, period.to, nonce],
    queryFn: () => fetchCtes({ data: { from: period.from, to: period.to } }),
    enabled,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
    retry: false,
  });

  const adjustments = useCteAdjustments();
  const corrections = useCteCorrections();
  const all = useMemo(
    () =>
      withCrossFindings(
        linkInvoices(query.data?.records ?? [], data.items, data.invoices).map((r) =>
          adjustments.apply(auditCte(corrections.correct(r), data)),
        ),
        data,
      ),
    [query.data, data, adjustments.apply, corrections.correct],
  );
  const states = useMemo(() => branchStates(data.branches), [data.branches]);
  const branchIds = useMemo(
    () => new Set(states.filter((s) => ufs.includes(s.uf)).flatMap((s) => s.ids)),
    [states, ufs],
  );
  const records = useMemo(
    () =>
      all.filter(
        (r) =>
          (!carriers.length || carriers.includes(recordCarrierId(r, data.carriers) ?? "")) &&
          (!ufs.length || branchIds.has(recordBranchId(r, data.branches) ?? "")),
      ),
    [all, carriers, ufs, branchIds, data.carriers, data.branches],
  );
  const stats = useMemo(() => overviewStats(records, period), [records, period]);
  // % de frete × PPV por transportadora, recalculado a cada CT-e auditado que entra no filtro.
  const ppv = usePpvRules();
  const ppvCarriers = useMemo(
    () => (ppv.available ? ppvByCarrier(records, ppv.rules, data.branches) : []),
    [records, ppv.available, ppv.rules, data.branches],
  );
  const ppvTotal = useMemo(
    () =>
      invoicePpv(
        ppvCarriers.length
          ? ppvCarriers.map((c) => ({
              status: c.status,
              pct: c.pct,
              limit: c.limit,
              freight: c.freight,
              merchandise: c.merchandise,
              rule: null,
            }))
          : [],
      ),
    [ppvCarriers],
  );
  const hero = useMemo(
    () => heroStats(records, period, todayBrasilia(), data.branches),
    [records, period, data.branches],
  );
  const cards = useMemo(
    () => branchCards(records, data.branches, period),
    [records, data.branches, period],
  );
  const slices = useMemo(
    () => resultSlices(records).map((s) => ({ ...s, color: SLICE_COLORS[s.key]! })),
    [records],
  );

  // Faturas emitidas no período, das transportadoras e filiais escolhidas.
  const invoices = data.invoices.filter(
    (v) =>
      v.issued_on >= period.from &&
      v.issued_on <= period.to &&
      (!carriers.length || carriers.includes(v.carrier_id)) &&
      (!ufs.length ||
        data.items.some((i) => i.invoice_id === v.id && branchIds.has(i.branch_id ?? ""))),
  );
  const invoiceAudits = invoices.map((v) =>
    auditInvoice(
      v,
      data.items.filter((i) => i.invoice_id === v.id),
      null,
    ),
  );
  const invoiced = invoiceAudits.reduce((t, a) => t + (a.invoiceValue ?? 0), 0);
  const waiting = invoiceAudits.filter((a) => a.waiting).length;
  const missing = invoiceAudits.reduce((n, a) => n + a.missing.length, 0);

  const loaded = Boolean(query.data);
  const filterCount = carriers.length + ufs.length + (preset === "custom" ? 1 : 0);
  const status = !user
    ? "Entre para consultar os indicadores."
    : !data.roles.length
      ? "Acesso pendente de autorização do administrador."
      : query.isFetching
        ? "Consultando e auditando os CT-es do período…"
        : query.error
          ? errorMessage(query.error)
          : loaded
            ? `${dateBr(period.from)} a ${dateBr(period.to)} · ${num(stats.ctes)} CT-e(s)${query.data?.truncated ? " (limite de 20.000 atingido: reduza o período)" : ""}`
            : "";
  const empty = loaded ? "Nenhum CT-e auditado com erro no filtro." : status || "—";

  const choosePreset = (p: Preset) => {
    const next = presetPeriod(p);
    setPreset(p);
    setDraft(next);
    if (next.from === period.from && next.to === period.to) setNonce((n) => n + 1);
    else setPeriod(next);
  };
  const applyCustom = () => {
    if (draft.from > draft.to) return;
    setPreset("custom");
    setPeriod(draft);
  };
  const clearFilters = () => {
    setCarriers([]);
    setUfs([]);
    choosePreset("2m");
  };
  // Clique na barra de transportadora: mesma regra da linha das filiais.
  const pickCarrier = (name: string, additive: boolean) => {
    const match = records.find((r) => r.carrier === name && recordCarrierId(r, data.carriers));
    const id = match ? recordCarrierId(match, data.carriers) : null;
    if (id) setCarriers((c) => toggleSelection(c, id, additive));
  };
  const carrierName = new Map(data.carriers.map((c) => [c.id, c.legal_name]));
  const selectedNames = new Set(carriers.map((id) => carrierName.get(id)));

  const insights = [
    stats.above.count > 0 && {
      tone: "vermelho",
      title: `${num(stats.above.count)} CT-e(s) cobrados acima da tabela`,
      text: `Diferença total de ${brl(stats.above.amount)} a favor da transportadora.`,
    },
    stats.below.count > 0 && {
      tone: "",
      title: `${num(stats.below.count)} CT-e(s) cobrados abaixo da tabela`,
      text: `Diferença total de ${brl(stats.below.amount)}. Confira se a tabela cadastrada está atualizada.`,
    },
    stats.pending > 0 && {
      tone: "",
      title: `${num(stats.pending)} CT-e(s) sem auditoria concluída`,
      text: "Sem tabela vigente ou com dados faltando no CT-e. Veja o motivo na Central de Alertas.",
    },
    stats.topCarrier && {
      tone: "vermelho",
      title: `Transportadora com mais alertas: ${stats.topCarrier.name}`,
      text: `${num(stats.topCarrier.alerts)} alerta(s) no período.`,
    },
    (waiting > 0 || missing > 0) && {
      tone: "",
      title: `${num(missing)} CT-e(s) de fatura ainda não importados`,
      text: `${num(waiting)} fatura(s) aguardando a importação de todos os CT-es.`,
    },
    stats.open > 0 && {
      tone: "verde",
      title: `${num(stats.open)} CT-e(s) sem fatura`,
      text: "CT-es recebidos no período que ainda não estão em nenhuma fatura importada.",
    },
  ].filter((i): i is { tone: string; title: string; text: string } => Boolean(i));

  const conformesPct = hero.audited ? (hero.conformes / hero.audited) * 100 : 0;
  const show = (v: number, format = fmtInt) => (loaded ? <Num value={v} format={format} /> : "—");
  // Ocorrências pelo nome de exibição da transportadora (o do cadastro), quando houver.
  const onlyDigits = (v: string | undefined) => (v ?? "").replace(/\D/g, "");
  const shortCarrier = (r: CteRecord) => {
    const cnpj = onlyDigits(r.source?.carrierCnpj);
    const c = cnpj ? data.carriers.find((x) => onlyDigits(x.cnpj) === cnpj) : undefined;
    return c?.display_name || r.carrier;
  };

  return (
    <>
      {tools &&
        createPortal(
          <>
            <div className="periodo" role="group" aria-label="Período">
              {PRESETS.map((p) => (
                <button
                  key={p.key}
                  type="button"
                  aria-pressed={preset === p.key}
                  onClick={() => choosePreset(p.key)}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              className={`btn-filtros ${panelOpen ? "on" : ""}`}
              aria-expanded={panelOpen}
              aria-controls="ov-filtros"
              onClick={() => setPanelOpen((o) => !o)}
            >
              <SlidersHorizontal aria-hidden="true" />
              Filtros
              {filterCount > 0 && <span className="badge">{filterCount}</span>}
            </button>
          </>,
          tools,
        )}

      <SectionHead
        title="Visão Geral"
        text={<span role="status">{status}</span>}
        actions={
          <>
            <Button
              variant="approved"
              size="approved"
              type="button"
              className="btn"
              disabled={!records.length}
              onClick={() => exportOverview(records, period)}
            >
              <Download />
              Exportar dados
            </Button>
            <Button variant="approved" size="approved" className="btn btn-primary" asChild>
              <Link to="/importar-faturas">＋ Importar fatura</Link>
            </Button>
          </>
        }
      />

      {panelOpen && (
        <form
          id="ov-filtros"
          className="pf"
          onSubmit={(e) => {
            e.preventDefault();
            applyCustom();
          }}
        >
          <Drop
            label="Transportadora"
            all="Todas"
            options={data.carriers.map((c) => ({ id: c.id, label: c.legal_name }))}
            value={carriers}
            onChange={setCarriers}
          />
          <div className="field">
            <label htmlFor="ov-from">De</label>
            <input
              id="ov-from"
              type="date"
              value={draft.from}
              max={draft.to}
              onChange={(e) => setDraft((d) => ({ ...d, from: e.target.value }))}
            />
          </div>
          <div className="field">
            <label htmlFor="ov-to">Até</label>
            <input
              id="ov-to"
              type="date"
              value={draft.to}
              min={draft.from}
              onChange={(e) => setDraft((d) => ({ ...d, to: e.target.value }))}
            />
          </div>
          <span className="pf-acts">
            <button
              type="submit"
              className="btn btn-primary btn-sm"
              disabled={!enabled || draft.from > draft.to}
            >
              Aplicar período
            </button>
            <button type="button" className="btn btn-sm" onClick={clearFilters}>
              Limpar filtros
            </button>
          </span>
        </form>
      )}

      {states.length > 0 && (
        <div className="uf-row" role="group" aria-label="Filiais por UF">
          <span className="uf-label">
            Filial
            <Help text="Filiais Rede ANCORA tomadoras do frete, por UF. Clique escolhe uma; Ctrl+clique soma ou tira. Vale para todos os números da página." />
          </span>
          <button type="button" aria-pressed={!ufs.length} onClick={() => setUfs([])}>
            Todas filiais
          </button>
          {states.map((s) => (
            <button
              key={s.uf}
              type="button"
              aria-pressed={ufs.includes(s.uf)}
              onClick={(e) => setUfs((u) => toggleSelection(u, s.uf, e.ctrlKey || e.metaKey))}
            >
              {s.uf}
            </button>
          ))}
          <span className="uf-hint">clique seleciona · Ctrl+clique soma ou tira</span>
        </div>
      )}

      <section className="hero" aria-label="Resumo do período">
        <div className="hero-main">
          <div className="hero-big">
            <b>{show(hero.freight, fmtBrl)}</b>
            <span>
              em fretes no período
              <Help text="Soma do frete cobrado nos CT-es do filtro (valor total da prestação, com impostos)." />
            </span>
          </div>
          {loaded && (
            <span className={`selo ${hero.above > 0 ? "alerta" : ""}`}>
              {hero.above > 0
                ? `${fmtBrlShort(hero.above)} cobrados acima da tabela`
                : "Nenhuma cobrança acima da tabela"}
            </span>
          )}
          <p className="hero-sum">
            {loaded ? (
              <>
                <b>{fmtInt(hero.ctes)}</b> CT-e(s) de <b>{fmtInt(hero.carriers)}</b>{" "}
                transportadora(s) para <b>{fmtInt(hero.branches)}</b> filial(is). Auditados{" "}
                <b>{fmtInt(hero.audited)}</b>, com divergência da tabela em{" "}
                <b>{fmtInt(hero.divergent)}</b>
                {hero.below > 0 && (
                  <>
                    {" "}
                    (abaixo da tabela: <b>{fmtBrlShort(hero.below)}</b>)
                  </>
                )}
                .
              </>
            ) : (
              status || "—"
            )}
          </p>
        </div>
        <div className="hero-ring-box">
          <Ring pct={conformesPct} label="CONFORMES" />
          <ul className="hero-legend">
            <li>
              <i className="verde" /> Conformes <b>{fmtInt(hero.conformes)}</b>
            </li>
            <li>
              <i className="claro" /> Com divergência <b>{fmtInt(hero.divergent)}</b>
            </li>
          </ul>
        </div>
        <div className="hero-day">
          <span className="hero-day-title">
            DIA ANTERIOR FECHADO{hero.day ? ` · ${dateBr(hero.day.date)}` : ""}
            <Help text="Último dia completo do período, comparado com a média dos dias que tiveram CT-e." />
          </span>
          {hero.day && hero.day.figures.ctes === 0 ? (
            <>
              <div>
                <b>Sem CT-es em {dateBr(hero.day.date).slice(0, 5)}</b>
              </div>
              <div className="hero-day-avg">
                Média dos dias com CT-e:{" "}
                <b>{hero.day.average.ctes.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}</b>{" "}
                CT-es e <b>{fmtBrlShort(hero.day.average.freight)}</b> de frete
              </div>
            </>
          ) : hero.day ? (
            <>
              <div>
                <b>{fmtInt(hero.day.figures.ctes)}</b> CT-es
                <Versus value={hero.day.figures.ctes} average={hero.day.average.ctes} />
              </div>
              <div>
                <b>{fmtBrlShort(hero.day.figures.freight)}</b> frete cobrado
                <Versus value={hero.day.figures.freight} average={hero.day.average.freight} />
              </div>
              <div>
                <b>{fmtInt(hero.day.figures.divergent)}</b> com divergência
                <Versus
                  value={hero.day.figures.divergent}
                  average={hero.day.average.divergent}
                  badUp
                />
              </div>
            </>
          ) : (
            <div>Sem CT-es em dias fechados no período.</div>
          )}
        </div>
      </section>

      <h3 className="kpi-group-title">CT-es</h3>
      <div className="kpis kpis-overview kpis-3">
        <div className="kpi">
          <div className="kpi-label">
            <HelpLabel label="Na base" />
          </div>
          <div className="kpi-val">{show(stats.ctes)}</div>
          <div className="kpi-foot">Documentos recebidos no período</div>
        </div>
        <div className="kpi verde">
          <div className="kpi-label">
            <HelpLabel label="Auditados" />
          </div>
          <div className="kpi-val">{show(stats.audited)}</div>
          <div className="kpi-foot">Comparados com a tabela vigente</div>
        </div>
        <div className="kpi">
          <div className="kpi-label">
            <HelpLabel label="Sem auditoria" />
          </div>
          <div className="kpi-val">{show(stats.unaudited)}</div>
          <div className="kpi-foot">Sem tabela vigente ou com dados faltando</div>
        </div>
      </div>
      <h3 className="kpi-group-title">Faturas e alertas</h3>
      <div className="kpis kpis-overview kpis-4">
        <div className="kpi verde">
          <div className="kpi-label">
            <HelpLabel label="Em faturas" />
          </div>
          <div className="kpi-val">{show(stats.linked)}</div>
          <div className="kpi-foot">CT-es com vínculo identificado</div>
        </div>
        <div className="kpi">
          <div className="kpi-label">
            <HelpLabel label="Sem fatura" />
          </div>
          <div className="kpi-val">{show(stats.open)}</div>
          <div className="kpi-foot">CT-es aguardando conciliação</div>
        </div>
        <div className="kpi vermelho">
          <div className="kpi-label">
            <HelpLabel label="Alertas" help={helpFor("Alertas de auditoria")} />
          </div>
          <div className="kpi-val">{show(stats.alerts)}</div>
          <div className="kpi-foot">Divergências e auditorias pendentes</div>
        </div>
        <div className="kpi">
          <div className="kpi-label">
            <HelpLabel label="Valor faturado" />
          </div>
          <div className="kpi-val">
            {data.invoices.length || loaded ? <Num value={invoiced} format={fmtBrl} /> : "—"}
          </div>
          <div className="kpi-foot">{num(invoices.length)} fatura(s) emitida(s) no período</div>
        </div>
      </div>

      <div className="dash-grid">
        <div className="panel">
          <div className="panel-head">
            <div>
              <div className="panel-title">
                <HelpLabel
                  label="Volume de CT-es e alertas"
                  help="CT-es recebidos por mês de emissão e quantos deles geraram alerta."
                />
              </div>
              <div className="panel-sub">CT-es recebidos e alertas por mês de emissão</div>
            </div>
          </div>
          <div className="panel-body">
            <MonthColumns months={loaded ? stats.months : []} />
          </div>
        </div>
        <div className="panel">
          <div className="panel-head">
            <div>
              <div className="panel-title">
                <HelpLabel
                  label="Resultado da auditoria"
                  help="CT-es do filtro pela comparação com a tabela: conformes, acima, abaixo ou sem auditoria."
                />
              </div>
              <div className="panel-sub">CT-es do filtro pela comparação com a tabela</div>
            </div>
          </div>
          <div className="panel-body">
            {loaded ? (
              <Donut slices={slices} centerLabel="CT-es" />
            ) : (
              <div className="empty">{status || "—"}</div>
            )}
          </div>
        </div>
        <div className="panel">
          <div className="panel-head">
            <div>
              <div className="panel-title">
                <HelpLabel
                  label="Transportadoras com mais erros"
                  help="Transportadoras com mais CT-es divergentes. Clique filtra a página; Ctrl+clique soma."
                />
              </div>
              <div className="panel-sub">
                CT-es auditados com divergência (10 maiores) · clique filtra, Ctrl+clique soma
              </div>
            </div>
          </div>
          <div className="panel-body">
            <RankBars
              label="CT-es com erro por transportadora"
              empty={empty}
              onPick={pickCarrier}
              rows={stats.carrierErrors.map((c) => ({
                key: c.name,
                label: c.name,
                value: c.errors,
                selected: selectedNames.has(c.name),
                title: `${c.name}: ${num(c.errors)} de ${num(c.audited)} CT-e(s) auditados com erro (${Math.round((c.errors / c.audited) * 100)}%)`,
              }))}
            />
          </div>
        </div>
        <div className="panel">
          <div className="panel-head">
            <div>
              <div className="panel-title">
                <HelpLabel
                  label="Tipos de erro"
                  help="Componentes do frete que mais vezes não bateram com a tabela."
                />
              </div>
              <div className="panel-sub">
                CT-es auditados por componente que não bateu com a tabela
              </div>
            </div>
          </div>
          <div className="panel-body">
            <RankBars
              label="CT-es por tipo de erro"
              empty={empty}
              rows={stats.errorTypes.map((e) => ({
                key: e.label,
                label: e.label,
                value: e.ctes,
                title: `${e.label}: ${num(e.ctes)} CT-e(s)`,
              }))}
            />
          </div>
        </div>
      </div>

      <div className="panel ppv-panel">
        <div className="panel-head">
          <div>
            <div className="panel-title">
              <HelpLabel
                label="Frete × PPV por transportadora"
                help="Barra: frete total ÷ valor da mercadoria dos CT-es do filtro. Traço: PPV cadastrado em Configurações (por filial e UF de destino, vigente na emissão), ponderado pela mercadoria. Atualiza conforme os CT-es são importados e auditados."
              />
            </div>
            <div className="panel-sub">
              {ppvCarriers.length
                ? `No filtro: ${fmtPct(ppvTotal.pct)} de frete sobre a mercadoria para um PPV de ${fmtPct(ppvTotal.limit)} · ${ppvCarriers.filter((c) => c.status === "acima").length} de ${ppvCarriers.length} transportadora(s) acima · clique filtra, Ctrl+clique soma`
                : "Percentual de frete sobre o preço de venda comparado com o PPV"}
            </div>
          </div>
        </div>
        <div className="panel-body">
          <PpvCarrierChart
            rows={ppvCarriers}
            selected={selectedNames}
            onPick={pickCarrier}
            empty={
              !ppv.available
                ? ppv.loading
                  ? "Carregando PPVs…"
                  : "Cadastre o PPV em Configurações › Parametrizações para ver o comparativo."
                : !loaded
                  ? status || "—"
                  : "Nenhum CT-e do filtro tem PPV cadastrado para a filial e a UF de destino."
            }
          />
        </div>
      </div>

      {cards.length > 0 && (
        <section className="fcards" aria-label="Filiais por UF">
          {cards.map((c) => {
            const pct = c.audited ? (c.conformes / c.audited) * 100 : 0;
            return (
              <button
                key={c.uf}
                type="button"
                className={`fcard ${ufs.includes(c.uf) ? "on" : ""}`}
                onClick={(e) => setUfs((u) => toggleSelection(u, c.uf, e.ctrlKey || e.metaKey))}
                title="Clique filtra a UF · Ctrl+clique soma ou tira"
              >
                <span className="fcard-head">
                  <b>{c.uf}</b>
                  <span>
                    {fmtInt(c.ctes)} CT-e(s) · {fmtInt(c.carriers)} transp.
                  </span>
                </span>
                <span className="fcard-val">{fmtBrlShort(c.freight)}</span>
                <Sparkline values={c.series} />
                <span className="split" aria-hidden="true">
                  <i className="verde" style={{ width: `${pct}%` }} />
                  <i className="vermelho" style={{ width: `${c.audited ? 100 - pct : 0}%` }} />
                </span>
                <span className="fcard-foot">
                  {c.audited
                    ? `${fmtInt(c.conformes)} conformes · ${fmtInt(c.divergent)} com divergência`
                    : "Nenhum CT-e auditado"}
                </span>
              </button>
            );
          })}
        </section>
      )}

      <div className="panel">
        <div className="panel-head">
          <div>
            <div className="panel-title">
              <HelpLabel
                label="Insights da auditoria"
                help="Pontos de atenção calculados pelas regras sobre os CT-es do filtro."
              />
            </div>
            <div className="panel-sub">Pontos de atenção gerados pelas regras</div>
          </div>
        </div>
        <div className="panel-body insights-grid">
          {insights.length ? (
            insights.map((i) => (
              <div className={`insight ${i.tone}`} key={i.title}>
                <b>{i.title}</b>
                <p>{i.text}</p>
              </div>
            ))
          ) : (
            <div className="empty">
              {loaded ? "Nenhum ponto de atenção no período." : status || "—"}
            </div>
          )}
        </div>
      </div>

      <div className="panel table-panel">
        <div className="panel-head">
          <div>
            <div className="panel-title">
              <HelpLabel
                label="Últimas ocorrências"
                help="Alertas mais recentes dentro dos filtros. A lista completa e o tratamento ficam na Central de Alertas."
              />
            </div>
            <div className="panel-sub">Alertas de auditoria aplicáveis aos filtros</div>
          </div>
          <Button variant="approved" size="approved" className="btn btn-sm" asChild>
            <Link to="/central-alertas">Ver central de alertas →</Link>
          </Button>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>
                  <HelpLabel label="Data" help={helpFor("Data", "overview")} />
                </th>
                <th>
                  <HelpLabel label="Transportadora" help={helpFor("Transportadora", "overview")} />
                </th>
                <th>
                  <HelpLabel label="Filial" help={helpFor("Filial", "overview")} />
                </th>
                <th>
                  <HelpLabel label="Ocorrência" help={helpFor("Ocorrência", "overview")} />
                </th>
                <th>
                  <HelpLabel label="Documento" help={helpFor("Documento", "overview")} />
                </th>
                <th>
                  <HelpLabel
                    label="Valor / referência"
                    help={helpFor("Valor / referência", "overview")}
                  />
                </th>
                <th>
                  <HelpLabel label="Criticidade" help={helpFor("Criticidade", "overview")} />
                </th>
              </tr>
            </thead>
            <tbody>
              {stats.latest.length ? (
                stats.latest.map((r) => {
                  const diff = cteDifference(r);
                  const severity = alertSeverity(r);
                  return (
                    <tr
                      key={r.id}
                      className="clickrow"
                      tabIndex={0}
                      onClick={() => onOpenCte(r)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          onOpenCte(r);
                        }
                      }}
                    >
                      <td>{r.issuedAt}</td>
                      <td>{shortCarrier(r)}</td>
                      <td>{r.branch}</td>
                      <td className="alert-desc">{r.status}</td>
                      <td>CT-e {r.number}</td>
                      <td className={diff ? "diff-alert" : undefined}>
                        {diff === null ? "—" : brl(diff)}
                      </td>
                      <td>
                        <span
                          className={`tag ${severity === "Alta" ? "red" : severity === "Média" ? "amber" : "gray"}`}
                        >
                          {severity}
                        </span>
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={7} className="empty">
                    {loaded ? "Nenhum alerta no período." : status || "—"}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
