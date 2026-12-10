import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Link } from "@tanstack/react-router";
import { Download, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuditData } from "./AuditData";
import { useAuditSession } from "./AuditSession";
import { cteHasAlert, formatFreight, type CteRecord } from "./cte-detail-data";
import { listOverviewCtes } from "@/lib/cte-source.functions";
import { auditCte } from "@/lib/cte-audit";
import { linkInvoices } from "@/lib/cte-mapping";
import { errorMessage } from "@/lib/audit-schemas";
import { auditInvoice } from "@/lib/invoice-audit";
import { alertSeverity, cteDifference, overviewStats } from "@/lib/overview-stats";
import { buildXlsx } from "@/lib/xlsx";

type Filters = { from: string; to: string; carrier: string; branch: string };

const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const num = (v: number) => v.toLocaleString("pt-BR");
const dateBr = (v: string | undefined) => (v ? v.split("-").reverse().join("/") : "—");

/** Período inicial: do primeiro dia do mês anterior até hoje (horário de Brasília). */
export function defaultOverviewPeriod(now = new Date()): { from: string; to: string } {
  const to = now.toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
  const [y, m] = to.split("-").map(Number) as [number, number];
  const from = m === 1 ? `${y - 1}-12-01` : `${y}-${String(m - 1).padStart(2, "0")}-01`;
  return { from, to };
}

function exportOverview(records: CteRecord[], period: Filters) {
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

/** Barras horizontais (uma série): rótulo, barra proporcional ao maior valor e o número. */
function RankBars({
  rows,
  empty,
  label,
}: {
  rows: { label: string; value: number; title: string }[];
  empty: string;
  label: string;
}) {
  if (!rows.length) return <div className="empty">{empty}</div>;
  const peak = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ol className="rank-bars" aria-label={label}>
      {rows.map((r) => (
        <li key={r.label} title={r.title}>
          <span className="rank-label">{r.label}</span>
          <span className="rank-track">
            <span className="rank-fill" style={{ width: `${(r.value / peak) * 100}%` }} />
          </span>
          <b className="rank-value">{num(r.value)}</b>
        </li>
      ))}
    </ol>
  );
}

/**
 * Visão Geral: indicadores dos CT-es importados e das faturas no período escolhido. Os filtros
 * só consultam ao clicar em Buscar; cada CT-e é auditado pela tabela de frete vigente.
 */
