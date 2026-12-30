import { useEffect, useMemo, useRef, useState } from "react";
import { withCrossFindings } from "@/lib/cte-cross-checks";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Download, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuditData } from "./AuditData";
import { useCteAdjustments } from "./useCteAdjustments";
import { useCteCorrections } from "./useCteCorrections";
import { DualScroll } from "./DualScroll";
import { useAuditSession } from "./AuditSession";
import type { CteRecord } from "./cte-detail-data";
import { auditCte } from "@/lib/cte-audit";
import { linkInvoices } from "@/lib/cte-mapping";
import { errorMessage } from "@/lib/audit-schemas";
import { helpFor } from "@/lib/field-help";
import { Help, HelpLabel } from "./Help";
import {
  OCCURRENCE_STATUSES,
  LEGACY_OCCURRENCE_TYPES,
  OCCURRENCE_TYPES,
  deriveOccurrences,
  filterOccurrences,
  occurrencesForDisplay,
  occurrencesToUpsert,
  type OccurrenceStatus,
  type OccurrenceType,
  type StoredOccurrence,
} from "@/lib/audit-occurrences";
import {
  listAlertCtes,
  listOccurrences,
  setOccurrenceStatus,
  upsertOccurrences,
  type OccurrencesResult,
} from "@/lib/occurrence.functions";

type StatusFilter = OccurrenceStatus | "open" | "all";

const brl = (v: number | null) =>
  v === null ? "—" : v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const dateBr = (v: string | null) => (v ? v.split("-").reverse().join("/") : "—");
const statusClass = (s: OccurrenceStatus) =>
  s === "RESOLVIDO" ? "alert-st-done" : s === "EM ANÁLISE" ? "alert-st-review" : "alert-st-open";

