import { useDeferredValue, useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { AlertTriangle, Download, FileText, Plus, X } from "lucide-react";
import { useAuditData } from "./AuditData";
import { useAuditSession } from "./AuditSession";
import { SectionHead } from "./DashShell";
import { fmtBrl, fmtInt } from "./DashCharts";
import type { CteRecord } from "./cte-detail-data";
import { listOverviewCtes } from "@/lib/cte-source.functions";
import { listOccurrences } from "@/lib/occurrence.functions";
import { listSavingInitiatives, saveSavingInitiative } from "@/lib/saving.functions";
import { errorMessage } from "@/lib/audit-schemas";
import { tariffRoute } from "@/lib/cte-audit";
import { buildXlsx } from "@/lib/xlsx";
import { buildSavingReport } from "@/lib/saving-report";
import { downloadHtml } from "@/lib/report-html";
import {
  ORIGIN_NAMES,
  FEE_GROUPS,
  SCOPE_NAMES,
  feeLabel,
  initiativeFees,
  activeMonths,
  annualize,
  auditSavingItems,
  capture,
  carrierRecords,
  compare,
  initiativeMonths,
  initiativeStatus,
  monthRange,
  simulateAdjustment,
  sumMonths,
  tablesFor,
  type AdjustScope,
  type AuditSavingItem,
  type InitiativeKind,
  type InitiativeMonth,
  type SavingInitiative,
  type SavingOrigin,
} from "@/lib/saving";

/**
 * Aba Saving: economia realizada (medida nos CT-es reais) e projetada (simulada antes da
 * vigência) por auditoria, troca de transportadora, BID e negociação de reajuste. Os custos
 * saem do motor da auditoria; nada é estimado fora dele. A auditoria usa as ocorrências da
 * Central de Alertas; as demais origens dependem das iniciativas gravadas no banco (pedido à
 * Lovable). Sem o banco, a tela mostra o que é calculável e não permite registrar.
 */

const ORIGINS: SavingOrigin[] = ["auditoria", "troca", "bid", "reajuste"];
const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const monthLabel = (key: string) => `${MESES[Number(key.slice(5, 7)) - 1]}/${key.slice(2, 4)}`;
const todayBr = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
const dateBr = (iso: string) => iso.split("-").reverse().join("/");
const digits = (v: string | undefined | null) => (v ?? "").replace(/\D/g, "");
const pct = (v: number, d = 1) =>
  `${v.toLocaleString("pt-BR", { minimumFractionDigits: d, maximumFractionDigits: d })}%`;
const toNum = (v: string) => {
  const n = Number(v.trim().replace(",", "."));
  return v.trim() !== "" && Number.isFinite(n) ? n : null;
};
const mil = (v: number) =>
  Math.abs(v) >= 1e6
    ? `R$ ${(v / 1e6).toLocaleString("pt-BR", { maximumFractionDigits: 1, minimumFractionDigits: 1 })} mi`
    : Math.abs(v) >= 1e4
      ? `R$ ${(v / 1e3).toLocaleString("pt-BR", { maximumFractionDigits: 1, minimumFractionDigits: 1 })} mil`
      : fmtBrl(v);

/** Primeiro dia do mês `n` meses antes de `day`. */
function monthsBack(day: string, n: number) {
  const [y, m] = day.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1 - n, 1)).toISOString().slice(0, 10);
}
/** Meses (fracionados) entre dois dias, para anualizar a base. */
const spanMonths = (from: string, to: string) =>
  Math.max(
    1,
    (Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000 / 30.4375,
  );

function download(name: string, rows: string[][], widths: number[]) {
  const bytes = buildXlsx("Saving", rows, widths);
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
      {children}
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
  options: { value: T; label: ReactNode }[];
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

const Dot = ({ origin }: { origin: SavingOrigin }) => (
  <i className={`sav-dot sav-${origin}`} aria-hidden />
);

/** Linha da tabela: uma iniciativa registrada ou a auditoria de uma transportadora/filial. */
type Row = {
  id: string;
  origin: SavingOrigin;
  name: string;
  carriers: string;
  branch: string;
  start: string;
  projected: number;
  projectedNote: string;
  realized: number;
  capture: number | null;
  status: "vigente" | "projetada" | "confirmada";
  init?: SavingInitiative;
  months?: Map<string, InitiativeMonth>;
  audit?: { resolved: number; open: number; openValue: number; total: number };
};

const STATUS_NAMES: Record<Row["status"], string> = {
  vigente: "Em captura",
  projetada: "Projetada",
  confirmada: "Confirmada",
};

export function SavingWorkspace() {
  const { data, canWrite } = useAuditData();
  const { user } = useAuditSession();
  const queryClient = useQueryClient();
  const fetchCtes = useServerFn(listOverviewCtes);
  const fetchOccurrences = useServerFn(listOccurrences);
  const fetchInitiatives = useServerFn(listSavingInitiatives);
  const saveInitiative = useServerFn(saveSavingInitiative);
  const enabled = Boolean(user) && data.roles.length > 0;
  const today = todayBr();
  // Base: o mês atual e os 5 anteriores (os mesmos meses do período "6 meses"). Do dia 1º do
  // primeiro mês até hoje são no máximo 184 dias, dentro do limite de 186 da consulta de CT-es.
  const windowFrom = monthsBack(today, 5);

  const ctes = useQuery({
    queryKey: ["saving-ctes", windowFrom, today],
    queryFn: () => fetchCtes({ data: { from: windowFrom, to: today } }),
    enabled,
    staleTime: 10 * 60_000,
    refetchOnWindowFocus: false,
    retry: false,
  });
  const occurrences = useQuery({
    queryKey: ["occurrences", user?.id],
    queryFn: () => fetchOccurrences(),
    enabled,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
  const initiatives = useQuery({
    queryKey: ["saving-initiatives", user?.id],
    queryFn: () => fetchInitiatives(),
    enabled,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
  const initiativesAvailable = initiatives.data?.available ?? false;
  const occurrencesAvailable = occurrences.data?.available ?? false;

  const [period, setPeriod] = useState<"3" | "6">("6");
  const [branchId, setBranchId] = useState("");
  const [carrierId, setCarrierId] = useState("");
  const [origin, setOrigin] = useState<SavingOrigin | "">("");
  const [statusFilter, setStatusFilter] = useState<Row["status"] | "">("");
  const [selected, setSelected] = useState<string | null>(null);
  const [modal, setModal] = useState(false);

  const records = useMemo(() => ctes.data?.records ?? [], [ctes.data]);
  const byKey = useMemo(() => new Map(records.map((r) => [r.key, r])), [records]);
  const carrierById = useMemo(() => new Map(data.carriers.map((c) => [c.id, c])), [data.carriers]);
  const carrierName = (id: string) => {
    const c = carrierById.get(id);
    return c ? c.display_name || c.legal_name : "Transportadora";
  };
  const branchName = (id: string | null) =>
    id ? (data.branches.find((b) => b.id === id)?.name ?? "Filial") : "Todas as filiais";
  const carrierOfCnpj = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of data.carriers) if (digits(c.cnpj)) map.set(digits(c.cnpj), c.id);
    return map;
  }, [data.carriers]);

  const keys = useMemo(
    () => monthRange(monthsBack(today, Number(period) - 1), today),
    [today, period],
  );
  const future = useMemo(() => {
    const [y, m] = today.split("-").map(Number) as [number, number];
    return monthRange(
      new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10),
      new Date(Date.UTC(y, m + 5, 1)).toISOString().slice(0, 10),
    );
  }, [today]);

  // Realizado de cada iniciativa, mês a mês (motor da auditoria sobre os CT-es reais).
  const initMonths = useMemo(() => {
    const map = new Map<string, Map<string, InitiativeMonth>>();
    for (const i of initiatives.data?.rows ?? []) map.set(i.id, initiativeMonths(i, records, data));
    return map;
  }, [initiatives.data, records, data]);

  // Auditoria: ocorrências de cobrança acima da tabela, ligadas ao CT-e para filial e transportadora.
  const auditItems = useMemo(() => {
    return auditSavingItems(occurrences.data?.rows ?? []).map((item) => {
      const r = byKey.get(item.cte_key);
      return {
        ...item,
        branchId: r?.source ? (tariffRoute(data, r.source).branch?.id ?? "") : "",
        carrierId: r?.source ? (carrierOfCnpj.get(digits(r.source.carrierCnpj)) ?? "") : "",
      };
    });
  }, [occurrences.data, byKey, data, carrierOfCnpj]);

  const rows = useMemo<Row[]>(() => {
    const list: Row[] = [];
    for (const init of initiatives.data?.rows ?? []) {
      if (branchId && init.branch_id && init.branch_id !== branchId) continue;
      if (carrierId && init.carrier_from_id !== carrierId && init.carrier_to_id !== carrierId)
        continue;
      const months = initMonths.get(init.id) ?? new Map();
      const realized = sumMonths(months, keys).saving;
      const status = initiativeStatus(init, today);
      list.push({
        id: init.id,
        origin: init.kind,
        name: init.name,
        carriers:
          init.kind === "reajuste"
            ? carrierName(init.carrier_to_id)
            : `${carrierName(init.carrier_from_id)} → ${carrierName(init.carrier_to_id)}`,
        branch: branchName(init.branch_id),
        start: init.start_on,
        projected: init.projected_12m,
        projectedNote: "",
        realized,
        capture: capture(realized, init.projected_12m, activeMonths(init, keys)),
        status,
        init,
        months,
      });
    }
    // Auditoria agrupada por transportadora e filial.
    const groups = new Map<string, (AuditSavingItem & { branchId: string; carrierId: string })[]>();
    for (const item of auditItems) {
      if (branchId && item.branchId !== branchId) continue;
      if (carrierId && item.carrierId !== carrierId) continue;
      const k = `${item.carrierId || item.carrier}|${item.branchId || item.branch}`;
      groups.set(k, [...(groups.get(k) ?? []), item]);
    }
    for (const [k, items] of groups) {
      const resolvedIn = items.filter((i) => i.status === "RESOLVIDO" && keys.includes(i.month));
      const open = items.filter((i) => i.status !== "RESOLVIDO");
      const first = items[0]!;
      if (!resolvedIn.length && !open.length) continue;
      list.push({
        id: `auditoria:${k}`,
        origin: "auditoria",
        name: "Cobranças acima da tabela resolvidas",
        carriers: first.carrierId ? carrierName(first.carrierId) : first.carrier,
        branch: first.branchId ? branchName(first.branchId) : first.branch,
        start: "",
        projected: open.reduce((t, i) => t + i.amount, 0),
        projectedNote: "em contestação",
        realized: resolvedIn.reduce((t, i) => t + i.amount, 0),
        capture: null,
        status: "confirmada",
        audit: {
          resolved: items.filter((i) => i.status === "RESOLVIDO").length,
          open: open.length,
          openValue: open.reduce((t, i) => t + i.amount, 0),
          total: items.length,
        },
      });
    }
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initiatives.data, initMonths, auditItems, keys, branchId, carrierId, today, data]);

  const shown = rows.filter((r) => !origin || r.origin === origin);
  const tableRows = shown
    .filter((r) => !statusFilter || r.status === statusFilter)
    .sort((a, b) => b.realized - a.realized || b.projected - a.projected);
  const inits = shown.filter((r) => r.init);
  const realized = shown.reduce((t, r) => t + r.realized, 0);
  const projVigente = inits
    .filter((r) => r.status === "vigente")
    .reduce((t, r) => t + r.projected, 0);
  const projFutura = inits
    .filter((r) => r.status === "projetada")
    .reduce((t, r) => t + r.projected, 0);
  const contestacao = shown
    .filter((r) => r.audit)
    .reduce((t, r) => t + (r.audit?.openValue ?? 0), 0);
  const withCapture = inits.filter((r) => r.capture !== null);
  const expected = withCapture.reduce(
    (t, r) => t + (r.projected / 12) * activeMonths(r.init!, keys),
    0,
  );
  const captureAll =
    expected > 0 ? withCapture.reduce((t, r) => t + r.realized, 0) / expected : null;
  const low = withCapture.filter((r) => (r.capture ?? 1) < 0.85);

  // Gráfico: realizado por mês e origem; meses seguintes com o projetado das iniciativas.
  const chart = useMemo(() => {
    const months = [...keys, ...future];
    return months.map((m) => {
      const values = {} as Record<SavingOrigin, number>;
      for (const o of ORIGINS) values[o] = 0;
      const projected = m > today.slice(0, 7);
      for (const r of shown) {
        if (r.origin === "auditoria") {
          if (projected) continue;
          const items = auditItems.filter(
            (i) =>
              i.status === "RESOLVIDO" &&
              i.month === m &&
              (!branchId || i.branchId === branchId) &&
              (!carrierId || i.carrierId === carrierId),
          );
          values.auditoria += items.reduce((t, i) => t + i.amount, 0);
        } else if (projected) {
          if (r.init && r.init.start_on.slice(0, 7) <= m) values[r.origin] += r.projected / 12;
        } else values[r.origin] += r.months?.get(m)?.saving ?? 0;
      }
      return { key: m, projected, values };
    });
  }, [keys, future, shown, auditItems, branchId, carrierId, today]);

  const cards = ORIGINS.map((o) => {
    const list = rows.filter((r) => r.origin === o);
    const real = list.reduce((t, r) => t + r.realized, 0);
    const proj = list.reduce((t, r) => t + r.projected, 0);
    const cap = list.filter((r) => r.capture !== null);
    const exp = cap.reduce((t, r) => t + (r.projected / 12) * activeMonths(r.init!, keys), 0);
    return {
      origin: o,
      list,
      real,
      proj,
      capture: exp > 0 ? cap.reduce((t, r) => t + r.realized, 0) / exp : null,
    };
  });

  const selectedRow = rows.find((r) => r.id === selected) ?? null;
  const loadingAny = ctes.isLoading || occurrences.isLoading || initiatives.isLoading;
  const errorAny = ctes.error ?? occurrences.error ?? initiatives.error;

  const exportRows = () =>
    download(
      `saving-${today}.xlsx`,
      [
        [
          "Iniciativa",
          "Origem",
          "Transportadora",
          "Filial",
          "Início",
          "Projetado 12 meses (R$)",
          "Realizado no período (R$)",
          "Captura",
          "Status",
        ],
        ...tableRows.map((r) => [
          r.name,
          ORIGIN_NAMES[r.origin],
          r.carriers,
          r.branch,
          r.start ? dateBr(r.start) : "",
          r.projected.toFixed(2),
          r.realized.toFixed(2),
          r.capture === null ? "" : pct(r.capture * 100),
          STATUS_NAMES[r.status],
        ]),
      ],
      [40, 22, 34, 24, 12, 18, 18, 10, 14],
    );

  // Relatório de saving: realizado e previsto com os filtros da tela, para enviar à gestão.
  const exportReport = () => {
    const detailOf = (r: Row) => {
      const i = r.init;
      if (!i) return r.audit ? `${r.audit.resolved} resolvida(s) · ${r.audit.open} em aberto` : "";
      if (i.kind !== "reajuste") return i.notes ?? "";
      const fees = i.scope === "nao_linear" ? (i.fees ?? []).map(feeLabel).join(", ") : "";
      return `pedido ${pct(i.requested_pct ?? 0)} → negociado ${pct(i.negotiated_pct ?? 0)} · ${fees ? `não linear: ${fees}` : "linear"}`;
    };
    const filters = [
      branchId ? branchName(branchId) : "Todas as filiais",
      carrierId ? carrierName(carrierId) : "todas as transportadoras",
      origin ? ORIGIN_NAMES[origin] : "todas as origens",
    ].join(" · ");
    const html = buildSavingReport({
      generatedAt: new Date(),
      from: `${keys[0]}-01`,
      to: today,
      filters,
      rows: tableRows.map((r) => ({
        origin: r.origin,
        name: r.name,
        carriers: r.carriers,
        branch: r.branch,
        start: r.start,
        projected: r.projected,
        realized: r.realized,
        capture: r.capture,
        status: STATUS_NAMES[r.status],
        detail: detailOf(r),
      })),
      months: chart,
      realized,
      projectedActive: projVigente,
      projectedFuture: projFutura,
      contested: contestacao,
      capture: captureAll,
      initiativesAvailable,
    });
    downloadHtml(`relatorio-saving-${today}.html`, html);
  };

  return (
    <div className="sav">
      <SectionHead
        title="Saving de Frete"
        text="Quanto foi economizado (realizado) e quanto vai economizar (projetado) com troca de transportadora, BID, negociação de reajuste e correções da auditoria. Cada valor compara o que seria pago sem a iniciativa com o que é pago, sobre os mesmos CT-es."
        actions={
          <div className="bid-actions">
            <button className="btn" type="button" onClick={exportRows} disabled={!tableRows.length}>
              <Download size={15} /> Exportar Excel
            </button>
            <button
              className="btn"
              type="button"
              onClick={exportReport}
              disabled={loadingAny || (!tableRows.length && !realized)}
              title="Relatório em HTML com o saving realizado e previsto, para enviar à gestão"
            >
              <FileText size={15} /> Gerar relatório de saving
            </button>
            <button
              className="btn btn-primary"
              type="button"
              onClick={() => setModal(true)}
              disabled={!initiativesAvailable || !canWrite}
              title={
                !initiativesAvailable
                  ? "Aguardando a tabela de iniciativas no banco"
                  : !canWrite
                    ? "Seu perfil não pode registrar iniciativas"
                    : undefined
              }
            >
              <Plus size={15} /> Nova iniciativa
            </button>
          </div>
        }
      />

      {errorAny && (
        <div className="bid-note sav-warn">
          <AlertTriangle size={15} /> {errorMessage(errorAny)}
        </div>
      )}

      <div className="panel sav-filters">
        <div className="bid-filters">
          <label className="bid-field">
            <span>Período</span>
            <select value={period} onChange={(e) => setPeriod(e.target.value as "3" | "6")}>
              <option value="6">Últimos 6 meses</option>
              <option value="3">Últimos 3 meses</option>
            </select>
          </label>
          <label className="bid-field">
            <span>Filial</span>
            <select value={branchId} onChange={(e) => setBranchId(e.target.value)}>
              <option value="">Todas as filiais</option>
              {data.branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
          <label className="bid-field">
            <span>Transportadora</span>
            <select value={carrierId} onChange={(e) => setCarrierId(e.target.value)}>
              <option value="">Todas</option>
              {[...data.carriers]
                .sort((a, b) => carrierName(a.id).localeCompare(carrierName(b.id)))
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {carrierName(c.id)}
                  </option>
                ))}
            </select>
          </label>
          <div className="bid-field sav-origin-field">
            <span>Origem</span>
            <Seg
              label="Origem"
              value={origin}
              onChange={setOrigin}
              options={[
                { value: "", label: "Todas" },
                ...ORIGINS.map((o) => ({
                  value: o,
                  label: (
                    <>
                      <Dot origin={o} />{" "}
                      {o === "reajuste" ? "Reajuste" : o === "troca" ? "Troca" : ORIGIN_NAMES[o]}
                    </>
                  ),
                })),
              ]}
            />
          </div>
        </div>
      </div>

      <div className="kpis sav-kpis">
        <div className="kpi green">
          <div className="kpi-label">Saving realizado · {period} meses</div>
          <div className="kpi-val">{loadingAny ? "…" : mil(realized)}</div>
          <div className="kpi-foot">
            {fmtInt(shown.filter((r) => r.realized).length)} iniciativa(s) com resultado no período
          </div>
        </div>
        <div className="kpi">
          <div className="kpi-label">Saving projetado · 12 meses</div>
          <div className="kpi-val">
            {initiativesAvailable ? mil(projVigente + projFutura) : "—"}
          </div>
          <div className="kpi-foot">
            {initiativesAvailable
              ? `em vigor ${mil(projVigente)} · ainda não vigente ${mil(projFutura)}`
              : "Aguardando a tabela de iniciativas no banco"}
          </div>
        </div>
        <div className="kpi amber">
          <div className="kpi-label">Auditoria em contestação</div>
          <div className="kpi-val">{occurrencesAvailable ? mil(contestacao) : "—"}</div>
          <div className="kpi-foot">
            {occurrencesAvailable
              ? "Cobrado acima da tabela, pendente ou em análise: entra no realizado quando resolvido"
              : "Aguardando a tabela de ocorrências no banco"}
          </div>
        </div>
        <div className={`kpi ${low.length ? "red" : "green"}`}>
          <div className="kpi-label">Captura do projetado</div>
          <div className="kpi-val">{captureAll === null ? "—" : pct(captureAll * 100)}</div>
          <div className="kpi-foot">
            {captureAll === null
              ? "Sem troca, BID ou reajuste em vigor no filtro"
              : low.length
                ? `${low.length} iniciativa(s) abaixo de 85%`
                : "Todas as iniciativas acima de 85%"}
          </div>
        </div>
      </div>

      <div className="sav-origins">
        {cards.map((c) => (
          <button
            key={c.origin}
            type="button"
            className={`panel sav-origin sav-${c.origin}`}
            aria-pressed={origin === c.origin}
            onClick={() => setOrigin(origin === c.origin ? "" : c.origin)}
          >
            <div className="sav-origin-top">
              <Dot origin={c.origin} />
              <b>{ORIGIN_NAMES[c.origin]}</b>
              <span className="tag gray">{fmtInt(c.list.length)}</span>
            </div>
            <div className="bid-kpi-mini">
              <span>
                Realizado<b className="sav-up">{mil(c.real)}</b>
              </span>
              <span>
                {c.origin === "auditoria" ? "Em contestação" : "Projetado 12m"}
                <b>{mil(c.proj)}</b>
              </span>
              <span>
                {c.origin === "auditoria" ? "Resolvidas" : "Captura"}
                <b>
                  {c.origin === "auditoria"
                    ? (() => {
                        const t = c.list.reduce((s, r) => s + (r.audit?.total ?? 0), 0);
                        const res = c.list.reduce((s, r) => s + (r.audit?.resolved ?? 0), 0);
                        return t ? pct((res / t) * 100) : "—";
                      })()
                    : c.capture === null
                      ? "—"
                      : pct(c.capture * 100)}
                </b>
              </span>
            </div>
            <p>
              {
                {
                  auditoria: occurrencesAvailable
                    ? "Cobranças acima da tabela resolvidas na Central de Alertas (crédito, abatimento ou glosa)."
                    : "Depende da tabela de ocorrências da Central de Alertas no banco.",
                  troca: "Baseline: a tabela da transportadora substituída, nos CT-es da nova.",
                  bid: "Baseline: a tabela anterior, nos CT-es da transportadora escolhida no BID.",
                  reajuste:
                    "Custo evitado: frete com o reajuste pedido − com o negociado, nos mesmos CT-es.",
                }[c.origin]
              }
            </p>
          </button>
        ))}
      </div>

      <Panel
        title="Saving mês a mês"
        sub={`Realizado nos últimos ${period} meses (o mês atual ainda está em andamento) e projeção dos 6 meses seguintes, por origem`}
      >
        <div className="panel-body">
          <MonthChart data={chart} origins={origin ? [origin] : ORIGINS} />
        </div>
      </Panel>

      <AdjustmentSimulator
        records={records}
        loading={ctes.isLoading}
        windowFrom={windowFrom}
        today={today}
        canSave={initiativesAvailable && canWrite}
        saveHint={
          !initiativesAvailable
            ? "Aguardando a tabela de iniciativas no banco"
            : !canWrite
              ? "Seu perfil não pode registrar"
              : ""
        }
        onSave={async (item) => {
          await saveInitiative({ data: item });
          await queryClient.invalidateQueries({ queryKey: ["saving-initiatives"] });
        }}
        carrierName={carrierName}
      />

      <Panel
        title="Iniciativas de saving"
        sub="Clique em uma linha para ver o memorial de cálculo"
        actions={
          <Seg
            label="Status"
            value={statusFilter}
            onChange={setStatusFilter}
            options={[
              { value: "", label: "Todas" },
              { value: "vigente", label: "Em captura" },
              { value: "confirmada", label: "Confirmadas" },
              { value: "projetada", label: "Projetadas" },
            ]}
          />
        }
        className="table-panel"
      >
        {!initiativesAvailable && !initiatives.isLoading && (
          <div className="bid-note sav-note">
            Troca de transportadora, BID e negociação de reajuste passam a ser registrados quando a
            tabela de iniciativas for criada no banco (pedido à Lovable). O simulador de reajuste e
            o saving da auditoria já funcionam.
          </div>
        )}
        <div className="table-wrap">
          <table className="sav-table">
            <thead>
              <tr>
                <th>Iniciativa</th>
                <th>Origem</th>
                <th>Transportadora</th>
                <th>Filial</th>
                <th>Início</th>
                <th className="num">Projetado 12 meses</th>
                <th className="num">Realizado no período</th>
                <th className="num">Captura</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {loadingAny ? (
                <tr>
                  <td colSpan={9} className="empty">
                    Calculando o saving…
                  </td>
                </tr>
              ) : tableRows.length ? (
                tableRows.map((r) => (
                  <tr
                    key={r.id}
                    tabIndex={0}
                    className={selected === r.id ? "sel" : ""}
                    onClick={() => setSelected(r.id)}
                    onKeyDown={(e) => e.key === "Enter" && setSelected(r.id)}
                  >
                    <td>
                      <b>{r.name}</b>
                    </td>
                    <td>
                      <Dot origin={r.origin} /> {ORIGIN_NAMES[r.origin]}
                    </td>
                    <td>{r.carriers}</td>
                    <td>{r.branch}</td>
                    <td>{r.start ? dateBr(r.start) : "—"}</td>
                    <td className="num">
                      {mil(r.projected)}
                      {r.projectedNote && <small className="sav-sub">{r.projectedNote}</small>}
                    </td>
                    <td className="num">
                      <b className={r.realized > 0 ? "sav-up" : ""}>
                        {r.realized ? mil(r.realized) : "—"}
                      </b>
                    </td>
                    <td className="num">
                      {r.capture === null ? (
                        "—"
                      ) : (
                        <span className={`sav-cap ${r.capture < 0.85 ? "low" : ""}`}>
                          {pct(r.capture * 100)}
                          <i>
                            <i style={{ width: `${Math.min(100, r.capture * 100)}%` }} />
                          </i>
                        </span>
                      )}
                    </td>
                    <td>
                      <span className={`sav-st ${r.status}`}>{STATUS_NAMES[r.status]}</span>
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={9} className="empty">
                    Nenhuma iniciativa com saving nestes filtros.
                  </td>
                </tr>
              )}
            </tbody>
            {tableRows.length > 0 && !loadingAny && (
              <tfoot>
                <tr>
                  <td colSpan={5}>
                    <b>Total · {fmtInt(tableRows.length)}</b>
                  </td>
                  <td className="num">
                    <b>{mil(tableRows.reduce((t, r) => t + r.projected, 0))}</b>
                  </td>
                  <td className="num">
                    <b className="sav-up">{mil(tableRows.reduce((t, r) => t + r.realized, 0))}</b>
                  </td>
                  <td colSpan={2} />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </Panel>

      <Panel title="Como o saving é calculado">
        <div className="panel-body sav-method">
          <div>
            <h4>
              <i>1</i>Baseline
            </h4>
            <p>
              O custo que seria pago sem a iniciativa: a tabela anterior (ou a da transportadora
              substituída) aplicada aos <b>mesmos CT-es reais</b>, com o motor da auditoria (praças,
              taxas, TAC por último, ICMS).
            </p>
          </div>
          <div>
            <h4>
              <i>2</i>Só efeito preço
            </h4>
            <p>
              <b>Saving = Σ (custo baseline − custo novo)</b> CT-e a CT-e. Como o volume é o mesmo
              dos dois lados, mais ou menos embarques não mudam o saving.
            </p>
          </div>
          <div>
            <h4>
              <i>3</i>Projetado × realizado
            </h4>
            <p>
              <b>Projetado</b>: simulado sobre os CT-es guardados no portal (até 6 meses), levado
              para 12 meses. <b>Realizado</b>: medido mês a mês depois da vigência. <b>Captura</b> =
              realizado ÷ projetado proporcional aos meses em vigor.
            </p>
          </div>
          <div>
            <h4>
              <i>4</i>Auditoria
            </h4>
            <p>
              Só a cobrança <b>acima</b> da tabela, quando a ocorrência está <b>resolvida</b> na
              Central de Alertas. Pendente ou em análise fica como em contestação.
            </p>
          </div>
          <div>
            <h4>
              <i>5</i>Negociação de reajuste
            </h4>
            <p>
              A tabela anterior recebe os dois percentuais.{" "}
              <b>Saving = Σ (custo com o reajuste pedido − custo com o negociado)</b>, como custo
              evitado. O aumento aceito não é saving.
            </p>
          </div>
        </div>
      </Panel>

      {selectedRow && (
        <Detail
          row={selectedRow}
          keys={keys}
          period={period}
          carrierName={carrierName}
          onClose={() => setSelected(null)}
        />
      )}
      {modal && (
        <NewInitiative
          records={records}
          windowFrom={windowFrom}
          today={today}
          carrierName={carrierName}
          onClose={() => setModal(false)}
          onSave={async (item) => {
            await saveInitiative({ data: item });
            await queryClient.invalidateQueries({ queryKey: ["saving-initiatives"] });
            setModal(false);
          }}
        />
      )}
    </div>
  );
}

/* ---------------------------- Gráfico mensal ---------------------------- */

function MonthChart({
  data,
  origins,
}: {
  data: { key: string; projected: boolean; values: Record<SavingOrigin, number> }[];
  origins: SavingOrigin[];
}) {
  const total = (d: (typeof data)[number]) => origins.reduce((t, o) => t + d.values[o], 0);
  const peak = Math.max(1, ...data.map(total));
  if (!data.some((d) => total(d) > 0))
    return <div className="empty-chart">Sem saving realizado ou projetado nestes filtros.</div>;
  return (
    <div className="sav-chart">
      <div className="chart-key">
        {origins.map((o) => (
          <span key={o}>
            <Dot origin={o} /> {ORIGIN_NAMES[o]}
          </span>
        ))}
        <span>
          <i className="sav-dot sav-proj" aria-hidden /> Projetado (hachurado)
        </span>
      </div>
      <div className="sav-cols">
        {data.map((d) => (
          <div
            key={d.key}
            className={`sav-col ${d.projected ? "proj" : ""}`}
            title={`${monthLabel(d.key)} · ${d.projected ? "projetado" : "realizado"}\n${origins
              .map((o) => `${ORIGIN_NAMES[o]}: ${fmtBrl(d.values[o])}`)
              .join("\n")}\nTotal: ${fmtBrl(total(d))}`}
          >
            <div className="sav-stack">
              {origins.map((o) =>
                d.values[o] > 0 ? (
                  <span
                    key={o}
                    className={`sav-seg sav-${o}`}
                    style={{ height: `${(d.values[o] / peak) * 100}%` }}
                  />
                ) : null,
              )}
            </div>
            <span className="sav-col-label">
              {monthLabel(d.key)}
              <b>{total(d) ? mil(total(d)) : "—"}</b>
            </span>
          </div>
        ))}
      </div>
      <details className="sav-table-view">
        <summary>Ver em tabela</summary>
        <table className="sav-mini">
          <thead>
            <tr>
              <th>Mês</th>
              {origins.map((o) => (
                <th key={o} className="num">
                  {ORIGIN_NAMES[o]}
                </th>
              ))}
              <th className="num">Total</th>
            </tr>
          </thead>
          <tbody>
            {data.map((d) => (
              <tr key={d.key}>
                <td>
                  {monthLabel(d.key)}
                  {d.projected ? " (proj.)" : ""}
                </td>
                {origins.map((o) => (
                  <td key={o} className="num">
                    {fmtBrl(d.values[o])}
                  </td>
                ))}
                <td className="num">{fmtBrl(total(d))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}

/* ------------------------- Simulador de reajuste ------------------------- */

type NewItem = Omit<SavingInitiative, "id" | "created_at">;

function AdjustmentSimulator({
  records,
  loading,
  windowFrom,
  today,
  canSave,
  saveHint,
  onSave,
  carrierName,
}: {
  records: CteRecord[];
  loading: boolean;
  windowFrom: string;
  today: string;
  canSave: boolean;
  saveHint: string;
  onSave: (item: NewItem) => Promise<void>;
  carrierName: (id: string) => string;
}) {
  const { data } = useAuditData();
  const [carrierId, setCarrierId] = useState("");
  const [branchId, setBranchId] = useState("");
  const [requested, setRequested] = useState("9");
  const [negotiated, setNegotiated] = useState("5");
  const [scope, setScope] = useState<AdjustScope>("linear");
  const [fees, setFees] = useState<string[]>([]);
  const [feeModal, setFeeModal] = useState(false);
  const feeSel = scope === "linear" ? null : fees;
  const [start, setStart] = useState(today);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const withTables = useMemo(() => {
    const ids = new Set(data.versions.map((v) => v.carrier_id));
    return data.carriers
      .filter((c) => ids.has(c.id))
      .sort((a, b) => carrierName(a.id).localeCompare(carrierName(b.id)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.versions, data.carriers]);
  const input = useDeferredValue({ carrierId, branchId, requested, negotiated, feeSel });
  const ped = toNum(input.requested);
  const neg = toNum(input.negotiated);

  const base = useMemo(
    () =>
      input.carrierId ? carrierRecords(records, data, input.carrierId, input.branchId || null) : [],
    [records, data, input.carrierId, input.branchId],
  );
  const result = useMemo(() => {
    if (!input.carrierId || ped === null || neg === null || !base.length) return null;
    const tables = tablesFor(data, input.carrierId, input.branchId || null, today);
    return simulateAdjustment(base, tables, ped, neg, input.feeSel, data);
  }, [base, data, input.carrierId, input.branchId, input.feeSel, ped, neg, today]);
  const first = base.reduce((m, r) => (r.source!.issuedOn! < m ? r.source!.issuedOn! : m), today);
  const months = spanMonths(first < windowFrom ? windowFrom : first, today);
  const y = (v: number) => annualize(v, months);
  const max = result ? Math.max(result.atual, result.pedido, result.negociado, 1) : 1;
  const invalid = ped !== null && neg !== null && neg > ped;
  const feeNote = feeSel ? ` em ${feeSel.length} taxa(s)` : "";

  const row = (label: string, sub: string, value: number, cls: string, foot: string) => (
    <div className="sav-comp">
      <span>
        <b>{label}</b>
        {sub}
      </span>
      <div className="sav-track">
        <i className={cls} style={{ width: `${(value / max) * 100}%` }} />
      </div>
      <div className="num">
        <b>{fmtBrl(y(value))}</b>
        <small>{foot}</small>
      </div>
    </div>
  );

  return (
    <Panel
      title="Simulador de negociação de reajuste"
      sub="Quanto ficaria o frete com o reajuste pedido, quanto fica com o negociado e a economia projetada, recalculando os CT-es reais com o motor da auditoria"
      actions={
        <button
          className="btn btn-sm"
          type="button"
          disabled={!canSave || !result || !result.ctes || invalid || saving}
          title={saveHint || undefined}
          onClick={async () => {
            if (!result || ped === null || neg === null) return;
            setSaving(true);
            setMessage("");
            try {
              await onSave({
                kind: "reajuste",
                name: `Reajuste ${carrierName(carrierId)}: pedido ${pct(ped)} → negociado ${pct(neg)}`,
                branch_id: branchId || null,
                carrier_from_id: carrierId,
                carrier_to_id: carrierId,
                requested_pct: ped,
                negotiated_pct: neg,
                scope,
                fees: feeSel,
                start_on: start,
                projected_12m: y(result.saving),
                base_ctes: result.ctes,
                base_cost: y(result.atual),
                notes: "",
              });
              setMessage("Negociação registrada.");
            } catch (e) {
              setMessage(errorMessage(e));
            } finally {
              setSaving(false);
            }
          }}
        >
          {saving ? "Registrando…" : "Registrar negociação"}
        </button>
      }
    >
      <div className="panel-body sav-sim">
        <div className="sav-sim-form">
          <label className="bid-field full">
            <span>Transportadora</span>
            <select value={carrierId} onChange={(e) => setCarrierId(e.target.value)}>
              <option value="">Selecione</option>
              {withTables.map((c) => (
                <option key={c.id} value={c.id}>
                  {carrierName(c.id)}
                </option>
              ))}
            </select>
          </label>
          <label className="bid-field full">
            <span>Filial</span>
            <select value={branchId} onChange={(e) => setBranchId(e.target.value)}>
              <option value="">Todas as filiais</option>
              {data.branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
          <label className="bid-field">
            <span>Reajuste pedido (%)</span>
            <input
              inputMode="decimal"
              value={requested}
              onChange={(e) => setRequested(e.target.value)}
            />
          </label>
          <label className="bid-field">
            <span>Reajuste negociado (%)</span>
            <input
              inputMode="decimal"
              value={negotiated}
              onChange={(e) => setNegotiated(e.target.value)}
            />
          </label>
          <div className="bid-field full">
            <label className="bid-field">
              <span>Tipo de reajuste</span>
              <select
                value={scope}
                onChange={(e) => {
                  const next = e.target.value as AdjustScope;
                  setScope(next);
                  if (next === "nao_linear") setFeeModal(true);
                }}
              >
                {(Object.keys(SCOPE_NAMES) as AdjustScope[]).map((s) => (
                  <option key={s} value={s}>
                    {s === "linear" ? SCOPE_NAMES[s] : "Reajuste não linear"}
                  </option>
                ))}
              </select>
            </label>
            {scope === "nao_linear" && (
              <div className="sav-fees-sum">
                <span>
                  {fees.length
                    ? `${fees.length} taxa(s): ${fees.map(feeLabel).join(", ")}`
                    : "Nenhuma taxa marcada"}
                </span>
                <button className="link" type="button" onClick={() => setFeeModal(true)}>
                  Escolher taxas
                </button>
              </div>
            )}
          </div>
          <label className="bid-field full">
            <span>Início da vigência</span>
            <input type="date" value={start} onChange={(e) => setStart(e.target.value)} />
          </label>
        </div>
        <div>
          {!carrierId ? (
            <div className="empty-chart">
              Escolha a transportadora para simular sobre os CT-es dela.
            </div>
          ) : loading ? (
            <div className="empty-chart">Carregando os CT-es…</div>
          ) : !base.length ? (
            <div className="empty-chart">
              Nenhum CT-e desta transportadora com os dados para calcular.
            </div>
          ) : !result || !result.ctes ? (
            <div className="empty-chart">
              A tabela cadastrada não calculou nenhum dos {fmtInt(base.length)} CT-es (praça ou dado
              faltando). Confira a tabela em Tabelas de Frete.
            </div>
          ) : (
            <>
              {row("Custo atual", "tabela vigente", result.atual, "atual", "base 12 meses")}
              {row(
                "Com o pedido",
                `+${pct(ped ?? 0)}${feeNote}`,
                result.pedido,
                "pedido",
                `+${fmtBrl(y(result.pedido - result.atual))} no ano`,
              )}
              {row(
                "Com o negociado",
                `+${pct(neg ?? 0)}${feeNote}`,
                result.negociado,
                "negociado",
                `+${fmtBrl(y(result.negociado - result.atual))} no ano`,
              )}
              {invalid ? (
                <div className="bid-note sav-warn">
                  <AlertTriangle size={15} /> O reajuste negociado está acima do pedido.
                </div>
              ) : (
                <div className="sav-eco">
                  <div className="dest">
                    Economia projetada · 12 meses
                    <b className="sav-up">{fmtBrl(y(result.saving))}</b>
                    <small>{fmtBrl(y(result.saving) / 12)} por mês</small>
                  </div>
                  <div>
                    Aumento evitado
                    <b>
                      {result.pedido > result.atual
                        ? pct((result.saving / (result.pedido - result.atual)) * 100)
                        : "—"}
                    </b>
                    <small>do aumento pedido</small>
                  </div>
                  <div>
                    Aumento aceito<b>{fmtBrl(y(result.negociado - result.atual))}</b>
                    <small>
                      {pct(((result.negociado - result.atual) / result.atual) * 100)} sobre o custo
                      atual · não é saving
                    </small>
                  </div>
                </div>
              )}
              <p className="bid-note">
                Base: {fmtInt(result.ctes)} CT-e(s) de{" "}
                {dateBr(first < windowFrom ? windowFrom : first)} a {dateBr(today)}, levados para 12
                meses.
                {result.skipped > 0 &&
                  ` ${fmtInt(result.skipped)} CT-e(s) ficaram fora porque a tabela não os calcula.`}
              </p>
              {message && <p className="bid-note">{message}</p>}
            </>
          )}
        </div>
      </div>
      {feeModal && (
        <FeePicker
          initial={fees}
          onCancel={() => {
            setFeeModal(false);
            if (!fees.length) setScope("linear");
          }}
          onConfirm={(list) => {
            setFees(list);
            setFeeModal(false);
          }}
        />
      )}
    </Panel>
  );
}

/** Janela do reajuste não linear: marca as taxas que recebem o reajuste. */
function FeePicker({
  initial,
  onCancel,
  onConfirm,
}: {
  initial: string[];
  onCancel: () => void;
  onConfirm: (fees: string[]) => void;
}) {
  const [picked, setPicked] = useState<string[]>(initial);
  const toggle = (key: string) =>
    setPicked((old) => (old.includes(key) ? old.filter((k) => k !== key) : [...old, key]));
  // Fora do painel (portal): o cartão com animação não pode ser a referência da janela fixa.
  return createPortal(
    <div className="sav-modal" role="dialog" aria-modal="true" aria-labelledby="sav-fee-title">
      <div className="panel sav-modal-box sav-fee-box">
        <div className="panel-head">
          <div>
            <div className="panel-title" id="sav-fee-title">
              Reajuste não linear
            </div>
            <div className="panel-sub">
              Marque as taxas que sofrerão o reajuste. As demais ficam com o valor atual da tabela.
            </div>
          </div>
          <button className="btn btn-sm" type="button" onClick={onCancel} aria-label="Fechar">
            <X size={15} />
          </button>
        </div>
        <div className="panel-body">
          <div className="sav-fee-actions">
            <button
              className="link"
              type="button"
              onClick={() => setPicked(FEE_GROUPS.map((g) => g.key))}
            >
              Marcar todas
            </button>
            <button className="link" type="button" onClick={() => setPicked([])}>
              Limpar
            </button>
          </div>
          <div className="sav-fee-list">
            {FEE_GROUPS.map((g) => (
              <label key={g.key} className={picked.includes(g.key) ? "on" : ""}>
                <input
                  type="checkbox"
                  checked={picked.includes(g.key)}
                  onChange={() => toggle(g.key)}
                />
                <span>{g.label}</span>
              </label>
            ))}
          </div>
          <p className="bid-note">
            Frete peso inclui as faixas de peso e o excedente. TDE, TDA e TRT incluem os valores das
            listas por cidade, CEP ou CNPJ. O fator de cubagem não é reajustado.
          </p>
        </div>
        <div className="sav-modal-foot">
          <button className="btn" type="button" onClick={onCancel}>
            Cancelar
          </button>
          <button
            className="btn btn-primary"
            type="button"
            disabled={!picked.length}
            onClick={() =>
              onConfirm(FEE_GROUPS.map((g) => g.key).filter((k) => picked.includes(k)))
            }
          >
            Aplicar {picked.length ? `(${picked.length})` : ""}
          </button>
        </div>
      </div>
    </div>,
    document.querySelector(".app.dash") ?? document.body,
  );
}

/* --------------------------- Nova iniciativa --------------------------- */

function NewInitiative({
  records,
  windowFrom,
  today,
  carrierName,
  onClose,
  onSave,
}: {
  records: CteRecord[];
  windowFrom: string;
  today: string;
  carrierName: (id: string) => string;
  onClose: () => void;
  onSave: (item: NewItem) => Promise<void>;
}) {
  const { data } = useAuditData();
  const [kind, setKind] = useState<Exclude<InitiativeKind, "reajuste">>("troca");
  const [name, setName] = useState("");
  const [branchId, setBranchId] = useState("");
  const [fromId, setFromId] = useState("");
  const [toId, setToId] = useState("");
  const [start, setStart] = useState(today);
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const withTables = useMemo(() => {
    const ids = new Set(
      data.versions.filter((v) => !branchId || v.branch_id === branchId).map((v) => v.carrier_id),
    );
    return data.carriers
      .filter((c) => ids.has(c.id))
      .sort((a, b) => carrierName(a.id).localeCompare(carrierName(b.id)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.versions, data.carriers, branchId]);

  // Projeção: CT-es da transportadora atual, custo pela tabela dela × pela tabela da nova.
  const base = useMemo(
    () => (fromId && branchId ? carrierRecords(records, data, fromId, branchId) : []),
    [records, data, fromId, branchId],
  );
  const result = useMemo(() => {
    if (!base.length || !toId || toId === fromId) return null;
    return compare(
      base,
      tablesFor(data, fromId, branchId, today),
      tablesFor(data, toId, branchId, start),
      data,
    );
  }, [base, data, fromId, toId, branchId, today, start]);
  const first = base.reduce((m, r) => (r.source!.issuedOn! < m ? r.source!.issuedOn! : m), today);
  const months = spanMonths(first < windowFrom ? windowFrom : first, today);
  const ready = Boolean(result && result.ctes && branchId && fromId && toId && start);

  return (
    <div className="sav-modal" role="dialog" aria-modal="true" aria-labelledby="sav-modal-title">
      <div className="panel sav-modal-box">
        <div className="panel-head">
          <div>
            <div className="panel-title" id="sav-modal-title">
              Nova iniciativa
            </div>
            <div className="panel-sub">
              Troca de transportadora ou transportadora escolhida no BID. A negociação de reajuste é
              registrada pelo simulador.
            </div>
          </div>
          <button className="btn btn-sm" type="button" onClick={onClose} aria-label="Fechar">
            <X size={15} />
          </button>
        </div>
        <div className="panel-body">
          <div className="sav-form">
            <div className="bid-field full">
              <span>Origem</span>
              <Seg
                label="Origem"
                value={kind}
                onChange={setKind}
                options={[
                  { value: "troca", label: "Troca de transportadora" },
                  { value: "bid", label: "BID" },
                ]}
              />
            </div>
            <label className="bid-field full">
              <span>Nome da iniciativa</span>
              <input
                className="bid-text"
                value={name}
                maxLength={160}
                placeholder={
                  fromId && toId ? `Troca ${carrierName(fromId)} → ${carrierName(toId)}` : ""
                }
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <label className="bid-field">
              <span>Filial</span>
              <select value={branchId} onChange={(e) => setBranchId(e.target.value)}>
                <option value="">Selecione</option>
                {data.branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="bid-field">
              <span>Início da vigência</span>
              <input type="date" value={start} onChange={(e) => setStart(e.target.value)} />
            </label>
            <label className="bid-field">
              <span>Transportadora atual (baseline)</span>
              <select value={fromId} onChange={(e) => setFromId(e.target.value)}>
                <option value="">Selecione</option>
                {withTables.map((c) => (
                  <option key={c.id} value={c.id}>
                    {carrierName(c.id)}
                  </option>
                ))}
              </select>
            </label>
            <label className="bid-field">
              <span>Nova transportadora</span>
              <select value={toId} onChange={(e) => setToId(e.target.value)}>
                <option value="">Selecione</option>
                {withTables
                  .filter((c) => c.id !== fromId)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {carrierName(c.id)}
                    </option>
                  ))}
              </select>
            </label>
            <label className="bid-field full">
              <span>Observação</span>
              <input
                className="bid-text"
                value={notes}
                maxLength={1000}
                onChange={(e) => setNotes(e.target.value)}
              />
            </label>
          </div>
          <p className="bid-label sav-gap">
            Simulação sobre os CT-es reais da transportadora atual
          </p>
          {!fromId || !toId || !branchId ? (
            <div className="empty-chart">Escolha a filial e as duas transportadoras.</div>
          ) : !base.length ? (
            <div className="empty-chart">
              Nenhum CT-e da transportadora atual nesta filial com os dados para calcular.
            </div>
          ) : !result || !result.ctes ? (
            <div className="empty-chart">
              As tabelas não calcularam os mesmos CT-es (praças diferentes ou dado faltando).
            </div>
          ) : (
            <>
              <div className="sav-eco">
                <div>
                  Custo baseline 12m<b>{fmtBrl(annualize(result.base, months))}</b>
                </div>
                <div>
                  Custo novo 12m<b>{fmtBrl(annualize(result.novo, months))}</b>
                </div>
                <div className="dest">
                  Saving projetado
                  <b className={result.saving >= 0 ? "sav-up" : "sav-down"}>
                    {fmtBrl(annualize(result.saving, months))}
                  </b>
                  <small>
                    {result.base ? pct((-result.saving / result.base) * 100) : "—"} no custo
                  </small>
                </div>
              </div>
              <p className="bid-note">
                {fmtInt(result.ctes)} CT-e(s) calculados pelas duas tabelas, levados para 12 meses.
                {result.skipped > 0 &&
                  ` ${fmtInt(result.skipped)} ficaram fora (uma das tabelas não atende a praça ou falta dado).`}
              </p>
            </>
          )}
          {error && <div className="bid-note sav-warn">{error}</div>}
        </div>
        <div className="sav-modal-foot">
          <button className="btn" type="button" onClick={onClose}>
            Cancelar
          </button>
          <button
            className="btn btn-primary"
            type="button"
            disabled={!ready || saving}
            onClick={async () => {
              if (!result) return;
              setSaving(true);
              setError("");
              try {
                await onSave({
                  kind,
                  name: name.trim() || `Troca ${carrierName(fromId)} → ${carrierName(toId)}`,
                  branch_id: branchId,
                  carrier_from_id: fromId,
                  carrier_to_id: toId,
                  requested_pct: null,
                  negotiated_pct: null,
                  scope: null,
                  fees: null,
                  start_on: start,
                  projected_12m: annualize(result.saving, months),
                  base_ctes: result.ctes,
                  base_cost: annualize(result.base, months),
                  notes: notes.trim(),
                });
              } catch (e) {
                setError(errorMessage(e));
                setSaving(false);
              }
            }}
          >
            {saving ? "Registrando…" : "Registrar iniciativa"}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ------------------------- Memorial de cálculo ------------------------- */

function Detail({
  row,
  keys,
  period,
  carrierName,
  onClose,
}: {
  row: Row;
  keys: string[];
  period: string;
  carrierName: (id: string) => string;
  onClose: () => void;
}) {
  const init = row.init;
  const total = row.months ? sumMonths(row.months, keys) : null;
  const months = init ? activeMonths(init, keys) : 0;
  const lines: [string, string, string][] = [];
  let formula: ReactNode = null;
  if (row.audit) {
    lines.push(
      ["Ocorrências de cobrança acima da tabela", "", fmtInt(row.audit.total)],
      ["Resolvidas (crédito, abatimento ou glosa)", "", fmtInt(row.audit.resolved)],
      ["Em contestação", "pendentes ou em análise", fmtBrl(row.audit.openValue)],
      [`Saving realizado · ${period} meses`, "", fmtBrl(row.realized)],
    );
    formula = (
      <>
        <code>Saving = Σ (valor cobrado − valor pela tabela)</code> nas ocorrências resolvidas, no
        mês da resolução.
      </>
    );
  } else if (init && total) {
    if (init.kind === "reajuste") {
      lines.push(
        ["CT-es no período", `${months} mês(es) em vigor`, fmtInt(total.ctes)],
        ["Custo sem reajuste", "tabela anterior × mesmos CT-es", fmtBrl(total.semReajuste)],
        ["Com o reajuste pedido", `+${pct(init.requested_pct ?? 0)}`, fmtBrl(total.base)],
        [
          "Com o reajuste negociado",
          `+${pct(init.negotiated_pct ?? 0)} · aumento aceito ${fmtBrl(total.novo - total.semReajuste)} (não é saving)`,
          fmtBrl(total.novo),
        ],
        ["Saving realizado", "pedido − negociado", fmtBrl(total.saving)],
      );
      formula = (
        <>
          <code>
            Saving = Σ (custo com +{pct(init.requested_pct ?? 0)} − custo com +
            {pct(init.negotiated_pct ?? 0)})
          </code>{" "}
          sobre os CT-es reais de cada mês (
          {initiativeFees(init)
            ? `não linear: ${initiativeFees(init)!.map(feeLabel).join(", ")}`
            : "linear, sobre todas as taxas"}
          ).
        </>
      );
    } else {
      lines.push(
        ["CT-es no período", `${months} mês(es) em vigor`, fmtInt(total.ctes)],
        [
          "Custo baseline",
          `${carrierName(init.carrier_from_id)} × mesmos CT-es`,
          fmtBrl(total.base),
        ],
        ["Custo novo", `${carrierName(init.carrier_to_id)} × mesmos CT-es`, fmtBrl(total.novo)],
        [
          "Saving realizado",
          total.base ? `${pct((total.saving / total.base) * 100)} do baseline` : "",
          fmtBrl(total.saving),
        ],
      );
      formula = (
        <>
          <code>Saving = Σ (custo baseline − custo novo)</code> CT-e a CT-e. Volume e mix são os
          mesmos dos dois lados.
        </>
      );
    }
  }
  const monthList = row.months
    ? [...row.months.entries()].sort(([a], [b]) => a.localeCompare(b))
    : [];
  return (
    <>
      <div className="sav-veil" onClick={onClose} />
      <aside className="sav-drawer" aria-label="Memorial de cálculo">
        <div className="sav-drawer-head">
          <div>
            <span className="sav-nowrap">
              <Dot origin={row.origin} /> {ORIGIN_NAMES[row.origin]}
            </span>{" "}
            <span className={`sav-st ${row.status}`}>{STATUS_NAMES[row.status]}</span>
            <h3>{row.name}</h3>
            <div className="panel-sub">
              {row.carriers} · {row.branch}
              {row.start ? ` · desde ${dateBr(row.start)}` : ""}
            </div>
          </div>
          <button className="btn btn-sm" type="button" onClick={onClose} aria-label="Fechar">
            <X size={15} />
          </button>
        </div>
        <div className="sav-drawer-body">
          {row.capture !== null && row.capture < 0.85 && (
            <div className="bid-note sav-warn">
              <AlertTriangle size={15} /> Captura de {pct(row.capture * 100)}, abaixo de 85%:
              confira os CT-es fora da tabela e as taxas cobradas que a projeção não previa.
            </div>
          )}
          <p className="bid-label">Memorial de cálculo · últimos {period} meses</p>
          <div className="sav-memo">
            {lines.map(([label, sub, value]) => (
              <div key={label}>
                <span>
                  {label}
                  {sub && <small>{sub}</small>}
                </span>
                <b>{value}</b>
              </div>
            ))}
          </div>
          {formula && <div className="sav-formula">{formula}</div>}
          {init && (
            <div className="sav-eco">
              <div>
                Projetado 12m<b>{mil(init.projected_12m)}</b>
                <small>{fmtInt(init.base_ctes)} CT-e(s) na simulação</small>
              </div>
              <div>
                Esperado no período<b>{mil((init.projected_12m / 12) * months)}</b>
              </div>
              <div>
                Captura<b>{row.capture === null ? "—" : pct(row.capture * 100)}</b>
              </div>
            </div>
          )}
          {monthList.length > 0 && (
            <>
              <p className="bid-label">Mês a mês</p>
              <table className="sav-mini">
                <thead>
                  <tr>
                    <th>Mês</th>
                    <th className="num">CT-es</th>
                    <th className="num">Baseline</th>
                    <th className="num">Novo</th>
                    <th className="num">Saving</th>
                  </tr>
                </thead>
                <tbody>
                  {monthList.map(([k, m]) => (
                    <tr key={k}>
                      <td>{monthLabel(k)}</td>
                      <td className="num">{fmtInt(m.ctes)}</td>
                      <td className="num">{fmtBrl(m.base)}</td>
                      <td className="num">{fmtBrl(m.novo)}</td>
                      <td className="num">{fmtBrl(m.saving)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
          {init?.notes && <p className="bid-note">{init.notes}</p>}
        </div>
      </aside>
    </>
  );
}
