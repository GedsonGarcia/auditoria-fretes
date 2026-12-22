import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Button } from "@/components/ui/button";
import { savePpvRule } from "@/lib/ppv.functions";
import { ALL_UFS, currentPpvRules, fmtPct, UFS, type PpvRule } from "@/lib/ppv";
import { errorMessage } from "@/lib/audit-schemas";
import { useAuditData } from "./AuditData";
import { Help } from "./Help";
import { PPV_QUERY_KEY, usePpvRules } from "./usePpvRules";

const todayBr = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
const dateBr = (iso: string) => iso.split("-").reverse().join("/");
const ufLabel = (uf: string) => (uf === ALL_UFS ? "Todas as UFs" : uf);

/**
 * Cadastro do PPV (percentual máximo de frete sobre o preço de venda) por filial e UF de
 * destino. Cada alteração grava uma nova vigência; as anteriores ficam no histórico e
 * continuam valendo para os CT-es emitidos antes dela.
 */
export function PpvSettings() {
  const { data, canWrite } = useAuditData();
  const { rules, available, loading, error } = usePpvRules();
  const save = useServerFn(savePpvRule);
  const queryClient = useQueryClient();
  const today = todayBr();
  const empty = { branch: "", uf: ALL_UFS, pct: "", from: today, notes: "" };
  const [form, setForm] = useState(empty);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [history, setHistory] = useState(false);
  const [branchFilter, setBranchFilter] = useState("");

  const branchName = (id: string) => {
    const b = data.branches.find((x) => x.id === id);
    return b ? [b.code, b.name].filter(Boolean).join(" · ") : "Filial removida";
  };
  const sortRules = (list: PpvRule[]) =>
    [...list].sort(
      (a, b) =>
        branchName(a.branch_id).localeCompare(branchName(b.branch_id)) ||
        (a.dest_uf === ALL_UFS
          ? -1
          : b.dest_uf === ALL_UFS
            ? 1
            : a.dest_uf.localeCompare(b.dest_uf)) ||
        b.valid_from.localeCompare(a.valid_from),
    );
  const current = useMemo(
    () => sortRules(currentPpvRules(rules, today)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rules, today, data.branches],
  );
  const future = rules.filter((r) => r.valid_from > today);
  const listed = (history ? sortRules(rules) : [...current, ...sortRules(future)]).filter(
    (r) => !branchFilter || r.branch_id === branchFilter,
  );
  const pct = Number(form.pct.replace(",", "."));
  const existing = current.find((r) => r.branch_id === form.branch && r.dest_uf === form.uf);
  const problem = !form.branch
    ? "Escolha a filial."
    : !form.pct.trim() || !Number.isFinite(pct) || pct <= 0 || pct > 100
      ? "Informe o PPV entre 0,01% e 100%."
      : !form.from
        ? "Informe o início da vigência."
        : existing && existing.max_pct === pct && existing.valid_from === form.from
          ? "Este PPV já está cadastrado com esta vigência."
          : "";

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (problem || busy) return;
    setBusy(true);
    setNotice(null);
    try {
      await save({
        data: {
          branch_id: form.branch,
          dest_uf: form.uf,
          max_pct: pct,
          valid_from: form.from,
          notes: form.notes,
        },
      });
      await queryClient.invalidateQueries({ queryKey: [PPV_QUERY_KEY] });
      setNotice({
        ok: true,
        text: `PPV de ${fmtPct(pct)} cadastrado para ${branchName(form.branch)} → ${ufLabel(form.uf)} a partir de ${dateBr(form.from)}.`,
      });
      setForm(empty);
    } catch (e) {
      setNotice({ ok: false, text: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  }

  const locked = !available || !canWrite || busy;
  return (
    <div className="ppv-settings">
      <h3>
        PPV · percentual de frete sobre o preço de venda
        <Help text="Limite de frete aceito, em % do valor da mercadoria. Cada CT-e da fatura é comparado com o PPV da filial e da UF de destino vigente na emissão; a fatura é comparada pelo total." />
      </h3>
      <p className="small-note">
        Cadastre um PPV por filial e UF de destino. &quot;Todas as UFs&quot; vale para os destinos
        sem PPV próprio. Para alterar, cadastre o novo percentual com a data de início: o anterior
        continua valendo para os CT-es emitidos antes dela.
      </p>
      {!loading && !available && (
        <p className="square-notice info">
          O cadastro de PPV ainda não pode ser gravado: falta criar a tabela no banco (pedido à
          Lovable). Enquanto isso, a validação de PPV das faturas fica indisponível.
        </p>
      )}
      {error && (
        <p className="square-notice error" role="alert">
          {errorMessage(error)}
        </p>
      )}
      <form className="ppv-form" onSubmit={submit}>
        <div className="field">
          <div className="field-head">
            <label htmlFor="ppv-branch">Filial</label>
            <Help text="Filial Rede ANCORA tomadora do frete." />
          </div>
          <select
            id="ppv-branch"
            value={form.branch}
            disabled={locked}
            onChange={(e) => setForm((f) => ({ ...f, branch: e.target.value }))}
          >
            <option value="">Selecionar</option>
            {data.branches.map((b) => (
              <option key={b.id} value={b.id}>
                {[b.code, b.name].filter(Boolean).join(" · ")}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <div className="field-head">
            <label htmlFor="ppv-uf">UF de destino</label>
            <Help text="UF de destino do CT-e. Todas as UFs vale para os destinos sem PPV próprio." />
          </div>
          <select
            id="ppv-uf"
            value={form.uf}
            disabled={locked}
            onChange={(e) => setForm((f) => ({ ...f, uf: e.target.value }))}
          >
            <option value={ALL_UFS}>Todas as UFs</option>
            {UFS.map((uf) => (
              <option key={uf} value={uf}>
                {uf}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <div className="field-head">
            <label htmlFor="ppv-pct">PPV (%)</label>
            <Help text="Frete máximo em % do valor da mercadoria. Ex.: 3,5 para 3,5%." />
          </div>
          <input
            id="ppv-pct"
            inputMode="decimal"
            placeholder="ex.: 3,5"
            value={form.pct}
            disabled={locked}
            onChange={(e) => setForm((f) => ({ ...f, pct: e.target.value }))}
          />
          {existing && (
            <small className="cell-sub">
              Atual: {fmtPct(existing.max_pct)} desde {dateBr(existing.valid_from)}
            </small>
          )}
        </div>
        <div className="field">
          <div className="field-head">
            <label htmlFor="ppv-from">Início da vigência</label>
            <Help text="CT-es emitidos a partir desta data usam este PPV." />
          </div>
          <input
            id="ppv-from"
            type="date"
            value={form.from}
            disabled={locked}
            onChange={(e) => setForm((f) => ({ ...f, from: e.target.value }))}
          />
        </div>
        <div className="field ppv-notes">
          <div className="field-head">
            <label htmlFor="ppv-notes">Observação</label>
            <Help text="Motivo da alteração, para o histórico. Opcional." />
          </div>
          <input
            id="ppv-notes"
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
            {busy ? "Gravando…" : existing ? "Registrar nova vigência" : "Cadastrar PPV"}
          </Button>
          <span className={`small-note ${notice && !notice.ok ? "error-note" : ""}`} role="status">
            {!canWrite
              ? "Seu perfil só consulta os PPVs."
              : notice
                ? notice.text
                : available && form.branch
                  ? problem
                  : ""}
          </span>
        </div>
      </form>
      <div className="ppv-list-head">
        <select
          aria-label="Filtrar PPV por filial"
          value={branchFilter}
          onChange={(e) => setBranchFilter(e.target.value)}
        >
          <option value="">Todas as filiais</option>
          {data.branches.map((b) => (
            <option key={b.id} value={b.id}>
              {[b.code, b.name].filter(Boolean).join(" · ")}
            </option>
          ))}
        </select>
        <label className="ppv-history">
          <input type="checkbox" checked={history} onChange={(e) => setHistory(e.target.checked)} />
          Mostrar histórico de vigências
        </label>
      </div>
      <div className="settings-registers table-wrap">
        <table>
          <thead>
            <tr>
              <th>Filial</th>
              <th>UF de destino</th>
              <th>PPV</th>
              <th>Vigência</th>
              <th>Observação</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {listed.length ? (
              listed.map((r) => {
                const isCurrent = current.some((c) => c.id === r.id);
                const situation =
                  r.valid_from > today ? "Futura" : isCurrent ? "Vigente" : "Encerrada";
                return (
                  <tr key={r.id} className={situation === "Encerrada" ? "ppv-old" : undefined}>
                    <td>{branchName(r.branch_id)}</td>
                    <td>{ufLabel(r.dest_uf)}</td>
                    <td>
                      <b>{fmtPct(r.max_pct)}</b>
                    </td>
                    <td>
                      <span
                        className={`tag ${situation === "Vigente" ? "green" : situation === "Futura" ? "gray" : ""}`}
                      >
                        {situation}
                      </span>{" "}
                      desde {dateBr(r.valid_from)}
                    </td>
                    <td>{r.notes || "—"}</td>
                    <td>
                      {situation !== "Encerrada" && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={locked}
                          onClick={() =>
                            setForm({
                              branch: r.branch_id,
                              uf: r.dest_uf,
                              pct: String(r.max_pct).replace(".", ","),
                              from: today,
                              notes: "",
                            })
                          }
                        >
                          Alterar
                        </Button>
                      )}
                    </td>
                  </tr>
                );
              })
            ) : (
              <tr>
                <td colSpan={6} className="empty">
                  {loading ? "Carregando…" : "Nenhum PPV cadastrado."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
