import { useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { FileUp, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CTE_IMPORT_BATCH, CTE_RETENTION_MONTHS, importCtes } from "@/lib/cte-source.functions";
import { collectCtes, readXmlFiles, summarizeRejections, type RejectedXml } from "@/lib/cte-import";
import { errorMessage } from "@/lib/audit-schemas";

type Summary = {
  read: number;
  inserted: number;
  updated: number;
  skippedOld: number;
  duplicates: number;
  rejected: RejectedXml[];
  failed?: string;
};

const plural = (n: number, one: string, many: string) =>
  `${n.toLocaleString("pt-BR")} ${n === 1 ? one : many}`;

/**
 * Importa os XMLs autorizados de CT-e (.xml ou .zip) para a auditoria. Os XMLs são lidos
 * no navegador e só os dados usados na auditoria são gravados, por 6 meses.
 */
export function CteImportButton({
  canWrite,
  onImported,
}: {
  canWrite: boolean;
  onImported: () => void;
}) {
  const importBatch = useServerFn(importCtes);
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState("");
  const [summary, setSummary] = useState<Summary | null>(null);

  async function run(files: File[]) {
    if (!files.length) return;
    setSummary(null);
    setBusy("Lendo os arquivos…");
    const opened = await readXmlFiles(files);
    const collected = collectCtes(opened.xmls);
    const result: Summary = {
      read: collected.ctes.length,
      inserted: 0,
      updated: 0,
      skippedOld: 0,
      duplicates: collected.duplicates,
      rejected: [...opened.rejected, ...collected.rejected],
    };
    try {
      for (let i = 0; i < collected.ctes.length; i += CTE_IMPORT_BATCH) {
        setBusy(
          `Gravando ${Math.min(i + CTE_IMPORT_BATCH, collected.ctes.length).toLocaleString("pt-BR")} de ${collected.ctes.length.toLocaleString("pt-BR")} CT-es…`,
        );
        const r = await importBatch({
          data: { ctes: collected.ctes.slice(i, i + CTE_IMPORT_BATCH) },
        });
        result.inserted += r.inserted;
        result.updated += r.updated;
        result.skippedOld += r.skippedOld;
      }
    } catch (error) {
      result.failed = errorMessage(error);
    } finally {
      setBusy("");
      setSummary(result);
      if (result.inserted || result.updated) onImported();
    }
  }

  const groups = summary ? summarizeRejections(summary.rejected) : [];
  return (
    <span className="cte-import">
      <input
        ref={input}
        type="file"
        accept=".xml,.zip,application/xml,text/xml,application/zip"
        multiple
        hidden
        aria-label="Arquivos XML de CT-e"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          void run(files);
        }}
      />
      <Button
        type="button"
        variant="approved"
        size="approved"
        className="btn"
        disabled={!canWrite || Boolean(busy)}
        title={
          canWrite
            ? "Envie os XMLs autorizados dos CT-es (.xml ou .zip)"
            : "Seu perfil não pode importar CT-es"
        }
        onClick={() => input.current?.click()}
      >
        <FileUp aria-hidden="true" />
        {busy ? "Importando…" : "Importar XMLs de CT-e"}
      </Button>
      {busy && (
        <span className="filter-meta" role="status">
          {busy}
        </span>
      )}
      {summary && (
        <div className={`cte-import-summary ${summary.failed ? "is-error" : ""}`} role="status">
          <button
            type="button"
            className="cte-import-close"
            aria-label="Fechar resumo da importação"
            onClick={() => setSummary(null)}
          >
            <X />
          </button>
          <b>
            {summary.failed
              ? "Importação interrompida"
              : summary.inserted || summary.updated
                ? "Importação concluída"
                : "Nenhum CT-e importado"}
          </b>
          <ul>
            {summary.inserted > 0 && (
              <li>{plural(summary.inserted, "CT-e novo", "CT-es novos")}</li>
            )}
            {summary.updated > 0 && (
              <li>
                {plural(
                  summary.updated,
                  "CT-e já existente atualizado",
                  "CT-es já existentes atualizados",
                )}
              </li>
            )}
            {summary.skippedOld > 0 && (
              <li>
                {plural(summary.skippedOld, "CT-e ignorado", "CT-es ignorados")}: emitidos há mais
                de {CTE_RETENTION_MONTHS} meses
              </li>
            )}
            {summary.duplicates > 0 && (
              <li>
                {plural(summary.duplicates, "XML repetido", "XMLs repetidos")} no envio (contado uma
                vez)
              </li>
            )}
            {groups.map((g) => (
              <li key={g.error}>
                {plural(g.count, "arquivo recusado", "arquivos recusados")}: {g.error}
                <small> — ex.: {g.examples.join("; ")}</small>
              </li>
            ))}
            {summary.failed && <li className="cte-import-error">{summary.failed}</li>}
          </ul>
          {summary.failed && summary.inserted + summary.updated > 0 && (
            <small>
              Os lotes anteriores ao erro foram gravados. Reenvie os arquivos para completar.
            </small>
          )}
        </div>
      )}
    </span>
  );
}
