import { Button } from "@/components/ui/button";
import { InvoiceDiscountPanel } from "./InvoiceDiscountPanel";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { CTE_NOT_IMPORTED, INVOICE_WAITING_CTES, type MissingCtes } from "@/lib/invoice-sheet";
import {
  summarizeInvoiceCtes,
  type InvoiceCteSituation,
  type InvoiceCteSummary,
} from "@/lib/invoice-pending";
import type { InvoiceAudit } from "@/lib/invoice-audit";
import type { CteRecord } from "./cte-detail-data";
import { FileSpreadsheet } from "lucide-react";
import { fmtPct, type CtePpv, type InvoicePpv } from "@/lib/ppv";
import { buildStyledXlsx } from "@/lib/xlsx-styled";
import { buildInvoiceCteReport, type InvoiceCteReportInput } from "@/lib/invoice-cte-report";
import {
  alertCell,
  buildInvoiceCteRows,
  INVOICE_CTE_COLUMNS,
  invoiceCteTotals,
  pctText,
  type InvoiceCteRow,
} from "@/lib/invoice-cte-sheet";

/** Item da fatura como a tela recebe (pendentes já ligados aos XMLs que chegaram). */
export type InvoiceItemView = {
  id: string;
  invoice_id: string;
  branch_id: string | null;
  cte_key: string | null;
  cte_number: string;
  charged_total: number | null;
  cte_situation?: InvoiceCteSituation;
};

/** Filtro "Situação dos CT-es" da Auditoria de Faturas. */
export const INVOICE_CTE_FILTERS = [
  { value: "", label: "Todas" },
  { value: "waiting", label: INVOICE_WAITING_CTES },
  { value: "missing", label: "Com CT-e não importado" },
  { value: "complete", label: "Todos os CT-es importados" },
  { value: "correct", label: "Fatura correta" },
  { value: "alerts", label: "Com alertas" },
] as const;

export function matchesInvoiceCteFilter(summary: InvoiceAudit, filter: string) {
  const pending = summary.missing.length + summary.ambiguous.length;
  if (filter === "correct") return summary.correct;
  if (filter === "alerts") return summary.alerts > 0;
  if (filter === "waiting") return summary.waiting;
  if (filter === "missing") return pending > 0 && !summary.waiting;
  if (filter === "complete") return pending === 0;
  return true;
}

const money = (value: number | null) =>
  value === null ? "—" : value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/** Célula "CT-es localizados": importados de total, com os faltantes em destaque. */
