import { useState } from "react";
import { FileText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/audit-schemas";
import { getDacte } from "@/lib/dacte.functions";
import { getDacteUrl, type CteRecord } from "./cte-detail-data";

/** Abre o PDF do DACTE: o link do documento, quando houver, ou o PDF montado com os dados do XML. */
export function DacteButton({ record }: { record: CteRecord }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [problems, setProblems] = useState<string[]>([]);
  const [blocked, setBlocked] = useState("");
  const link = getDacteUrl(record.dacteUrl);
  const label = "Abrir DACTE (PDF)";

  if (link)
    return (
      <Button asChild variant="approved" size="approved" className="btn-primary">
        <a href={link} target="_blank" rel="noopener noreferrer">
          <FileText /> {label}
        </a>
      </Button>
    );

  const open = async () => {
    // A aba precisa nascer no clique; depois da consulta o navegador a trataria como pop-up.
    const tab = window.open("", "_blank");
    if (tab) {
      tab.document.title = `DACTE CT-e ${record.number}`;
      tab.document.body.textContent = "Gerando o DACTE…";
    }
    setBusy(true);
    setError("");
    setProblems([]);
    setBlocked("");
    try {
      // O gerador de PDF só é baixado quando alguém abre um DACTE.
      const [dacte, { renderDactePdf }] = await Promise.all([
        getDacte({ data: { key: record.key } }),
        import("@/lib/dacte-pdf"),
      ]);
      const bytes = await renderDactePdf(dacte);
      const url = URL.createObjectURL(
        new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "application/pdf" }),
      );
      setProblems(dacte.problems);
      if (tab && !tab.closed) tab.location.replace(url);
      else setBlocked(url);
    } catch (e) {
      tab?.close();
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const valid = /^\d{44}$/.test(record.key);
  return (
    <>
      <div className="small-note" aria-live="polite">
        {!valid && "DACTE não disponível: CT-e sem chave de acesso."}
        {error && <span role="alert">{error}</span>}
        {blocked && (
          <a href={blocked} download={`DACTE-${record.key}.pdf`}>
            O navegador bloqueou a nova aba. Baixar o DACTE.
          </a>
        )}
        {problems.length > 0 && (
          <div role="alert">
            <b>Confira este CT-e:</b>
            {problems.map((p) => (
              <div key={p}>{p}</div>
            ))}
          </div>
        )}
      </div>
      <Button
        variant="approved"
        size="approved"
        className="btn-primary"
        disabled={!valid || busy}
        onClick={() => void open()}
      >
        <FileText /> {busy ? "Gerando DACTE…" : label}
      </Button>
    </>
  );
}
