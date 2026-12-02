import { useState } from "react";
import { Check, Plus, Save, X } from "lucide-react";

type SquareOption = { id: string; label: string };

/**
 * Seletor de praça da tabela comercial: "Padrão" (localidades fora das praças) e uma aba
 * por praça. Os componentes comerciais e as faixas de peso mostrados abaixo são os da aba
 * ativa. Cada praça tem o seu botão "Salvar valores da praça", que guarda os valores na
 * tabela em edição; a tabela inteira é gravada em "Salvar tabela / nova versão".
 */
export function RegionBar({
  regions,
  active,
  squares,
  canWrite,
  unsaved,
  showDefault = false,
  onSelect,
  onAdd,
  onRemove,
  onSave,
}: {
  regions: string[];
  active: string;
  squares: SquareOption[];
  canWrite: boolean;
  /** Abas ("" = Padrão) com valores alterados e ainda não salvos. */
  unsaved: string[];
  /** Mostra a aba "Padrão" mesmo com praças (só quando há valores gerais na tabela). */
  showDefault?: boolean;
  onSelect: (squareId: string) => void;
  onAdd: (squareId: string) => void;
  onRemove: (squareId: string) => void;
  onSave: () => void;
}) {
  const [adding, setAdding] = useState("");
  const label = (id: string) => squares.find((s) => s.id === id)?.label ?? "Praça removida";
  const available = squares.filter((s) => !regions.includes(s.id));
  const pending = (id: string) => unsaved.includes(id);
  const activeName = active ? `praça ${label(active)}` : "padrão";
  const showSave = canWrite && (regions.length > 0 || active !== "");

  return (
    <div className="region-bar">
      <div className="region-tabs" role="tablist" aria-label="Praças da tabela">
        {(regions.length === 0 || showDefault || active === "") && (
          <button
            type="button"
            role="tab"
            aria-selected={active === ""}
            className={`region-tab ${active === "" ? "active" : ""}`}
            onClick={() => onSelect("")}
          >
            {regions.length ? "Valores gerais (não usados)" : "Padrão"}
            {regions.length > 0 && pending("") && <UnsavedDot />}
          </button>
        )}
        {regions.map((id) => (
          <span key={id} className={`region-tab ${active === id ? "active" : ""}`}>
            <button
              type="button"
              role="tab"
              aria-selected={active === id}
              onClick={() => onSelect(id)}
            >
              {label(id)}
              {pending(id) && <UnsavedDot />}
            </button>
            {canWrite && (
              <button
                type="button"
                className="region-remove"
                aria-label={`Remover praça ${label(id)}`}
                title="Remover praça"
                onClick={() => onRemove(id)}
              >
                <X />
              </button>
            )}
          </span>
        ))}
      </div>
      {canWrite && (
        <div className="region-add">
          <select
            aria-label="Praça com valores próprios"
            value={adding}
            onChange={(e) => setAdding(e.target.value)}
          >
            <option value="">
              {squares.length
                ? available.length
                  ? "Adicionar praça com valores próprios…"
                  : "Todas as praças já têm valores próprios"
                : "Selecione a transportadora e cadastre praças na aba 4"}
            </option>
            {available.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="region-add-btn"
            disabled={!adding}
            onClick={() => {
              onAdd(adding);
              setAdding("");
            }}
          >
            <Plus />
            Adicionar
          </button>
        </div>
      )}
      <p className="region-hint">
        {active
          ? `Valores da praça ${label(active)}: os componentes e as faixas de peso valem só para as localidades desta praça. A primeira praça recebe os valores que estavam na tela; as seguintes começam com uma cópia.`
          : regions.length
            ? "Tabela com valores por praça: CT-e de localidade fora das praças fica pendente na auditoria. Estes valores gerais não são usados no cálculo; apague-os para não confundir."
            : "Tabela única com valores diferentes por praça? Adicione cada praça e preencha os valores dela; tudo fica na mesma tabela da transportadora."}
      </p>
      {showSave && <RegionSaveRow name={activeName} pending={pending(active)} onSave={onSave} />}
    </div>
  );
}

function UnsavedDot() {
  return (
    <span className="region-unsaved" title="Valores não salvos" aria-label="valores não salvos">
      •
    </span>
  );
}

/** Botão "Salvar valores" da aba ativa, com a situação (salvos ou alterados). */
export function RegionSaveRow({
  name,
  pending,
  onSave,
}: {
  name: string;
  pending: boolean;
  onSave: () => void;
}) {
  return (
    <div className="region-save">
      <button type="button" className="region-add-btn" disabled={!pending} onClick={onSave}>
        <Save />
        Salvar valores {name.startsWith("praça") ? "da" : "do"} {name}
      </button>
      <span className={`region-save-state ${pending ? "pending" : "saved"}`}>
        {pending ? (
          "Valores alterados e ainda não salvos."
        ) : (
          <>
            <Check /> Valores salvos na tabela. Para gravar a tabela, use Salvar tabela / nova
            versão.
          </>
        )}
      </span>
    </div>
  );
}