export function InvoiceCteCount({ summary }: { summary: InvoiceCteSummary }) {
  const pending = summary.missing.length + summary.ambiguous.length;
  return (
    <span className="invoice-cte-count">
      <b>
        {summary.imported} de {summary.total}
      </b>
      {pending > 0 && (
        <small className="cte-missing-note">
          {pending} {pending === 1 ? "não importado" : "não importados"}
        </small>
      )}
    </span>
  );
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * Resultado da fatura: aguardando CT-es; CT-es associados ou não importados; e o resultado
 * da auditoria (FATURA CORRETA ou a quantidade de alertas).
 */
export function InvoiceSituation({ audit }: { audit: InvoiceAudit }) {
  if (audit.waiting)
    return (
      <span className="tag amber" title="Nenhum CT-e desta fatura foi importado ainda.">
        {INVOICE_WAITING_CTES}
      </span>
    );
  const pending = audit.missing.length + audit.ambiguous.length;
  return (
    <span className="invoice-situation">
      {pending > 0 ? (
        <span className="tag red">
          {plural(pending, "CT-e não importado", "CT-es não importados")}
        </span>
      ) : (
        <span className="invoice-situation-note">CT-es associados</span>
      )}
      {audit.loading ? (
        <span className="tag gray">Auditando…</span>
      ) : audit.correct ? (
        <span
          className="tag green"
          title="Todos os CT-es conferem com a tabela e com o valor da fatura."
        >
          FATURA CORRETA
        </span>
      ) : audit.alerts > 0 ? (
        <span
          className="tag red"
          title={
            audit.cteAlerts
              ? "CT-es com valor diferente da tabela ou sem auditoria. Abra Ver CT-es para os detalhes."
              : "O valor da fatura difere do valor auditado dos CT-es."
          }
        >
          {plural(audit.alerts, "ALERTA", "ALERTAS")}
        </span>
      ) : null}
    </span>
  );
}

/** Célula de valor auditado: total dos CT-es auditados, com aviso quando incompleto. */
export function AuditedValue({ audit }: { audit: InvoiceAudit }) {
  if (audit.loading) return <span className="muted-note">Auditando…</span>;
  if (audit.auditedValue === null) return <span className="muted-note">—</span>;
  const pending = audit.total - audit.imported + audit.notAudited;
  return (
    <span className="invoice-cte-count">
      <b>{money(audit.auditedValue)}</b>
      {!audit.auditComplete && pending > 0 && (
        <small className="muted-note">
          parcial · {plural(pending, "CT-e sem valor auditado", "CT-es sem valor auditado")}
        </small>
      )}
    </span>
  );
}

/** Célula de valor divergente: valor da fatura − valor auditado. */
export function DivergentValue({ audit }: { audit: InvoiceAudit }) {
  if (audit.loading) return <span className="muted-note">Auditando…</span>;
  if (audit.divergence === null)
    return (
      <span
        className="muted-note"
        title="Calculado quando todos os CT-es da fatura forem auditados."
      >
        —
      </span>
    );
  const diff = audit.divergence;
  if (Math.abs(diff) <= 0.01) return <span className="divergence ok">{money(0)}</span>;
  return (
    <span className={`divergence ${diff > 0 ? "over" : "under"}`}>
      {diff > 0 ? "+" : "−"}
      {money(Math.abs(diff))}
      <small>{diff > 0 ? "cobrado acima" : "cobrado abaixo"}</small>
    </span>
  );
}

/** Baixa o relatório dos CT-es da fatura em Excel, com o mesmo visual da janela. */
function exportInvoiceCtes(input: InvoiceCteReportInput) {
  const bytes = buildStyledXlsx(buildInvoiceCteReport(input));
  const url = URL.createObjectURL(
    new Blob([bytes as BlobPart], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = `fatura_${input.invoiceNumber.replace(/[^\w.-]+/g, "_")}_ctes.xlsx`;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * Planilha dos CT-es da fatura (Ver CT-es): CT-es com alerta primeiro e em vermelho; clicar na
 * linha abre o detalhe e a decomposição do frete, como na Auditoria de CT-es.
 */
export function InvoiceCtesDialog({
  invoice,
  items,
  carrier,
  auditedByKey,
  ppv = null,
  onOpenCte,
  onClose,
}: {
  invoice: { id: string; number: string; status: string } | null;
  items: InvoiceItemView[];
  carrier: string;
  auditedByKey: Map<string, CteRecord> | null;
  /** PPV dos CT-es e da fatura; null quando o PPV não está disponível. */
  ppv?: { byKey: Map<string, CtePpv>; invoice: InvoicePpv } | null;
  onOpenCte: (record: CteRecord) => void;
  onClose: () => void;
}) {
  const summary = summarizeInvoiceCtes(items);
  const rows = buildInvoiceCteRows(items, auditedByKey, ppv?.byKey ?? null);
  const invoicePpvResult = ppv?.invoice ?? null;
  const alerts = rows.filter((r) => r.alert).length;
  const totals = invoiceCteTotals(rows);
  const partial = totals.auditedCount < totals.total;
  const description = `${summary.imported} de ${summary.total} CT-e(s) importado(s) · ${
    auditedByKey === null
      ? "auditando…"
      : alerts
        ? plural(alerts, "CT-e com alerta", "CT-es com alerta")
        : "nenhum alerta"
  }`;
  const ppvText =
    invoicePpvResult && invoicePpvResult.evaluated > 0
      ? `PPV da fatura: ${fmtPct(invoicePpvResult.pct)} de frete sobre a mercadoria, limite ${fmtPct(invoicePpvResult.limit)} · ${invoicePpvResult.status === "acima" ? "acima do PPV" : "dentro do PPV"}. ${
          invoicePpvResult.above > 0
            ? `${plural(invoicePpvResult.above, "CT-e está acima", "CT-es estão acima")} do PPV${invoicePpvResult.status === "dentro" ? ", mas o total da fatura está dentro" : ""}.`
            : "Nenhum CT-e acima do PPV."
        }`
      : null;
  const open = (row: InvoiceCteRow) => {
    if (row.record) onOpenCte(row.record);
  };
  return (
    <Dialog
      open={invoice !== null}
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
    >
      <DialogContent className="cte-dialog invoice-ctes-dialog">
        <div className="invoice-sheet-head">
          <div className="detail-heading">
            <div className="eyebrow">CT-ES DA FATURA</div>
            <DialogTitle>Fatura {invoice?.number}</DialogTitle>
            <DialogDescription>
              {carrier} · {summary.imported} de {summary.total} CT-e(s) importado(s) ·{" "}
              {auditedByKey === null
                ? "auditando…"
                : alerts
                  ? plural(alerts, "CT-e com alerta", "CT-es com alerta")
                  : "nenhum alerta"}
            </DialogDescription>
          </div>
          <Button
            type="button"
            variant="outline"
            disabled={!rows.length}
            onClick={() =>
              invoice &&
              exportInvoiceCtes({
                invoiceNumber: invoice.number,
                carrier,
                description,
                rows,
                ppv: ppvText ? { text: ppvText, over: invoicePpvResult?.status === "acima" } : null,
              })
            }
          >
            <FileSpreadsheet aria-hidden="true" />
            Exportar Excel
          </Button>
        </div>
        {summary.waiting && (
          <div className="invoice-ctes-alert waiting" role="status">
            <b>{INVOICE_WAITING_CTES}.</b> Nenhum CT-e desta fatura foi importado. Importe os XMLs
            na Auditoria de CT-es: cada CT-e é ligado a esta fatura automaticamente.
          </div>
        )}
        {invoicePpvResult && invoicePpvResult.evaluated > 0 && (
          <div
            className={`invoice-ctes-alert ppv-summary ${invoicePpvResult.status === "acima" ? "ppv-over" : "ppv-ok"}`}
            role="status"
          >
            <b>
              PPV da fatura: {fmtPct(invoicePpvResult.pct)} de frete sobre a mercadoria, limite{" "}
              {fmtPct(invoicePpvResult.limit)} ·{" "}
              {invoicePpvResult.status === "acima" ? "acima do PPV" : "dentro do PPV"}.
            </b>{" "}
            {invoicePpvResult.above > 0
              ? `${plural(invoicePpvResult.above, "CT-e está acima", "CT-es estão acima")} do PPV${invoicePpvResult.status === "dentro" ? ", mas o total da fatura está dentro" : ""}.`
              : "Nenhum CT-e acima do PPV."}
            {invoicePpvResult.skipped > 0 &&
              ` ${plural(invoicePpvResult.skipped, "CT-e ficou", "CT-es ficaram")} fora do cálculo (sem PPV cadastrado para a filial/UF ou sem valor da mercadoria).`}
          </div>
        )}
        {rows.length > 0 && (
          <div className="invoice-totals" role="group" aria-label="Totais da fatura">
            <div>
              <span>Total da fatura</span>
              <b>{money(totals.charged)}</b>
              <small>frete cobrado em {plural(totals.total, "CT-e", "CT-es")}</small>
            </div>
            <div>
              <span>Total auditado</span>
              <b>{auditedByKey === null ? "Auditando…" : money(totals.audited)}</b>
              <small>
                {partial
                  ? `pela tabela em ${totals.auditedCount} de ${totals.total} CT-es`
                  : "pela tabela comercial"}
              </small>
            </div>
            <div>
              <span>Diferença</span>
              <b
                className={
                  Math.abs(totals.difference) <= 0.01
                    ? "ok"
                    : totals.difference > 0
                      ? "over"
                      : "under"
                }
              >
                {auditedByKey === null
                  ? "—"
                  : `${totals.difference > 0.01 ? "+" : totals.difference < -0.01 ? "−" : ""}${money(Math.abs(totals.difference))}`}
              </b>
              <small>
                {Math.abs(totals.difference) <= 0.01
                  ? "cobrado confere com a tabela"
                  : totals.difference > 0
                    ? "cobrado acima da tabela"
                    : "cobrado abaixo da tabela"}
                {partial && totals.auditedCount > 0 ? " (só CT-es auditados)" : ""}
              </small>
            </div>
            <div>
              <span>% de frete geral</span>
              <b>{pctText(totals.freightPct)}</b>
              <small>
                {totals.freightPct === null
                  ? "sem valor da mercadoria nos CT-es"
                  : `frete ÷ mercadoria em ${plural(totals.pctCount, "CT-e", "CT-es")}`}
              </small>
            </div>
          </div>
        )}
        {invoice && rows.length > 0 && (
          <InvoiceDiscountPanel
            invoiceId={invoice.id}
            rows={rows}
            auditing={auditedByKey === null}
          />
        )}
        <p className="small-note">
          CT-es ordenados por destinatário (A–Z); os com alerta ficam em vermelho. Clique em um CT-e
          para ver os dados e a decomposição do frete.
        </p>
        <div className="table-wrap invoice-sheet-wrap">
          <table className="invoice-sheet">
            <thead>
              <tr>
                {INVOICE_CTE_COLUMNS.map((c) => (
                  <th key={c}>{c}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.length ? (
                rows.map((row) => (
                  <tr
                    key={row.id}
                    className={`${row.alert ? "cte-alert" : ""} ${row.record ? "clickrow" : ""}`}
                    tabIndex={row.record ? 0 : undefined}
                    aria-label={row.record ? `Detalhar CT-e ${row.number}` : undefined}
                    onClick={() => open(row)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        open(row);
                      }
                    }}
                  >
                    <td>
                      <b>{row.number}</b>
                    </td>
                    <td>{row.issuedAt || "—"}</td>
                    <td>{row.recipient || "—"}</td>
                    <td className="invoice-sheet-nfs">{row.invoices || "—"}</td>
                    <td>{row.state || "—"}</td>
                    <td>{row.city || "—"}</td>
                    <td>{row.merchandise || "—"}</td>
                    <td>{row.weight || "—"}</td>
                    <td>{row.freight}</td>
                    <td>{row.audited}</td>
                    <td>{pctText(row.freightPct)}</td>
                    <td className={row.ppv?.status === "acima" ? "ppv-over-cell" : undefined}>
                      {row.ppvText || "—"}
                    </td>
                    <td className="invoice-sheet-alert">{alertCell(row) || "—"}</td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={INVOICE_CTE_COLUMNS.length} className="empty">
                    Nenhum CT-e nesta fatura.
                  </td>
                </tr>
              )}
            </tbody>
            {rows.length > 0 && (
              <tfoot>
                <tr>
                  <td colSpan={8}>Total</td>
                  <td>{money(totals.charged)}</td>
                  <td>{auditedByKey === null ? "Auditando…" : money(totals.audited)}</td>
                  <td>{pctText(totals.freightPct)}</td>
                  <td colSpan={2}>
                    {partial ? `${totals.auditedCount} de ${totals.total} CT-es auditados` : ""}
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
        <div className="actions">
          <Button type="button" variant="outline" onClick={onClose}>
            Fechar
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Coluna PPV da Auditoria de Faturas: % de frete da fatura contra o PPV ponderado. */
export function InvoicePpvCell({
  result,
  available,
  loading,
}: {
  result: InvoicePpv;
  available: boolean;
  loading: boolean;
}) {
  if (!available)
    return (
      <span className="muted-note" title="Cadastre o PPV em Configurações › Parametrizações">
        —
      </span>
    );
  if (loading) return <span className="muted-note">Auditando…</span>;
  if (result.status === "sem_dados") return <span className="muted-note">—</span>;
  if (result.status === "sem_ppv") return <span className="tag gray">Sem PPV cadastrado</span>;
  return (
    <div className="ppv-cell">
      <span className={`tag ${result.status === "acima" ? "red" : "green"}`}>
        {result.status === "acima" ? "Acima do PPV" : "Dentro do PPV"}
      </span>
      <small className="muted-note invoice-block-note">
        {fmtPct(result.pct)} de {fmtPct(result.limit)}
        {result.above > 0 && ` · ${plural(result.above, "CT-e acima", "CT-es acima")}`}
        {result.skipped > 0 && ` · ${result.skipped} fora do cálculo`}
      </small>
    </div>
  );
}

/** Resultado da importação de faturas, com os CT-es faltantes em destaque. */
export function InvoiceImportSummary({
  result,
  onClose,
}: {
  result: { count: number; ctes: number; missing: MissingCtes[] };
  onClose: () => void;
}) {
  const waiting = result.missing.filter((m) => m.all);
  const partial = result.missing.filter((m) => !m.all);
  return (
    <div className="invoice-import-summary" role="status">
      <div className="invoice-import-head">
        <b>
          {result.count} fatura(s) importada(s) · {result.ctes} CT-e(s) localizado(s) nos XMLs
        </b>
        <button type="button" className="btn btn-sm" onClick={onClose}>
          Fechar
        </button>
      </div>
      {waiting.length > 0 && (
        <div className="invoice-import-group">
          <span className="tag amber">{INVOICE_WAITING_CTES}</span>
          {waiting.map((m) => (
            <MissingLine key={m.invoice} missing={m} />
          ))}
        </div>
      )}
      {partial.length > 0 && (
        <div className="invoice-import-group">
          <span className="tag red">{CTE_NOT_IMPORTED}</span>
          {partial.map((m) => (
            <MissingLine key={m.invoice} missing={m} />
          ))}
        </div>
      )}
      {result.missing.length > 0 && (
        <p className="small-note">
          Importe os XMLs desses CT-es na Auditoria de CT-es: eles são ligados às faturas
          automaticamente.
        </p>
      )}
    </div>
  );
}

function MissingLine({ missing }: { missing: MissingCtes }) {
  const shown = missing.numbers.slice(0, 40);
  return (
    <div className="invoice-missing-line">
      <span>Fatura {missing.invoice}:</span>
      {shown.map((n) => (
        <span key={n} className="cte-missing-chip" title={CTE_NOT_IMPORTED}>
          {n}
        </span>
      ))}
      {missing.numbers.length > shown.length && (
        <small>e mais {missing.numbers.length - shown.length}</small>
      )}
    </div>
  );
}
