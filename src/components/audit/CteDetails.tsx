import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { PencilLine, Scale, Truck, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { formatCnpj } from "@/lib/cte-mapping";
import { ctePickups } from "@/lib/cte-cross-checks";
import { CTE_FINDING_LABEL, cteHasAlert, formatFreight, type CteRecord } from "./cte-detail-data";
import {
  adjustableComponents,
  adjustCheck,
  limitText,
  MIN_REASON,
  validateAdjustment,
} from "@/lib/cte-adjustment";
import { saveCteAdjustment, type AdjustmentInput } from "@/lib/cte-adjustment.functions";
import { errorMessage } from "@/lib/audit-schemas";
import { useAuditData } from "./AuditData";
import { DacteButton } from "./DacteButton";
import { Help } from "./Help";
import { CteCorrectionPanel } from "./CteCorrectionPanel";
import { ADJUSTMENTS_QUERY_KEY, useCteAdjustments } from "./useCteAdjustments";

const brl = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/** Dias de embarque das NF-es, avisando quando a rotina ainda não achou todas as datas. */
function pickupLabel(record: CteRecord): string {
  const { days, complete } = ctePickups(record);
  if (!days.length) return "Data não encontrada";
  const text = days.map((d) => d.split("-").reverse().join("/")).join(", ");
  return complete ? text : `${text} (há nota sem data)`;
}

export function CteDetails({
  record,
  onClose,
  allowAdjust = false,
  allowCorrect = false,
}: {
  record: CteRecord | null;
  onClose: () => void;
  /** Mostra o ajuste manual (Auditoria de Faturas › Ver CT-es). */
  allowAdjust?: boolean;
  /** Mostra a correção de dados da auditoria (peso, cubagem, destino…). */
  allowCorrect?: boolean;
}) {
  const [editing, setEditing] = useState<Record<string, string> | null>(null);
  const editable = new Set(record ? adjustableComponents(record).map((c) => c.name) : []);
  // Total da coluna de ajuste: calculado menos o que foi reduzido nos componentes digitados.
  const editedTotal =
    editing && record?.audited.status === "informed"
      ? Math.round(
          (record.audited.value -
            adjustableComponents(record).reduce((t, c) => {
              const n = Number((editing[c.name] ?? "").trim().replace(/\./g, "").replace(",", "."));
              return (editing[c.name] ?? "").trim() && Number.isFinite(n)
                ? t + c.calculated - n
                : t;
            }, 0)) *
            100,
        ) / 100
      : null;
  const close = () => {
    setEditing(null);
    onClose();
  };
  return (
    <Dialog
      open={record !== null}
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent className="cte-dialog">
        <div className="detail-heading">
          <div className="eyebrow">AUDITORIA DOCUMENTAL E COMERCIAL</div>
          <DialogTitle>CT-e {record?.number}</DialogTitle>
          <DialogDescription>
            {record?.carrier} · {record?.branch}
          </DialogDescription>
        </div>
        {record && (
          <>
            <div className="cte-identification">
              <div>
                <span>Chave de acesso</span>
                <b>{record.key}</b>
              </div>
              <div>
                <span>Destinatário</span>
                <b>{record.recipient}</b>
              </div>
              <div>
                <span>Fatura associada</span>
                <b>{record.invoice || "Sem fatura"}</b>
              </div>
              <div>
                <span>Situação</span>
                <b>{record.status}</b>
              </div>
              {record.source && (
                <>
                  <div>
                    <span>Emissão</span>
                    <b>{record.issuedAt}</b>
                  </div>
                  <div>
                    <span>Remetente</span>
                    <b>{record.source.sender || "Não informado"}</b>
                  </div>
                  <div>
                    <span>E-mail do remetente</span>
                    <b>{record.source.senderEmail || "Não informado no CT-e"}</b>
                  </div>
                  <div>
                    <span>Tomador</span>
                    <b>{record.source.payer || "Não informado"}</b>
                  </div>
                  <div>
                    <span>Origem → destino</span>
                    <b>
                      {record.source.origin || "Não informado"} →{" "}
                      {record.source.destination || "Não informado"}
                    </b>
                  </div>
                  <div>
                    <span>Valor da mercadoria</span>
                    <b>{formatFreight(record.merchandise)}</b>
                  </div>
                  <div>
                    <span>NF-es</span>
                    <b>{record.invoices}</b>
                  </div>
                  <div>
                    <span>Embarque das notas</span>
                    <b>{pickupLabel(record)}</b>
                  </div>
                </>
              )}
            </div>
            {record.findings?.length ? (
              <div className="cte-findings" role="alert">
                <b>Outros erros encontrados pela auditoria</b>
                <ul>
                  {record.findings.map((f) => (
                    <li key={f.type}>
                      <span className="finding-label">{CTE_FINDING_LABEL[f.type]}:</span> {f.text}
                    </li>
                  ))}
                </ul>
                {record.findings.some((f) => f.type !== "min_goods") && (
                  <small>
                    Indício para conferir no DACTE: complemento, reentrega ou devolução podem
                    explicar o caso.
                  </small>
                )}
              </div>
            ) : null}
            {record.pickupNote && (
              <div className="cte-findings cte-info" role="note">
                <b>Informação sobre a coleta</b>
                <p>{record.pickupNote}</p>
              </div>
            )}
            <div className="comparison-table table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Componente de frete</th>
                    <th>
                      <Truck /> Transportadora · XML / CT-e
                    </th>
                    <th>
                      <Scale /> Auditoria · tabela comercial
                    </th>
                    {editing && (
                      <th>
                        <PencilLine /> Ajuste manual
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {record.components.length === 0 ? (
                    <tr>
                      <td colSpan={3} className="empty">
                        Decomposição não disponível neste documento.
                      </td>
                    </tr>
                  ) : (
                    record.components.map((component) => (
                      <tr key={component.name}>
                        <td>
                          <strong>{component.name}</strong>
                        </td>
                        <td>{formatFreight(component.carrier)}</td>
                        <td>{formatFreight(component.audited)}</td>
                        {editing && (
                          <td>
                            {editable.has(component.name) ? (
                              <input
                                className="adj-input"
                                inputMode="decimal"
                                aria-label={`Valor ajustado de ${component.name}`}
                                placeholder="sem ajuste"
                                value={editing[component.name] ?? ""}
                                onChange={(e) =>
                                  setEditing((old) => ({
                                    ...old,
                                    [component.name]: e.target.value,
                                  }))
                                }
                              />
                            ) : (
                              <span className="muted-note">—</span>
                            )}
                          </td>
                        )}
                      </tr>
                    ))
                  )}
                </tbody>
                <tfoot>
                  <tr>
                    <td>Total do frete</td>
                    <td>{formatFreight(record.freight)}</td>
                    <td>{formatFreight(record.audited)}</td>
                    {editing && (
                      <td>
                        {editedTotal === null
                          ? "—"
                          : formatFreight({ status: "informed", value: editedTotal })}
                      </td>
                    )}
                  </tr>
                </tfoot>
              </table>
            </div>
            {allowAdjust && (
              <ManualAdjustment
                record={record}
                editing={editing}
                setEditing={setEditing}
                onSaved={close}
              />
            )}
            {allowCorrect && <CteCorrectionPanel record={record} onSaved={close} />}
            <div className="calculation-evidence">
              <h3>Memória de cálculo</h3>
              <p>{record.tableVersion || "Tabela e versão não identificadas."}</p>
              <p>
                {record.calculationMemory ||
                  "Memória de cálculo não disponível. Nenhum valor foi estimado."}
              </p>
            </div>
            <div className="detail-footer">
              <DacteButton key={record.id} record={record} />
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function CteRows({
  records,
  onSelect,
  emptyText = "Nenhum registro disponível. Base não conectada.",
}: {
  records: CteRecord[];
  onSelect: (record: CteRecord) => void;
  emptyText?: string;
}) {
  return (
    <tbody id="cte-list">
      {records.length === 0 ? (
        <tr>
          <td colSpan={13} className="empty">
            {emptyText}
          </td>
        </tr>
      ) : (
        records.map((record) => (
          <tr
            key={record.id}
            className={cteHasAlert(record) ? "clickrow cte-alert" : "clickrow"}
            tabIndex={0}
            aria-label={`Detalhar CT-e ${record.number}`}
            onClick={() => onSelect(record)}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                onSelect(record);
              }
            }}
          >
            <td>{record.issuedAt}</td>
            <td>
              <strong>{record.number}</strong>
              <small className="cte-key">{record.key}</small>
            </td>
            <td>{formatFreight(record.merchandise)}</td>
            <td>{formatFreight(record.freight)}</td>
            <td>{formatFreight(record.audited)}</td>
            <td>{record.invoice || "Sem fatura"}</td>
            <td>
              {record.status}
              {record.findings?.map((f) => (
                <small key={f.type} className="cell-sub finding-tag">
                  ⚠ {CTE_FINDING_LABEL[f.type]}
                </small>
              ))}
              {record.pickupNote && (
                <small className="cell-sub" title={record.pickupNote}>
                  ℹ {record.pickupNote.split(":")[0]}
                </small>
              )}
            </td>
            <td>
              {record.carrier}
              {record.source?.carrierCnpj ? (
                <small className="cell-sub">{formatCnpj(record.source.carrierCnpj)}</small>
              ) : null}
            </td>
            <td>{record.branch}</td>
            <td>{record.recipient}</td>
            <td>{record.weight}</td>
            <td>{record.volumes}</td>
            <td className="cte-nf-cell">
              <InvoiceNumbers value={record.invoices} />
            </td>
          </tr>
        ))
      )}
    </tbody>
  );
}

/** Quantas NF-es a coluna mostra antes do botão "Mostrar mais". */
export const NF_PREVIEW_LIMIT = 6;

/** Números das NF-es do CT-e: mostra até 6 e expande sob demanda, sem abrir o detalhe. */
export function InvoiceNumbers({ value }: { value: string }) {
  const [expanded, setExpanded] = useState(false);
  const numbers = value
    .split(",")
    .map((n) => n.trim())
    .filter(Boolean);
  if (numbers.length <= NF_PREVIEW_LIMIT) return <span className="cte-nf-list">{value}</span>;
  const shown = expanded ? numbers : numbers.slice(0, NF_PREVIEW_LIMIT);
  return (
    <>
      <span className="cte-nf-list">{shown.join(", ")}</span>
      <button
        type="button"
        className="cte-nf-more"
        aria-expanded={expanded}
        onClick={(event) => {
          event.stopPropagation();
          setExpanded((open) => !open);
        }}
        onKeyDown={(event) => event.stopPropagation()}
      >
        {expanded ? "Mostrar menos" : `Mostrar mais (+${numbers.length - NF_PREVIEW_LIMIT})`}
      </button>
    </>
  );
}

/**
 * Ajuste manual: quando a tabela calcula mais do que o frete cobrado e a diferença cabe no
 * limite de Configurações, reduz componentes da decomposição com justificativa obrigatória.
 */
function ManualAdjustment({
  record,
  editing,
  setEditing,
  onSaved,
}: {
  record: CteRecord;
  editing: Record<string, string> | null;
  setEditing: (v: Record<string, string> | null) => void;
  onSaved: () => void;
}) {
  const { canWrite } = useAuditData();
  const adj = useCteAdjustments();
  const save = useServerFn(saveCteAdjustment);
  const queryClient = useQueryClient();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [undoing, setUndoing] = useState(false);
  const current = record.manualAdjustment;
  const check = adjustCheck(record, adj.limit);
  const charged = record.freight.status === "informed" ? record.freight.value : 0;

  async function persist(item: AdjustmentInput) {
    setBusy(true);
    setError("");
    try {
      await save({ data: item });
      await queryClient.invalidateQueries({ queryKey: [ADJUSTMENTS_QUERY_KEY] });
      setReason("");
      setEditing(null);
      setUndoing(false);
      onSaved();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  if (adj.loading) return null;
  if (!adj.available)
    return (
      <p className="square-notice info adj-box">
        Ajuste manual indisponível: falta criar a tabela de ajustes no banco (pedido à Lovable).
      </p>
    );

  // Ajuste em vigor: mostra o que mudou e permite desfazer (também com justificativa).
  if (current && !current.stale)
    return (
      <div className="adj-box adj-done">
        <div className="adj-head">
          <b>
            <PencilLine aria-hidden="true" /> Auditoria ajustada manualmente
          </b>
          <span className="small-note">
            {current.created_by_email ? `por ${current.created_by_email}` : ""}
            {current.created_at
              ? ` em ${new Date(current.created_at).toLocaleString("pt-BR")}`
              : ""}
          </span>
        </div>
        <ul>
          {current.components.map((c) => (
            <li key={c.name}>
              {c.name}: {brl(c.calculated)} → <b>{brl(c.adjusted)}</b>
            </li>
          ))}
        </ul>
        <p className="small-note">
          Total calculado {brl(current.audited_before)} → ajustado {brl(current.audited_after)}.
          Motivo: {current.reason}
        </p>
        {undoing ? (
          <div className="adj-form">
            <label htmlFor="adj-reason">
              Motivo para desfazer
              <Help text="Fica no histórico do CT-e junto com o ajuste desfeito." />
            </label>
            <textarea
              id="adj-reason"
              rows={2}
              maxLength={1000}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
            <div className="adj-actions">
              <Button
                type="button"
                variant="approved"
                size="approved"
                className="btn-primary"
                disabled={busy || reason.trim().length < MIN_REASON}
                onClick={() =>
                  void persist({
                    cte_key: record.key,
                    action: "desfazer",
                    components: [],
                    audited_before: current.audited_before,
                    audited_after: current.audited_before,
                    charged,
                    reason,
                  })
                }
              >
                {busy ? "Gravando…" : "Confirmar desfazer"}
              </Button>
              <Button type="button" variant="outline" onClick={() => setUndoing(false)}>
                Cancelar
              </Button>
              {error && <span className="small-note error-note">{error}</span>}
            </div>
          </div>
        ) : (
          canWrite && (
            <Button type="button" variant="outline" size="sm" onClick={() => setUndoing(true)}>
              <Undo2 aria-hidden="true" /> Desfazer ajuste
            </Button>
          )
        )}
      </div>
    );

  if (!check.ok)
    return record.auditOutcome === "abaixo" ? (
      <p className="small-note adj-box">
        {current?.stale && "O ajuste anterior deixou de valer porque a auditoria mudou. "}
        {check.reason}
      </p>
    ) : null;

  if (!editing)
    return (
      <div className="adj-box">
        <div className="adj-head">
          <span>
            A tabela calculou <b>{brl(check.diff)}</b> a mais do que o frete cobrado. Diferenças
            pequenas ({adj.limit ? limitText(adj.limit) : ""}) podem ser ajustadas por componente.
            <Help text="Reduza o valor calculado dos componentes que explicam a diferença (ex.: arredondamento do pedágio). O total ajustado não pode ficar abaixo do frete cobrado. Fica registrado quem ajustou, quando e por quê." />
          </span>
          <Button
            type="button"
            variant="approved"
            size="approved"
            disabled={!canWrite}
            title={canWrite ? undefined : "Seu perfil só consulta."}
            onClick={() => setEditing({})}
          >
            <PencilLine aria-hidden="true" /> Ajustar manualmente
          </Button>
        </div>
      </div>
    );

  const result = validateAdjustment(record, editing, reason);
  return (
    <div className="adj-box adj-form">
      <p className="small-note">
        Digite na coluna <b>Ajuste manual</b> o novo valor dos componentes que quer reduzir (deixe
        em branco os que ficam como estão). Frete cobrado: <b>{brl(charged)}</b>.
        {result.ok && (
          <>
            {" "}
            Total ajustado: <b>{brl(result.total)}</b>.
          </>
        )}
      </p>
      <label htmlFor="adj-reason">
        Justificativa
        <Help text="Obrigatória. Explique a diferença (ex.: arredondamento do pedágio por fração de 100 kg)." />
      </label>
      <textarea
        id="adj-reason"
        rows={2}
        maxLength={1000}
        placeholder={`mínimo ${MIN_REASON} caracteres`}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
      />
      <div className="adj-actions">
        <Button
          type="button"
          variant="approved"
          size="approved"
          className="btn-primary"
          disabled={busy || !result.ok}
          onClick={() =>
            result.ok &&
            void persist({
              cte_key: record.key,
              action: "ajuste",
              components: result.components,
              audited_before: record.audited.status === "informed" ? record.audited.value : 0,
              audited_after: result.total,
              charged,
              reason,
            })
          }
        >
          {busy ? "Gravando…" : "Salvar ajuste"}
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            setEditing(null);
            setReason("");
            setError("");
          }}
        >
          Cancelar
        </Button>
        <span className={`small-note ${error ? "error-note" : ""}`} role="status">
          {error || (!result.ok ? result.problem : "")}
        </span>
      </div>
    </div>
  );
}
