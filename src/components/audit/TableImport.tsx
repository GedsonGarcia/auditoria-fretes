import { useRef, useState } from "react";
import { FileUp, X } from "lucide-react";
import type { WeightBand } from "@/lib/freight-rules";
import {
  gridToCells,
  matchSquare,
  parseFreightTable,
  type ImportedValue,
  type SquareLike,
  type TableImport as Parsed,
  type TableSource,
} from "@/lib/table-import";

export type ImportedSlot = {
  values: Record<string, ImportedValue>;
  bands: WeightBand[];
};
/** O que a leitura preenche: valores gerais ("") e por praça (id da praça). */
export type ImportPlan = { defaults: ImportedSlot; regions: Record<string, ImportedSlot> };

const DEFAULT = "__geral";
const IGNORE = "";

async function readSources(file: File): Promise<TableSource[]> {
  if (/\.pdf$/i.test(file.name)) {
    const { readPdfTable } = await import("@/lib/pdf-text");
    return readPdfTable(file);
  }
  const { readXlsxSheets, readSpreadsheetRows } = await import("@/lib/xlsx");
  if (/\.xlsx$/i.test(file.name)) {
    const sheets = await readXlsxSheets(await file.arrayBuffer(), { percent: true, all: true });
    return sheets.map((s) => ({ name: `Aba ${s.name}`, rows: gridToCells(s.rows) }));
  }
  return [{ name: file.name, rows: gridToCells(await readSpreadsheetRows(file)) }];
}

const shown = (field: string, v: string) =>
  `${Number(v).toLocaleString("pt-BR", { maximumFractionDigits: 6 })}${field.includes("%") || field === "TRT" ? "%" : ""}`;

