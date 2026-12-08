import { useState } from "react";
import { FileText, Scale, Truck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { formatCnpj } from "@/lib/cte-mapping";
import { cteHasAlert, formatFreight, getDacteUrl, type CteRecord } from "./cte-detail-data";

export function CteDetails({ record, onClose }: { record: CteRecord | null; onClose: () => void }) {
  const dacte = getDacteUrl(record?.dacteUrl);
  return (
    <Dialog
      open={record !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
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
                </>
              )}
            </div>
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
                      </tr>
                    ))
                  )}
                </tbody>
                <tfoot>
                  <tr>
                    <td>Total do frete</td>
                    <td>{formatFreight(record.freight)}</td>
                    <td>{formatFreight(record.audited)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
            <div className="calculation-evidence">
              <h3>Memória de cálculo</h3>
              <p>{record.tableVersion || "Tabela e versão não identificadas."}</p>
              <p>
                {record.calculationMemory ||
                  "Memória de cálculo não disponível. Nenhum valor foi estimado."}
              </p>
            </div>
            <div className="detail-footer">
              {!dacte && <span className="small-note">DACTE não disponível para este CT-e.</span>}
              {dacte ? (
                <Button asChild variant="approved" size="approved" className="btn-primary">
                  <a href={dacte} target="_blank" rel="noopener noreferrer">
                    <FileText /> Abrir DACTE (PDF)
                  </a>
                </Button>
              ) : (
                <Button variant="approved" size="approved" disabled>
                  <FileText /> Abrir DACTE (PDF)
                </Button>
              )}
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
            <td>{record.status}</td>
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
