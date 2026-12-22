import { useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { FEE_GROUPS } from "@/lib/saving";

/** Janela do reajuste não linear: marca as taxas que recebem o reajuste. */
export function FeePicker({
  initial,
  onCancel,
  onConfirm,
}: {
  initial: string[];
  onCancel: () => void;
  onConfirm: (fees: string[]) => void;
}) {
  const [picked, setPicked] = useState<string[]>(initial);
  const toggle = (key: string) =>
    setPicked((old) => (old.includes(key) ? old.filter((k) => k !== key) : [...old, key]));
  // Fora do painel (portal): o cartão com animação não pode ser a referência da janela fixa.
  return createPortal(
    <div className="sav-modal" role="dialog" aria-modal="true" aria-labelledby="sav-fee-title">
      <div className="panel sav-modal-box sav-fee-box">
        <div className="panel-head">
          <div>
            <div className="panel-title" id="sav-fee-title">
              Reajuste não linear
            </div>
            <div className="panel-sub">
              Marque as taxas que sofrerão o reajuste. As demais ficam com o valor atual da tabela.
            </div>
          </div>
          <button className="btn btn-sm" type="button" onClick={onCancel} aria-label="Fechar">
            <X size={15} />
          </button>
        </div>
        <div className="panel-body">
          <div className="sav-fee-actions">
            <button
              className="link"
              type="button"
              onClick={() => setPicked(FEE_GROUPS.map((g) => g.key))}
            >
              Marcar todas
            </button>
            <button className="link" type="button" onClick={() => setPicked([])}>
              Limpar
            </button>
          </div>
          <div className="sav-fee-list">
            {FEE_GROUPS.map((g) => (
              <label key={g.key} className={picked.includes(g.key) ? "on" : ""}>
                <input
                  type="checkbox"
                  checked={picked.includes(g.key)}
                  onChange={() => toggle(g.key)}
                />
                <span>{g.label}</span>
              </label>
            ))}
          </div>
          <p className="bid-note">
            Frete peso inclui as faixas de peso e o excedente. TDE, TDA e TRT incluem os valores das
            listas por cidade, CEP ou CNPJ. O fator de cubagem não é reajustado.
          </p>
        </div>
        <div className="sav-modal-foot">
          <button className="btn" type="button" onClick={onCancel}>
            Cancelar
          </button>
          <button
            className="btn btn-primary"
            type="button"
            disabled={!picked.length}
            onClick={() =>
              onConfirm(FEE_GROUPS.map((g) => g.key).filter((k) => picked.includes(k)))
            }
          >
            Aplicar {picked.length ? `(${picked.length})` : ""}
          </button>
        </div>
      </div>
    </div>,
    document.querySelector(".app.dash") ?? document.body,
  );
}