export function Overview({ onOpenCte }: { onOpenCte: (record: CteRecord) => void }) {
  const { data } = useAuditData();
  const { user } = useAuditSession();
  const fetchCtes = useServerFn(listOverviewCtes);
  const initial = useMemo(() => ({ ...defaultOverviewPeriod(), carrier: "", branch: "" }), []);
  const [draft, setDraft] = useState<Filters>(initial);
  const [applied, setApplied] = useState<Filters>(initial);
  const [nonce, setNonce] = useState(0);
  const enabled = Boolean(user) && data.roles.length > 0;

  const carrierCnpj = data.carriers.find((c) => c.id === applied.carrier)?.cnpj;
  const branchCnpj = data.branches.find((b) => b.id === applied.branch)?.cnpj;
  const query = useQuery({
    queryKey: [
      "overview-ctes",
      applied.from,
      applied.to,
      carrierCnpj ?? "",
      branchCnpj ?? "",
      nonce,
    ],
    queryFn: () =>
      fetchCtes({ data: { from: applied.from, to: applied.to, carrierCnpj, branchCnpj } }),
    enabled,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
    retry: false,
  });

  const audited = useMemo(
    () =>
      linkInvoices(query.data?.records ?? [], data.items, data.invoices).map((r) =>
        auditCte(r, data),
      ),
    [query.data, data],
  );
  const stats = useMemo(() => overviewStats(audited, applied), [audited, applied]);

  // Faturas emitidas no período, da transportadora e da filial escolhidas.
  const invoices = data.invoices.filter(
    (v) =>
      v.issued_on >= applied.from &&
      v.issued_on <= applied.to &&
      (!applied.carrier || v.carrier_id === applied.carrier) &&
      (!applied.branch ||
        data.items.some((i) => i.invoice_id === v.id && i.branch_id === applied.branch)),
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

  const pendingFilters = JSON.stringify(draft) !== JSON.stringify(applied);
  const search = () => {
    if (draft.from > draft.to) return;
    if (pendingFilters) setApplied(draft);
    else setNonce((n) => n + 1);
  };
  const loaded = Boolean(query.data);
  const kpi = (value: string) => (loaded ? value : query.isFetching ? "…" : "—");
  const peak = Math.max(1, ...stats.months.map((m) => m.ctes));
  const status = !user
    ? "Entre para consultar os indicadores."
    : !data.roles.length
      ? "Acesso pendente de autorização do administrador."
      : query.isFetching
        ? "Consultando e auditando os CT-es do período…"
        : query.error
          ? errorMessage(query.error)
          : pendingFilters
            ? "Filtros alterados · clique em Buscar"
            : loaded
              ? `${dateBr(applied.from)} a ${dateBr(applied.to)} · ${num(stats.ctes)} CT-e(s)${query.data?.truncated ? " (limite de 20.000 atingido: reduza o período)" : ""}`
              : "";

  const insights = [
    stats.above.count > 0 && {
      title: `${num(stats.above.count)} CT-e(s) cobrados acima da tabela`,
      text: `Diferença total de ${brl(stats.above.amount)} a favor da transportadora.`,
    },
    stats.below.count > 0 && {
      title: `${num(stats.below.count)} CT-e(s) cobrados abaixo da tabela`,
      text: `Diferença total de ${brl(stats.below.amount)}. Confira se a tabela cadastrada está atualizada.`,
    },
    stats.pending > 0 && {
      title: `${num(stats.pending)} CT-e(s) sem auditoria concluída`,
      text: "Sem tabela vigente ou com dados faltando no CT-e. Veja o motivo na Central de Alertas.",
    },
    stats.topCarrier && {
      title: `Transportadora com mais alertas: ${stats.topCarrier.name}`,
      text: `${num(stats.topCarrier.alerts)} alerta(s) no período.`,
    },
    (waiting > 0 || missing > 0) && {
      title: `${num(missing)} CT-e(s) de fatura ainda não importados`,
      text: `${num(waiting)} fatura(s) aguardando a importação de todos os CT-es.`,
    },
    stats.open > 0 && {
      title: `${num(stats.open)} CT-e(s) sem fatura`,
      text: "CT-es recebidos no período que ainda não estão em nenhuma fatura importada.",
    },
  ].filter((i): i is { title: string; text: string } => Boolean(i));

  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">CONTROLE E CONFORMIDADE</div>
          <h1>Visão Geral</h1>
          <p className="subtitle">
            Conciliação de CT-es, faturas e tabelas comerciais das transportadoras.
          </p>
        </div>
        <div className="actions">
          <Button
            variant="approved"
            size="approved"
            type="button"
            className="btn"
            disabled={!audited.length}
            onClick={() => exportOverview(audited, applied)}
          >
            <Download />
            Exportar dados
          </Button>
          <Button variant="approved" size="approved" className="btn btn-primary" asChild>
            <Link to="/importar-faturas">＋ Importar fatura</Link>
          </Button>
        </div>
      </div>
      <form
        className="filters"
        onSubmit={(e) => {
          e.preventDefault();
          search();
        }}
      >
        <span className="filter-title">Filtros executivos</span>
        <div className="field">
          <label htmlFor="ov-from">Período inicial</label>
          <input
            id="ov-from"
            type="date"
            value={draft.from}
            max={draft.to}
            onChange={(e) => setDraft((d) => ({ ...d, from: e.target.value }))}
          />
        </div>
        <div className="field">
          <label htmlFor="ov-to">Período final</label>
          <input
            id="ov-to"
            type="date"
            value={draft.to}
            min={draft.from}
            onChange={(e) => setDraft((d) => ({ ...d, to: e.target.value }))}
          />
        </div>
        <div className="field">
          <label htmlFor="ov-carrier">Transportadora</label>
          <select
            id="ov-carrier"
            value={draft.carrier}
            onChange={(e) => setDraft((d) => ({ ...d, carrier: e.target.value }))}
          >
            <option value="">Todas</option>
            {data.carriers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.legal_name}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="ov-branch">Filial Rede ANCORA</label>
          <select
            id="ov-branch"
            value={draft.branch}
            onChange={(e) => setDraft((d) => ({ ...d, branch: e.target.value }))}
          >
            <option value="">Todas</option>
            {data.branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </div>
        <span className="cte-search-actions">
          <Button
            type="submit"
            variant="approved"
            size="approved"
            className="btn btn-primary"
            disabled={!enabled || query.isFetching || draft.from > draft.to}
          >
            <Search aria-hidden="true" />
            {query.isFetching ? "Buscando…" : "Buscar"}
          </Button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              setDraft(initial);
              setApplied(initial);
            }}
          >
            Limpar filtros
          </button>
          <span className="filter-meta" role="status">
            {status}
          </span>
        </span>
      </form>
      <div className="kpis kpis-overview">
        <div className="kpi">
          <div className="kpi-label">CT-es na base</div>
          <div className="kpi-val">{kpi(num(stats.ctes))}</div>
          <div className="kpi-foot">Documentos recebidos no período</div>
        </div>
        <div className="kpi green">
          <div className="kpi-label">CT-es auditados</div>
          <div className="kpi-val">{kpi(num(stats.audited))}</div>
          <div className="kpi-foot">Comparados com a tabela vigente</div>
        </div>
        <div className="kpi amber">
          <div className="kpi-label">CT-es sem auditoria</div>
          <div className="kpi-val">{kpi(num(stats.unaudited))}</div>
          <div className="kpi-foot">Sem tabela vigente ou com dados faltando</div>
        </div>
        <div className="kpi green">
          <div className="kpi-label">CT-es associados a faturas</div>
          <div className="kpi-val">{kpi(num(stats.linked))}</div>
          <div className="kpi-foot">Com vínculo identificado</div>
        </div>
        <div className="kpi amber">
          <div className="kpi-label">CT-es sem fatura</div>
          <div className="kpi-val">{kpi(num(stats.open))}</div>
          <div className="kpi-foot">Aguardando conciliação</div>
        </div>
        <div className="kpi red">
          <div className="kpi-label">Alertas de auditoria</div>
          <div className="kpi-val">{kpi(num(stats.alerts))}</div>
          <div className="kpi-foot">Divergências e auditorias pendentes</div>
        </div>
        <div className="kpi">
          <div className="kpi-label">Valor faturado</div>
          <div className="kpi-val">{data.invoices.length || loaded ? brl(invoiced) : "—"}</div>
          <div className="kpi-foot">{num(invoices.length)} fatura(s) emitida(s) no período</div>
        </div>
      </div>
      <div className="panels">
        <div className="panel">
          <div className="panel-head">
            <div>
              <div className="panel-title">Volume de CT-es e alertas</div>
              <div className="panel-sub">CT-es recebidos e alertas por mês de emissão</div>
            </div>
            <span className="tag">Visão mensal</span>
          </div>
          <div className="panel-body">
            <div className="chart">
              {stats.months.map((m) => (
                <div
                  className="month-col"
                  key={m.key}
                  title={`${m.label}: ${num(m.ctes)} CT-e(s), ${num(m.alerts)} alerta(s)`}
                >
                  <div className="bars">
                    <div className="bar blue" style={{ height: `${(m.ctes / peak) * 100}%` }} />
                    <div className="bar alert" style={{ height: `${(m.alerts / peak) * 100}%` }} />
                  </div>
                  <div className="month">
                    {m.label}
                    {loaded && <b className="month-count">{num(m.ctes)}</b>}
                  </div>
                </div>
              ))}
            </div>
            <div className="chart-legend">
              <span>
                <i className="approved-inline-10" />
                CT-es recebidos
              </span>
              <span>
                <i className="approved-inline-11" />
                Alertas identificados
              </span>
            </div>
          </div>
        </div>
        <div className="panel">
          <div className="panel-head">
            <div>
              <div className="panel-title">Insights da auditoria</div>
              <div className="panel-sub">Pontos de atenção gerados pelas regras</div>
            </div>
            <span className="tag amber">Análise</span>
          </div>
          <div className="panel-body">
            {insights.length ? (
              insights.map((i) => (
                <div className="insight" key={i.title}>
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
      </div>
      <div className="panels panels-even">
        <div className="panel">
          <div className="panel-head">
            <div>
              <div className="panel-title">Transportadoras com mais erros</div>
              <div className="panel-sub">
                CT-es auditados com divergência da tabela, por transportadora (10 maiores)
              </div>
            </div>
            <span className="tag red">Só auditados</span>
          </div>
          <div className="panel-body">
            <RankBars
              label="CT-es com erro por transportadora"
              empty={loaded ? "Nenhum CT-e auditado com erro no período." : status || "—"}
              rows={stats.carrierErrors.map((c) => ({
                label: c.name,
                value: c.errors,
                title: `${c.name}: ${num(c.errors)} de ${num(c.audited)} CT-e(s) auditados com erro (${Math.round((c.errors / c.audited) * 100)}%)`,
              }))}
            />
          </div>
        </div>
        <div className="panel">
          <div className="panel-head">
            <div>
              <div className="panel-title">Tipos de erro</div>
              <div className="panel-sub">
                CT-es auditados por componente que não bateu com a tabela
              </div>
            </div>
            <span className="tag red">Só auditados</span>
          </div>
          <div className="panel-body">
            <RankBars
              label="CT-es por tipo de erro"
              empty={loaded ? "Nenhum CT-e auditado com erro no período." : status || "—"}
              rows={stats.errorTypes.map((e) => ({
                label: e.label,
                value: e.ctes,
                title: `${e.label}: ${num(e.ctes)} CT-e(s)`,
              }))}
            />
          </div>
        </div>
      </div>
      <div className="panel table-panel">
        <div className="panel-head">
          <div>
            <div className="panel-title">Últimas ocorrências</div>
            <div className="panel-sub">Alertas de auditoria aplicáveis aos filtros executivos</div>
          </div>
          <Button variant="approved" size="approved" className="btn btn-sm" asChild>
            <Link to="/central-alertas">Ver central de alertas →</Link>
          </Button>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Data</th>
                <th>Transportadora</th>
                <th>Filial</th>
                <th>Ocorrência</th>
                <th>Documento</th>
                <th>Valor / referência</th>
                <th>Criticidade</th>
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
                      className="clickrow cte-alert"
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
                      <td>{r.carrier}</td>
                      <td>{r.branch}</td>
                      <td className="alert-desc">{r.status}</td>
                      <td>CT-e {r.number}</td>
                      <td>{diff === null ? "—" : brl(diff)}</td>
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
