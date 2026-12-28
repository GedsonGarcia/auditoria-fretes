import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { BadgePercent, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DISCOUNT_KIND_LABEL,
  discountProblems,
  suggestedDiscount,
  type DiscountKind,
} from "@/lib/invoice-discount";
import { saveInvoiceDiscount, type DiscountInput } from "@/lib/invoice-discount.functions";
import { errorMessage } from "@/lib/audit-schemas";
import type { InvoiceCteRow } from "@/lib/invoice-cte-sheet";
import { useAuditData } from "./AuditData";
import { Help } from "./Help";
import { DISCOUNTS_QUERY_KEY, useInvoiceDiscounts } from "./useInvoiceDiscounts";

const money = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const dateBr = (d: string) => d.split("-").reverse().join("/");
const todayBr = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
const parseMoney = (v: string) => {
  const t = v.trim();
  if (!t) return 0;
  const n = Number(t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN;
};
const asText = (n: number) => (n > 0 ? n.toFixed(2).replace(".", ",") : "");

/**
 * Registro do desconto/correção obtidos da transportadora para a fatura. O valor entra no
 * Saving como realizado da auditoria; os alertas dos CT-es marcados ficam resolvidos.
 */
export function InvoiceDiscountPanel({
  invoiceId,
  rows,
  auditing,
}: {
  invoiceId: string;
  rows: InvoiceCteRow[];
  auditing: boolean;
}) {
  const { canWrite } = useAuditData();
  const discounts = useInvoiceDiscounts();
  const save = useServerFn(saveInvoiceDiscount);
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [kind, setKind] = useState<DiscountKind>("desconto_fatura");
  const [obtainedOn, setObtainedOn] = useState(todayBr());
  const [documentRef, setDocumentRef] = useState("");
  const [notes, setNotes] = useState("");
  const [reversing, setReversing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (discounts.loading) return null;
  const active = discounts.byInvoice.get(invoiceId) ?? [];
  const candidates = rows
    .filter((r) => r.record)
    .map((r) => ({ row: r, suggestion: suggestedDiscount(r.record) }));

  async function persist(item: DiscountInput) {
    setBusy(true);
    setError("");
    try {
      await save({ data: item });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: [DISCOUNTS_QUERY_KEY] }),
        queryClient.invalidateQueries({ queryKey: ["occurrences"] }),
      ]);
      setOpen(false);
      setReversing(null);
      setPicked({});
      setNotes("");
      setDocumentRef("");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const startForm = () => {
    // Já vêm marcados os CT-es com valor a pedir (acima da tabela ou agrupamento).
    const initial: Record<string, string> = {};
    for (const c of candidates)
      if (c.suggestion.amount > 0) initial[c.row.record!.key] = asText(c.suggestion.amount);
    setPicked(initial);
    setObtainedOn(todayBr());
    setError("");
    setOpen(true);
  };

  const ctes = Object.entries(picked).map(([cte_key, v]) => ({ cte_key, amount: parseMoney(v) }));
  const badAmount = ctes.some((c) => Number.isNaN(c.amount));
  const total =
    Math.round(ctes.reduce((t, c) => t + (Number.isNaN(c.amount) ? 0 : c.amount), 0) * 100) / 100;
  const problems = [
    ...(badAmount ? ["Valor inválido em algum CT-e."] : []),
    ...discountProblems({ amount: total, obtained_on: obtainedOn, ctes, notes, today: todayBr() }),
  ];

  return (
    <div className="adj-box discount-box">
      {active.map((d) => (
        <div key={d.id} className="discount-done">
          <div className="adj-head">
            <b>
              <BadgePercent aria-hidden="true" /> {DISCOUNT_KIND_LABEL[d.kind]}: {money(d.amount)}{" "}
              obtido em {dateBr(d.obtained_on)}
            </b>
            <span className="small-note">
              {d.document_ref ? `Doc. ${d.document_ref} · ` : ""}
              {d.ctes.length} CT-e{d.ctes.length === 1 ? "" : "s"}
              {d.created_by_email ? ` · por ${d.created_by_email}` : ""}
            </span>
          </div>
          <p className="small-note">{d.notes}</p>
          {reversing === d.id ? (
            <div className="adj-form">
              <label htmlFor={`rev-${d.id}`}>Motivo do estorno</label>
              <textarea
                id={`rev-${d.id}`}
                rows={2}
                maxLength={1000}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
              <div className="adj-actions">
                <Button
                  type="button"
                  variant="approved"
                  size="approved"
                  className="btn-primary"
                  disabled={busy || notes.trim().length < 10}
                  onClick={() => void persist({ action: "estornar", reverses_id: d.id, notes })}
                >
                  {busy ? "Gravando…" : "Confirmar estorno"}
                </Button>
                <Button type="button" variant="outline" onClick={() => setReversing(null)}>
                  Cancelar
                </Button>
                {error && <span className="small-note error-note">{error}</span>}
              </div>
            </div>
          ) : (
            canWrite && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setNotes("");
                  setError("");
                  setReversing(d.id);
                }}
              >
                <Undo2 aria-hidden="true" /> Estornar registro
              </Button>
            )
          )}
        </div>
      ))}

      {!open ? (
        <div className="adj-head">
          <span>
            {active.length
              ? "Obteve outro desconto ou correção nesta fatura?"
              : "A transportadora concedeu desconto ou corrigiu a cobrança desta fatura?"}
            <Help text="Registre o valor obtido (desconto na fatura, nota de débito, CT-e substituto ou de anulação). Ele entra no Saving como realizado da auditoria, no mês em que foi obtido, e os alertas dos CT-es marcados ficam resolvidos. O registro não é editado: para corrigir, estorne e registre de novo." />
          </span>
          <Button
            type="button"
            variant="outline"
            disabled={!canWrite || !discounts.available || auditing || !candidates.length}
            title={
              !discounts.available
                ? "Falta criar a tabela de descontos no banco (pedido à Lovable, item 11)."
                : !canWrite
                  ? "Seu perfil só consulta."
                  : auditing
                    ? "Aguarde a auditoria dos CT-es."
                    : !candidates.length
                      ? "Nenhum CT-e desta fatura foi importado."
                      : undefined
            }
            onClick={startForm}
          >
            <BadgePercent aria-hidden="true" /> Registrar desconto/correção
          </Button>
        </div>
      ) : (
        <div className="adj-form discount-form">
          <p className="small-note">
            Marque os CT-es corrigidos e confira o valor obtido em cada um (já vem a diferença
            calculada pela auditoria; ajuste se o desconto foi parcial).
          </p>
          <div className="discount-table-wrap">
            <table className="discount-table">
              <thead>
                <tr>
                  <th aria-label="Marcar" />
                  <th>CT-e</th>
                  <th>Destinatário</th>
                  <th>Cobrado</th>
                  <th>Auditado</th>
                  <th>Motivo</th>
                  <th>Valor obtido (R$)</th>
                </tr>
              </thead>
              <tbody>
                {candidates.map(({ row, suggestion }) => {
                  const key = row.record!.key;
                  const on = key in picked;
                  return (
                    <tr key={key} className={on ? "on" : undefined}>
                      <td>
                        <input
                          type="checkbox"
                          aria-label={`Marcar CT-e ${row.number}`}
                          checked={on}
                          onChange={(e) => {
                            const next = { ...picked };
                            if (e.target.checked) next[key] = asText(suggestion.amount);
                            else delete next[key];
                            setPicked(next);
                          }}
                        />
                      </td>
                      <td>{row.number}</td>
                      <td>{row.recipient}</td>
                      <td>{row.freight}</td>
                      <td>{row.audited}</td>
                      <td>{suggestion.reasons.join(", ") || "—"}</td>
                      <td>
                        <input
                          aria-label={`Valor obtido no CT-e ${row.number}`}
                          inputMode="decimal"
                          disabled={!on}
                          value={picked[key] ?? ""}
                          onChange={(e) => setPicked({ ...picked, [key]: e.target.value })}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={6}>Total obtido</td>
                  <td>
                    <b>{money(total)}</b>
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
          <div className="corr-grid">
            <label>
              <span>Forma</span>
              <select value={kind} onChange={(e) => setKind(e.target.value as DiscountKind)}>
                {(Object.keys(DISCOUNT_KIND_LABEL) as DiscountKind[]).map((k) => (
                  <option key={k} value={k}>
                    {DISCOUNT_KIND_LABEL[k]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>
                Data em que foi obtido{" "}
                <Help text="Mês em que o valor entra no Saving como realizado." />
              </span>
              <input
                type="date"
                max={todayBr()}
                value={obtainedOn}
                onChange={(e) => setObtainedOn(e.target.value)}
              />
            </label>
            <label>
              <span>Nº do documento</span>
              <input
                maxLength={120}
                placeholder="fatura corrigida, nota de débito, CT-e…"
                value={documentRef}
                onChange={(e) => setDocumentRef(e.target.value)}
              />
            </label>
          </div>
          <label htmlFor="disc-notes">
            Observação
            <Help text="Obrigatória. Ex.: desconto aprovado por e-mail em 10/12, abatido na fatura 4521." />
          </label>
          <textarea
            id="disc-notes"
            rows={2}
            maxLength={1000}
            placeholder="mínimo 10 caracteres"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
          <div className="adj-actions">
            <Button
              type="button"
              variant="approved"
              size="approved"
              className="btn-primary"
              disabled={busy || problems.length > 0}
              onClick={() =>
                void persist({
                  action: "registrar",
                  invoice_id: invoiceId,
                  amount: total,
                  obtained_on: obtainedOn,
                  kind,
                  document_ref: documentRef.trim(),
                  ctes,
                  notes,
                })
              }
            >
              {busy ? "Gravando…" : `Registrar ${money(total)}`}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setOpen(false);
                setError("");
              }}
            >
              Cancelar
            </Button>
            <span className={`small-note ${error ? "error-note" : ""}`} role="status">
              {error || problems.join(" ")}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
