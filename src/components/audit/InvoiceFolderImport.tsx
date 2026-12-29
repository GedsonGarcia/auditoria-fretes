import { useRef, useState } from "react";
import { FolderOpen, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/audit-schemas";
import { CTE_RETENTION_MONTHS } from "@/lib/cte-source.functions";
import { filesFromInput, openFolder } from "@/lib/folder-access";
import {
  planFolder,
  type FolderFile,
  type FolderInvoice,
  type FolderPlan,
} from "@/lib/invoice-folder";
import { useAuditData, type FolderImportResult } from "./AuditData";

const plural = (n: number, one: string, many: string) =>
  `${n.toLocaleString("pt-BR")} ${n === 1 ? one : many}`;
const money = (value: number) =>
  value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const date = (iso: string) => iso.split("-").reverse().join("/");

function InvoiceLine({ invoice }: { invoice: FolderInvoice }) {
  const total = invoice.total ?? invoice.sum;
  return (
    <li>
      <div className="folder-line">
        <b>{invoice.number ? `Fatura ${invoice.number}` : invoice.folder}</b>
        {invoice.carrierName && <span>{invoice.carrierName}</span>}
        {invoice.keys.length > 0 && (
          <span>
            {plural(invoice.keys.length, "CT-e", "CT-es")}
            {invoice.newCtes.length > 0 &&
              ` (${plural(invoice.newCtes.length, "novo", "novos")} no portal)`}
          </span>
        )}
        {total !== null && <span>{money(total)}</span>}
        {invoice.dueOn && <span>Vencimento {date(invoice.dueOn)}</span>}
      </div>
      {invoice.warning && (
        <span className="small-note">
          {invoice.warning} CT-es: {money(invoice.sum ?? 0)}. A fatura entra assim mesmo, para você
          auditar.
        </span>
      )}
      {invoice.reasons.map((r) => (
        <span className="small-note" key={r}>
          {r}
        </span>
      ))}
      {invoice.status === "problem" && invoice.origin && (
        <small className="cell-sub">E-mail: {invoice.origin}</small>
      )}
    </li>
  );
}

/**
 * Importa de uma vez as faturas que a rotina diária baixou dos e-mails: lê a pasta, mostra o
 * que está pronto, o que aguarda CT-es e o que tem problema, e grava com um clique.
 */
export function InvoiceFolderImport() {
  const { data, canWrite, loading, findCtes, importFolder } = useAuditData();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [folderName, setFolderName] = useState("");
  const [plan, setPlan] = useState<FolderPlan | null>(null);
  const [result, setResult] = useState<FolderImportResult | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const check = async (name: string, files: FolderFile[]) => {
    setFolderName(name);
    setBusy("Conferindo as faturas…");
    setPlan(
      await planFolder(files, data, {
        today: new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" }),
        retentionMonths: CTE_RETENTION_MONTHS,
        findCtes,
      }),
    );
  };
  const run = async (text: string, action: () => Promise<void>) => {
    setBusy(text);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy("");
    }
  };
  const open = (choose: boolean) =>
    run("Lendo a pasta…", async () => {
      setPlan(null);
      setResult(null);
      const opened = await openFolder(choose);
      if (opened === "unsupported") input.current?.click();
      else if (opened) await check(opened.name, opened.files);
    });
  const confirm = (ready: FolderInvoice[]) =>
    run("Importando…", async () => {
      const done = await importFolder(ready, setBusy);
      setResult(done);
      setPlan(null);
    });

  const group = (status: FolderInvoice["status"]) =>
    plan?.invoices.filter((i) => i.status === status) ?? [];
  const ready = group("ready");
  const waiting = group("waiting");
  const problems = group("problem");
  const disabled = !canWrite || loading || Boolean(busy);

  return (
    <div className="panel folder-import">
      <div className="panel-head">
        <div>
          <div className="panel-title">Faturas recebidas por e-mail</div>
          <div className="panel-sub">
            Importa de uma vez as faturas da pasta &quot;Faturas Portal&quot;, em Documentos
          </div>
        </div>
      </div>
      <div className="panel-body">
        <input
          ref={(element) => {
            input.current = element;
            element?.setAttribute("webkitdirectory", "");
          }}
          type="file"
          hidden
          multiple
          aria-label="Pasta das faturas"
          onChange={(e) => {
            const chosen = filesFromInput(Array.from(e.target.files ?? []));
            e.target.value = "";
            if (chosen.name) void run("Lendo a pasta…", () => check(chosen.name, chosen.files));
          }}
        />
        <div className="folder-actions">
          <Button
            type="button"
            variant="approved"
            size="approved"
            className={plan && ready.length ? "btn" : "btn btn-primary"}
            disabled={disabled}
            onClick={() => void open(false)}
          >
            <FolderOpen aria-hidden="true" />
            Importar faturas da pasta
          </Button>
          <Button
            type="button"
            variant="approved"
            size="approved"
            className="btn btn-sm"
            disabled={disabled}
            onClick={() => void open(true)}
          >
            Trocar pasta
          </Button>
          <span className="small-note" role="status">
            {!canWrite && !loading
              ? "Seu perfil não possui permissão para importar faturas."
              : busy || (plan ? `Pasta: ${folderName}` : "")}
          </span>
        </div>
        {error && (
          <div className="square-notice error" role="alert">
            {error}
          </div>
        )}
        {result && (
          <div className={`square-notice ${result.failed.length ? "error" : "ok"}`} role="status">
            {plural(result.imported.length, "fatura importada", "faturas importadas")} e{" "}
            {plural(result.newCtes, "CT-e novo", "CT-es novos")}.
            {result.failed.map((f) => (
              <div key={f.number}>
                Fatura {f.number}: {f.error}
              </div>
            ))}
          </div>
        )}
        {plan && !busy && (
          <>
            <span className="small-note">
              {plan.invoices.length
                ? `${plural(ready.length, "pronta", "prontas")}, ${waiting.length} aguardando CT-es, ${problems.length} com problema.`
                : "Nenhuma fatura nova nesta pasta."}
              {plan.skipped > 0 &&
                ` ${plural(plan.skipped, "já importada foi ignorada", "já importadas foram ignoradas")}.`}
            </span>
            {ready.length > 0 && (
              <>
                <ul className="folder-group" aria-label="Faturas prontas">
                  {ready.map((i) => (
                    <InvoiceLine key={i.folder} invoice={i} />
                  ))}
                </ul>
                <div className="folder-actions">
                  <Button
                    type="button"
                    variant="approved"
                    size="approved"
                    className="btn btn-primary"
                    disabled={disabled}
                    onClick={() => void confirm(ready)}
                  >
                    <Upload aria-hidden="true" />
                    Confirmar importação de {plural(ready.length, "fatura", "faturas")}
                  </Button>
                </div>
              </>
            )}
            {waiting.length > 0 && (
              <details open>
                <summary>Aguardando CT-es ({waiting.length})</summary>
                <ul className="folder-group">
                  {waiting.map((i) => (
                    <InvoiceLine key={i.folder} invoice={i} />
                  ))}
                </ul>
              </details>
            )}
            {problems.length > 0 && (
              <details open={!ready.length}>
                <summary>Com problema ({problems.length})</summary>
                <ul className="folder-group">
                  {problems.map((i) => (
                    <InvoiceLine key={i.folder} invoice={i} />
                  ))}
                </ul>
              </details>
            )}
          </>
        )}
      </div>
    </div>
  );
}