function exportCsv(rows: StoredOccurrence[]) {
  const cell = (v: string | number | null) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const lines = [
    ["Data", "Tipo", "Transportadora", "Filial", "CT-e", "Chave", "Descrição", "Valor", "Status"],
    ...rows.map((o) => [
      dateBr(o.issued_on),
      OCCURRENCE_TYPES[o.type],
      o.carrier,
      o.branch,
      o.cte_number,
      o.cte_key,
      o.description,
      o.amount === null ? "" : o.amount.toFixed(2).replace(".", ","),
      o.status,
    ]),
  ].map((r) => r.map(cell).join(";"));
  const url = URL.createObjectURL(
    // BOM + linhas separadas por CRLF, para o Excel abrir com acentos.
    new Blob([String.fromCharCode(0xfeff) + lines.join(String.fromCharCode(13, 10))], {
      type: "text/csv;charset=utf-8",
    }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = `alertas_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * Central de Alertas: audita todos os CT-es guardados (não depende do período da tela de
 * CT-es), registra cada alerta como ocorrência e deixa o usuário dar o status após avaliar.
 * Resolvidas saem da lista e só aparecem com o filtro de status.
 */
export function AlertCenter({ onOpenCte }: { onOpenCte: (record: CteRecord) => void }) {
  const { data, canWrite } = useAuditData();
  const { user } = useAuditSession();
  const queryClient = useQueryClient();
  const fetchCtes = useServerFn(listAlertCtes);
  const fetchOccurrences = useServerFn(listOccurrences);
  const saveOccurrences = useServerFn(upsertOccurrences);
  const saveStatus = useServerFn(setOccurrenceStatus);
  const enabled = Boolean(user) && data.roles.length > 0;

  const ctes = useQuery({
    queryKey: ["alert-ctes", user?.id],
    queryFn: () => fetchCtes(),
    enabled,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  });
  const stored = useQuery({
    queryKey: ["occurrences", user?.id],
    queryFn: () => fetchOccurrences(),
    enabled,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });

  const adjustments = useCteAdjustments();
  const corrections = useCteCorrections();
  const audited = useMemo(
    () =>
      withCrossFindings(
        linkInvoices(ctes.data?.records ?? [], data.items, data.invoices).map((r) =>
          adjustments.apply(auditCte(corrections.correct(r), data)),
        ),
        data,
      ),
    [ctes.data, data, adjustments.apply, corrections.correct],
  );
  const byKey = useMemo(() => new Map(audited.map((r) => [r.key, r])), [audited]);
  const derived = useMemo(() => deriveOccurrences(audited), [audited]);
  const available = stored.data?.available ?? false;
  const list = useMemo(
    () =>
      occurrencesForDisplay(
        derived,
        stored.data?.rows ?? [],
        new Set(audited.filter((r) => r.pickupNote).map((r) => r.key)),
      ),
    [derived, stored.data, audited],
  );

  // Registra no banco os alertas novos ou alterados pela auditoria (status preservado).
  const [syncError, setSyncError] = useState("");
  const synced = useRef("");
  useEffect(() => {
    if (!available || !canWrite || !ctes.data || !stored.data) return;
    const rows = occurrencesToUpsert(derived, stored.data.rows);
    const signature = rows.map((r) => `${r.id}|${r.description}|${r.amount}`).join(";");
    if (!rows.length || synced.current === signature) return;
    synced.current = signature;
    void (async () => {
      try {
        for (let i = 0; i < rows.length; i += 5000)
          await saveOccurrences({ data: { rows: rows.slice(i, i + 5000) } });
        setSyncError("");
        await queryClient.invalidateQueries({ queryKey: ["occurrences"] });
      } catch (error) {
        setSyncError(errorMessage(error));
      }
    })();
  }, [available, canWrite, ctes.data, stored.data, derived, saveOccurrences, queryClient]);

  const [status, setStatus] = useState<StatusFilter>("open");
  const [type, setType] = useState<OccurrenceType | "all">("all");
  const [carrier, setCarrier] = useState("all");
  const [saving, setSaving] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const carriers = useMemo(
    () =>
      [...new Set(list.map((o) => o.carrier).filter(Boolean))].sort((a, b) =>
        a.localeCompare(b, "pt-BR"),
      ),
    [list],
  );
  const rows = filterOccurrences(list, { status, type, carrier });
  const openCount = list.filter((o) => o.status !== "RESOLVIDO").length;

  const changeStatus = async (o: StoredOccurrence, next: OccurrenceStatus) => {
    if (next === o.status) return;
    setSaving(o.id);
    setNotice(null);
    try {
      // Ocorrência calculada agora e ainda não gravada: registra antes de mudar o status.
      if (!stored.data?.rows.some((s) => s.id === o.id))
        await saveOccurrences({ data: { rows: [o] } });
      await saveStatus({ data: { id: o.id, status: next } });
      queryClient.setQueryData<OccurrencesResult>(["occurrences", user?.id], (old) =>
        old
          ? {
              ...old,
              rows: old.rows.some((s) => s.id === o.id)
                ? old.rows.map((s) => (s.id === o.id ? { ...s, status: next } : s))
                : [...old.rows, { ...o, status: next }],
            }
          : old,
      );
      setNotice({
        tone: "ok",
        text:
          next === "RESOLVIDO"
            ? `CT-e ${o.cte_number}: ocorrência resolvida. Ela sai da lista e aparece no filtro "Resolvido".`
            : `CT-e ${o.cte_number}: status alterado para ${next}.`,
      });
    } catch (error) {
      setNotice({ tone: "error", text: errorMessage(error) });
    } finally {
      setSaving(null);
    }
  };

  const loading = ctes.isLoading || stored.isLoading;
  const loadError = ctes.error ?? stored.error;
  const emptyText = !user
    ? "Entre para consultar as ocorrências."
    : !data.roles.length
      ? "Acesso pendente de autorização do administrador."
      : loading
        ? "Auditando os CT-es importados…"
        : loadError
          ? errorMessage(loadError)
          : status === "open"
            ? "Nenhuma ocorrência em aberto."
            : "Nenhuma ocorrência para os filtros.";
  const storedIds = useMemo(
    () => new Set((stored.data?.rows ?? []).map((o) => o.id)),
    [stored.data],
  );
  const notStored = (o: { id: string; type: OccurrenceType }) =>
    !storedIds.has(o.id) && !LEGACY_OCCURRENCE_TYPES.includes(o.type)
      ? "Este tipo de alerta ainda não é gravado no banco (pedido à Lovable): o status não pode ser alterado."
      : "";
  const lockReason = !available
    ? "O status ainda não pode ser gravado: falta criar a tabela de ocorrências no banco (pedido à Lovable)."
    : !canWrite
      ? "Seu perfil só consulta as ocorrências."
      : "";

  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">TRATATIVA DE OCORRÊNCIAS</div>
          <h1>Central de Alertas</h1>
          <p className="subtitle">
            Alertas da auditoria automática de todos os CT-es importados. Avalie cada ocorrência e
            dê o status; as resolvidas saem da lista.
          </p>
        </div>
        <div className="actions">
          <Button
            variant="approved"
            size="approved"
            type="button"
            className="btn"
            disabled={loading}
            onClick={() => {
              synced.current = "";
              void queryClient.invalidateQueries({ queryKey: ["alert-ctes"] });
              void queryClient.invalidateQueries({ queryKey: ["occurrences"] });
            }}
          >
            <RefreshCw />
            Reauditar
          </Button>
          <Button
            variant="approved"
            size="approved"
            type="button"
            className="btn"
            disabled={!rows.length}
            onClick={() => exportCsv(rows)}
          >
            <Download />
            Exportar alertas
          </Button>
        </div>
      </div>
      <div className="filters">
        <div className="field">
          <div className="field-head">
            <label htmlFor="alert-type">Tipo de ocorrência</label>
            <Help text={helpFor("Tipo de ocorrência")} />
          </div>
          <select
            id="alert-type"
            value={type}
            onChange={(e) => setType(e.target.value as OccurrenceType | "all")}
          >
            <option value="all">Todos</option>
            {Object.entries(OCCURRENCE_TYPES).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <div className="field-head">
            <label htmlFor="alert-carrier">Transportadora</label>
            <Help text="Emitente do CT-e com alerta." />
          </div>
          <select id="alert-carrier" value={carrier} onChange={(e) => setCarrier(e.target.value)}>
            <option value="all">Todas</option>
            {carriers.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <div className="field-head">
            <label htmlFor="alert-status">Status</label>
            <Help text={helpFor("Status", "alerts")} />
          </div>
          <select
            id="alert-status"
            value={status}
            onChange={(e) => setStatus(e.target.value as StatusFilter)}
          >
            <option value="open">Em aberto (pendente e em análise)</option>
            {OCCURRENCE_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s === "RESOLVIDO" ? "Resolvido" : s === "EM ANÁLISE" ? "Em análise" : "Pendente"}
              </option>
            ))}
            <option value="all">Todos</option>
          </select>
        </div>
        <button
          type="button"
          className="link-btn filters-clear"
          onClick={() => {
            setType("all");
            setCarrier("all");
            setStatus("open");
          }}
        >
          Limpar filtros
        </button>
      </div>
      <div className="panel table-panel">
        <div className="panel-head">
          <div>
            <div className="panel-title">
              Ocorrências identificadas
              <span className="badge-count" id="alert-total">
                {rows.length.toLocaleString("pt-BR")} na lista
              </span>
            </div>
            <div className="panel-sub">
              {loading
                ? "Auditando…"
                : `${openCount.toLocaleString("pt-BR")} em aberto de ${list.length.toLocaleString("pt-BR")} · ${audited.length.toLocaleString("pt-BR")} CT-e(s) auditados${ctes.data?.truncated ? " (limite atingido)" : ""}`}
            </div>
          </div>
        </div>
        {(lockReason || syncError || notice) && (
          <div className="panel-body">
            {lockReason && <p className="square-notice info">{lockReason}</p>}
            {syncError && (
              <p className="square-notice error" role="alert">
                {syncError}
              </p>
            )}
            {notice && (
              <p
                className={`square-notice ${notice.tone}`}
                role={notice.tone === "error" ? "alert" : "status"}
              >
                {notice.text}
              </p>
            )}
          </div>
        )}
        <DualScroll className="table-wrap alert-table-wrap">
          <table>
            <thead>
              <tr>
                <th>
                  <HelpLabel label="Data" help={helpFor("Data", "alerts")} />
                </th>
                <th>
                  <HelpLabel label="Tipo" help={helpFor("Tipo", "alerts")} />
                </th>
                <th>
                  <HelpLabel label="Transportadora" help={helpFor("Transportadora", "alerts")} />
                </th>
                <th>
                  <HelpLabel label="Filial" help={helpFor("Filial", "alerts")} />
                </th>
                <th>
                  <HelpLabel label="CT-e" help={helpFor("CT-e", "alerts")} />
                </th>
                <th>
                  <HelpLabel label="Descrição" help={helpFor("Descrição", "alerts")} />
                </th>
                <th>
                  <HelpLabel label="Valor envolvido" help={helpFor("Valor envolvido", "alerts")} />
                </th>
                <th>
                  <HelpLabel label="Status" help={helpFor("Status", "alerts")} />
                </th>
              </tr>
            </thead>
            <tbody id="alert-list">
              {rows.length ? (
                rows.map((o) => {
                  const record = byKey.get(o.cte_key);
                  return (
                    <tr
                      key={o.id}
                      className={o.status === "PENDENTE" ? "alert-row-open" : undefined}
                    >
                      <td>{dateBr(o.issued_on)}</td>
                      <td>{OCCURRENCE_TYPES[o.type]}</td>
                      <td>{o.carrier}</td>
                      <td>{o.branch}</td>
                      <td>
                        {record ? (
                          <button
                            type="button"
                            className="link-btn"
                            onClick={() => onOpenCte(record)}
                          >
                            {o.cte_number}
                          </button>
                        ) : (
                          o.cte_number
                        )}
                      </td>
                      <td className="alert-desc">{o.description}</td>
                      <td>{brl(o.amount)}</td>
                      <td>
                        <select
                          aria-label={`Status da ocorrência do CT-e ${o.cte_number}`}
                          className={`alert-status-select ${statusClass(o.status)}`}
                          value={o.status}
                          disabled={Boolean(lockReason || notStored(o)) || saving === o.id}
                          title={lockReason || notStored(o) || undefined}
                          onChange={(e) => void changeStatus(o, e.target.value as OccurrenceStatus)}
                        >
                          {OCCURRENCE_STATUSES.map((s) => (
                            <option key={s} value={s}>
                              {s}
                            </option>
                          ))}
                        </select>
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={8} className="empty">
                    {emptyText}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </DualScroll>
      </div>
    </>
  );
}
