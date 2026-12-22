import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Button } from "@/components/ui/button";
import { saveAdjustmentLimit } from "@/lib/cte-adjustment.functions";
import { limitText } from "@/lib/cte-adjustment";
import { errorMessage } from "@/lib/audit-schemas";
import { useAuditData } from "./AuditData";
import { Help } from "./Help";
import { ADJUSTMENTS_QUERY_KEY, useCteAdjustments } from "./useCteAdjustments";

const todayBr = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
const dateBr = (iso: string) => iso.split("-").reverse().join("/");
const parse = (v: string) => (v.trim() ? Number(v.replace(/\./g, "").replace(",", ".")) : null);

/**
 * Limite para o ajuste manual da auditoria: diferença máxima (em R$ e/ou em % do valor
 * calculado) que pode ser ajustada quando a tabela calcula mais do que o frete cobrado.
 * Cada alteração grava uma nova vigência; as anteriores ficam no histórico.
 */
export function AdjustmentLimitSettings() {
  const { canWrite } = useAuditData();
  const { limits, limit, limitsAvailable, loading } = useCteAdjustments();
  const save = useServerFn(saveAdjustmentLimit);
  const queryClient = useQueryClient();
  const today = todayBr();
  const empty = { brl: "", pct: "", from: today, notes: "" };
  const [form, setForm] = useState(empty);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const brl = parse(form.brl);
  const pct = parse(form.pct);
  const problem =
    brl === null && pct === null
      ? "Informe o limite em R$, em % ou os dois."
      : brl !== null && (!Number.isFinite(brl) || brl < 0)
        ? "Valor em R$ inválido."
        : pct !== null && (!Number.isFinite(pct) || pct < 0 || pct > 100)
          ? "Informe o % entre 0 e 100."
          : !form.from
            ? "Informe o início da vigência."
            : "";

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (problem || busy) return;
    setBusy(true);
    setNotice(null);
    try {
      await save({
        data: { max_brl: brl, max_pct: pct, valid_from: form.from, notes: form.notes },
      });
      await queryClient.invalidateQueries({ queryKey: [ADJUSTMENTS_QUERY_KEY] });
      setNotice({ ok: true, text: `Limite cadastrado a partir de ${dateBr(form.from)}.` });
      setForm(empty);
    } catch (e) {
      setNotice({ ok: false, text: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  }

  const locked = !limitsAvailable || !canWrite || busy;
  const history = [...limits].sort(
    (a, b) =>
      b.valid_from.localeCompare(a.valid_from) ||
      (b.created_at ?? "").localeCompare(a.created_at ?? ""),
  );
  return (
    <div className="ppv-settings adj-settings">
      <h3>
        Ajuste manual da auditoria · limite
        <Help text="Diferença máxima que pode ser ajustada à mão no detalhe do CT-e (Auditoria de Faturas › Ver CT-es) quando a tabela calcula mais do que o frete cobrado. Com R$ e %, valem os dois." />
      </h3>
      <p className="small-note">
        {limit ? (
          <>
            Vigente: <b>{limitText(limit)}</b> desde {dateBr(limit.valid_from)}.
          </>
        ) : (
          "Nenhum limite vigente: o ajuste manual fica bloqueado até o cadastro."
        )}
      </p>
      {!loading && !limitsAvailable && (
        <p className="square-notice info">
          O limite ainda não pode ser gravado: falta criar a tabela no banco (pedido à Lovable).
        </p>
      )}
      <form className="ppv-form" onSubmit={submit}>
        <div className="field">
          <div className="field-head">
            <label htmlFor="adj-brl">Diferença máxima (R$)</label>
            <Help text="Por CT-e. Deixe em branco para não limitar em R$." />
          </div>
          <input
            id="adj-brl"
            inputMode="decimal"
            placeholder="ex.: 5,00"
            value={form.brl}
            disabled={locked}
            onChange={(e) => setForm((f) => ({ ...f, brl: e.target.value }))}
          />
        </div>
        <div className="field">
          <div className="field-head">
            <label htmlFor="adj-pct">Diferença máxima (%)</label>
            <Help text="Em % do valor calculado pela tabela. Deixe em branco para não limitar em %." />
          </div>
          <input
            id="adj-pct"
            inputMode="decimal"
            placeholder="ex.: 1"
            value={form.pct}
            disabled={locked}
            onChange={(e) => setForm((f) => ({ ...f, pct: e.target.value }))}
          />
        </div>
        <div className="field">
          <div className="field-head">
            <label htmlFor="adj-from">Início da vigência</label>
            <Help text="Ajustes feitos a partir desta data usam este limite." />
          </div>
          <input
            id="adj-from"
            type="date"
            value={form.from}
            disabled={locked}
            onChange={(e) => setForm((f) => ({ ...f, from: e.target.value }))}
          />
        </div>
        <div className="field ppv-notes">
          <div className="field-head">
            <label htmlFor="adj-notes">Observação</label>
            <Help text="Motivo da alteração, para o histórico. Opcional." />
          </div>
          <input
            id="adj-notes"
            maxLength={500}
            placeholder="opcional"
            value={form.notes}
            disabled={locked}
            onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
          />
        </div>
        <div className="ppv-actions">
          <Button
            type="submit"
            variant="approved"
            size="approved"
            className="btn btn-primary"
            disabled={locked || Boolean(problem)}
          >
            {busy ? "Gravando…" : limit ? "Registrar nova vigência" : "Cadastrar limite"}
          </Button>
          <span className={`small-note ${notice && !notice.ok ? "error-note" : ""}`} role="status">
            {!canWrite ? "Seu perfil só consulta o limite." : notice ? notice.text : ""}
          </span>
        </div>
      </form>
      {history.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Limite</th>
                <th>Início da vigência</th>
                <th>Observação</th>
              </tr>
            </thead>
            <tbody>
              {history.map((l) => (
                <tr key={l.id}>
                  <td>{limitText(l)}</td>
                  <td>
                    {dateBr(l.valid_from)}
                    {l.id === limit?.id && <span className="tag green">Vigente</span>}
                  </td>
                  <td>{l.notes || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