/** Importa a tabela da transportadora (Excel, CSV ou PDF) e preenche o formulário. */
export function TableImport({
  squares,
  disabled,
  onApply,
}: {
  squares: SquareLike[];
  disabled?: boolean;
  onApply: (plan: ImportPlan) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<{ file: string; parsed: Parsed } | null>(null);
  const [mapping, setMapping] = useState<string[]>([]);

  const choose = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError("");
    try {
      const parsed = parseFreightTable(await readSources(file));
      setResult({ file: file.name, parsed });
      setMapping(
        parsed.regions.map((r) => {
          const hit = matchSquare(r, squares);
          return hit ? hit.id : parsed.regions.length === 1 ? DEFAULT : IGNORE;
        }),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível ler o arquivo.");
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };

  const apply = () => {
    if (!result) return;
    const { parsed } = result;
    const plan: ImportPlan = {
      defaults: { values: { ...parsed.defaults }, bands: [...parsed.bands] },
      regions: {},
    };
    parsed.regions.forEach((r, i) => {
      const target = mapping[i] ?? IGNORE;
      if (target === IGNORE) return;
      const slot =
        target === DEFAULT ? plan.defaults : (plan.regions[target] ??= { values: {}, bands: [] });
      Object.assign(slot.values, r.values);
      if (r.bands.length) slot.bands = r.bands;
    });
    onApply(plan);
    setResult(null);
  };

  const parsed = result?.parsed;
  const defaults = parsed ? Object.entries(parsed.defaults) : [];
  const mapped = mapping.filter((m) => m !== IGNORE).length;

  return (
    <div className="timp">
      <div className="timp-bar">
        <div>
          <b>Importar tabela da transportadora</b>
          <span>
            Excel (.xlsx), CSV ou PDF com texto. O portal reconhece as taxas pelos nomes usados no
            mercado e preenche os campos; o que não reconhecer fica para preencher à mão.
          </span>
        </div>
        <input
          ref={input}
          type="file"
          accept=".xlsx,.csv,.pdf"
          hidden
          onChange={(e) => void choose(e.target.files?.[0])}
        />
        <button
          type="button"
          className="timp-btn"
          disabled={disabled || busy}
          onClick={() => input.current?.click()}
        >
          <FileUp aria-hidden="true" />
          {busy ? "Lendo…" : "Importar arquivo"}
        </button>
      </div>
      {error && <p className="timp-error">{error}</p>}
      {parsed && result && (
        <div className="timp-review" role="region" aria-label="Conferência da importação">
          <div className="timp-head">
            <b>Leitura de {result.file}</b>
            <span>
              {defaults.length} valor(es) geral(is) · {parsed.bands.length} faixa(s) ·{" "}
              {parsed.regions.length} praça(s) · {parsed.unknown.length} linha(s) não reconhecida(s)
            </span>
            <button
              type="button"
              className="timp-close"
              aria-label="Fechar leitura"
              onClick={() => setResult(null)}
            >
              <X aria-hidden="true" />
            </button>
          </div>
          {parsed.warnings.length > 0 && (
            <ul className="timp-warn">
              {parsed.warnings.slice(0, 12).map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          )}
          {(defaults.length > 0 || parsed.bands.length > 0) && (
            <section>
              <h4>Valores gerais (valem para todas as praças)</h4>
              <table className="timp-table">
                <thead>
                  <tr>
                    <th>Campo do cadastro</th>
                    <th>Valor</th>
                    <th>Onde estava</th>
                  </tr>
                </thead>
                <tbody>
                  {defaults.map(([field, v]) => (
                    <tr key={field}>
                      <td>{field}</td>
                      <td className="num">
                        {shown(field, v.value)}
                        {v.note && <small>{v.note}</small>}
                      </td>
                      <td className="src">{v.source}</td>
                    </tr>
                  ))}
                  {parsed.bands.length > 0 && (
                    <tr>
                      <td>Faixas de peso</td>
                      <td className="num" colSpan={2}>
                        {parsed.bands
                          .map(
                            (b) =>
                              `até ${b.weight} kg: R$ ${Number(b.value).toLocaleString("pt-BR")}`,
                          )
                          .join(" · ")}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </section>
          )}
          {parsed.regions.length > 0 && (
            <section>
              <h4>Praças encontradas</h4>
              {!squares.length && (
                <p className="timp-note">
                  Esta transportadora não tem praças cadastradas. Cadastre as praças (aba Praças) e
                  importe de novo, ou use os valores como gerais.
                </p>
              )}
              <table className="timp-table">
                <thead>
                  <tr>
                    <th>Na tabela</th>
                    <th>Valores lidos</th>
                    <th>Usar como</th>
                  </tr>
                </thead>
                <tbody>
                  {parsed.regions.map((r, i) => (
                    <tr key={`${r.label}-${i}`}>
                      <td>
                        {r.label}
                        <small>{r.source}</small>
                      </td>
                      <td className="src">
                        {[
                          ...Object.entries(r.values).map(([f, v]) => `${f}: ${shown(f, v.value)}`),
                          ...(r.bands.length ? [`${r.bands.length} faixa(s) de peso`] : []),
                        ].join(" · ")}
                      </td>
                      <td>
                        <select
                          aria-label={`Praça para ${r.label}`}
                          value={mapping[i] ?? IGNORE}
                          onChange={(e) =>
                            setMapping((old) => old.map((m, j) => (j === i ? e.target.value : m)))
                          }
                        >
                          <option value={IGNORE}>Ignorar</option>
                          <option value={DEFAULT}>Valores gerais (todas as praças)</option>
                          {squares.map((sq) => (
                            <option key={sq.id} value={sq.id}>
                              {sq.name} · {sq.state}
                            </option>
                          ))}
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
          {parsed.unknown.length > 0 && (
            <details className="timp-unknown">
              <summary>Linhas com valores que não correspondem a campos do cadastro</summary>
              <ul>
                {parsed.unknown.map((u) => (
                  <li key={`${u.source}-${u.text}`}>
                    {u.text} <small>{u.source}</small>
                  </li>
                ))}
              </ul>
            </details>
          )}
          <div className="timp-actions">
            <span>
              Os campos preenchidos ficam marcados como “Importado”. Confira antes de salvar; nada é
              gravado nesta etapa.
            </span>
            <button type="button" className="timp-btn ghost" onClick={() => setResult(null)}>
              Cancelar
            </button>
            <button
              type="button"
              className="timp-btn primary"
              disabled={!defaults.length && !parsed.bands.length && !mapped}
              onClick={apply}
            >
              Preencher formulário
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
