import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { CTE_NOT_IMPORTED, INVOICE_WAITING_CTES, type MissingCtes } from "@/lib/invoice-sheet";
import {
  summarizeInvoiceCtes,
  type InvoiceCteSituation,
  type InvoiceCteSummary,
} from "@/lib/invoice-pending";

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
] as const;

export function matchesInvoiceCteFilter(summary: InvoiceCteSummary, filter: string) {
  const pending = summary.missing.length + summary.ambiguous.length;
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

/** Situação da fatura: aguardando CT-es, com CT-e faltante ou o status gravado. */
export function InvoiceSituation({
  summary,
  status,
}: {
  summary: InvoiceCteSummary;
  status: string;
}) {
  if (summary.waiting)
    return (
      <span className="tag amber" title="Nenhum CT-e desta fatura foi importado ainda.">
        {INVOICE_WAITING_CTES}
      </span>
    );
  const pending = summary.missing.length + summary.ambiguous.length;
  return (
    <span className="invoice-situation">
      <span>{status}</span>
      {pending > 0 && (
        <span className="tag red">
          {pending} {pending === 1 ? "CT-e não importado" : "CT-es não importados"}
        </span>
      )}
    </span>
  );
}

/** Lista dos CT-es da fatura, com os não importados em destaque. */
export function InvoiceCtesDialog({
  invoice,
  items,
  carrier,
  branchName,
  onClose,
}: {
  invoice: { number: string; status: string } | null;
  items: InvoiceItemView[];
  carrier: string;
  branchName: (id: string | null) => string;
  onClose: () => void;
}) {
  const summary = summarizeInvoiceCtes(items);
  const pending = summary.missing.length + summary.ambiguous.length;
  // Não importados primeiro, para ficarem à vista.
  const order = { nao_importado: 0, ambiguo: 1, importado: 2 } as const;
  const sorted = [...items].sort(
    (a, b) =>
      order[a.cte_situation ?? (a.cte_key ? "importado" : "nao_importado")] -
      order[b.cte_situation ?? (b.cte_key ? "importado" : "nao_importado")],
  );
  return (
    <Dialog
      open={invoice !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="cte-dialog invoice-ctes-dialog">
        <div className="detail-heading">
          <div className="eyebrow">CT-ES DA FATURA</div>
          <DialogTitle>Fatura {invoice?.number}</DialogTitle>
          <DialogDescription>
            {carrier} · {summary.imported} de {summary.total} CT-e(s) importado(s)
          </DialogDescription>
        </div>
        {summary.waiting ? (
          <div className="invoice-ctes-alert waiting" role="status">
            <b>{INVOICE_WAITING_CTES}.</b> Nenhum CT-e desta fatura foi importado. Importe os XMLs
            na Auditoria de CT-es: cada CT-e é ligado a esta fatura automaticamente.
          </div>
        ) : pending > 0 ? (
          <div className="invoice-ctes-alert" role="status">
            <b>
              {pending} {pending === 1 ? "CT-e não importado" : "CT-es não importados"}.
            </b>{" "}
            A fatura já está registrada; quando o XML for importado na Auditoria de CT-es, o CT-e é
            ligado a ela automaticamente.
          </div>
        ) : null}
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Nº do CT-e</th>
                <th>Situação</th>
                <th>Filial</th>
                <th>Chave de acesso</th>
                <th>Valor do CT-e</th>
              </tr>
            </thead>
            <tbody>
              {sorted.length ? (
                sorted.map((item) => {
                  const situation =
                    item.cte_situation ?? (item.cte_key ? "importado" : "nao_importado");
                  return (
                    <tr
                      key={item.id}
                      className={situation === "importado" ? undefined : "cte-not-imported"}
                    >
                      <td>
                        <b>{item.cte_number}</b>
                      </td>
                      <td>
                        {situation === "importado" ? (
                          <span className="tag green">Importado</span>
                        ) : situation === "ambiguo" ? (
                          <span
                            className="tag amber"
                            title="Há mais de um CT-e importado com este número para a transportadora."
                          >
                            Número repetido · informe a chave
                          </span>
                        ) : (
                          <span className="tag red">{CTE_NOT_IMPORTED}</span>
                        )}
                      </td>
                      <td>{situation === "importado" ? branchName(item.branch_id) : "—"}</td>
                      <td className="mono">{item.cte_key ?? "—"}</td>
                      <td>{money(item.charged_total)}</td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={5} className="empty">
                    Nenhum CT-e nesta fatura.
                  </td>
                </tr>
              )}
            </tbody>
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
