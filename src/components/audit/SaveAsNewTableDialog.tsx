import { useEffect } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";

export type SaveAsNewChoice = "nova" | "versao" | null;

/**
 * Pergunta feita ao salvar uma tabela em edição quando a transportadora foi trocada:
 * Sim grava uma tabela nova (a anterior continua valendo para a outra transportadora);
 * Não grava como nova versão da mesma tabela; fechar volta ao formulário sem salvar.
 */
export function SaveAsNewTableDialog({
  from,
  to,
  squaresToCopy,
  onChoose,
}: {
  from: string;
  to: string;
  squaresToCopy: number;
  onChoose: (choice: SaveAsNewChoice) => void;
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onChoose(null);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onChoose]);

  return createPortal(
    <div
      className="sav-modal"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="save-new-title"
    >
      <div className="panel sav-modal-box save-new-box">
        <div className="panel-head">
          <div>
            <div className="panel-title" id="save-new-title">
              Deseja salvar como nova tabela?
            </div>
            <div className="panel-sub">
              A transportadora foi trocada de <b>{from}</b> para <b>{to}</b>.
            </div>
          </div>
          <button
            className="btn btn-sm"
            type="button"
            onClick={() => onChoose(null)}
            aria-label="Fechar sem salvar"
          >
            <X size={15} />
          </button>
        </div>
        <div className="panel-body">
          <p>
            <b>Sim</b>: cria uma tabela nova para {to} com os mesmos valores e configurações. A
            tabela de {from} continua como está.
            {squaresToCopy > 0 &&
              ` As praças usadas na tabela também são criadas para ${to} (${squaresToCopy}), com as mesmas localidades.`}
          </p>
          <p>
            <b>Não</b>: grava como nova versão desta tabela, que passa a ser de {to}. A versão de{" "}
            {from} fica só no histórico.
          </p>
        </div>
        <div className="sav-modal-foot">
          <button className="btn" type="button" onClick={() => onChoose("versao")}>
            Não
          </button>
          <button
            className="btn btn-primary"
            type="button"
            autoFocus
            onClick={() => onChoose("nova")}
          >
            Sim
          </button>
        </div>
      </div>
    </div>,
    document.querySelector(".app.dash") ?? document.body,
  );
}
