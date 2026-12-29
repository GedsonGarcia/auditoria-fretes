import { useMemo, useRef, useState } from "react";
import { FileUp, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuditData } from "./AuditData";
import { InvoiceImportSummary } from "./InvoiceCtes";
import { errorMessage } from "@/lib/audit-schemas";
import type { InvoiceImportResult } from "@/lib/invoice-import";
import { cteNumbersFromRows, cteNumbersFromText } from "@/lib/invoice-sheet";
import { readSpreadsheetRows } from "@/lib/xlsx";
import { Help } from "./Help";
import { InvoiceFolderImport } from "./InvoiceFolderImport";

const MAX_CTES = 5000;

function parseMoney(value: string): number | null {
  const v = value.trim().replace(/^R\$\s*/, "");
  if (!v) return null;
  const n = Number(v.includes(",") ? v.replace(/\./g, "").replace(",", ".") : v);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : NaN;
}

/**
 * Importação de fatura: o usuário escolhe a transportadora, digita o número da fatura e
 * informa só os números dos CT-es (colados ou lidos de um arquivo). O sistema busca cada
 * CT-e nos XMLs importados e monta a fatura com filial, chave e valor do próprio CT-e.
 */
export function InvoiceImport({ history }: { history: React.ReactNode }) {
  const { data, canWrite, importInvoice } = useAuditData();
  const [carrierId, setCarrierId] = useState("");
  const [number, setNumber] = useState("");
  const [ctesText, setCtesText] = useState("");
  const [issuedOn, setIssuedOn] = useState("");
  const [dueOn, setDueOn] = useState("");
  const [total, setTotal] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [result, setResult] = useState<InvoiceImportResult | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const carriers = useMemo(
    () =>
      data.carriers
        .filter((c) => c.active)
        .sort((a, b) =>
          (a.display_name || a.legal_name).localeCompare(b.display_name || b.legal_name),
        ),
    [data.carriers],
  );
  const carrier = carriers.find((c) => c.id === carrierId);
  const ctes = useMemo(() => cteNumbersFromText(ctesText), [ctesText]);
  const declared = parseMoney(total);
  const trimmedNumber = number.trim();
  const duplicate =
    carrier && trimmedNumber
      ? data.invoices.some((i) => i.carrier_id === carrier.id && i.number === trimmedNumber)
      : false;

  // O que ainda falta preencher, em lista (os outros problemas aparecem em uma frase).
  const missing = [
    !carrier && "Escolha a transportadora",
    !trimmedNumber && "Informe o número da fatura",
    !ctes.length && "Informe ao menos um CT-e",
  ].filter((m): m is string => Boolean(m));
  const problem = !carrier
    ? "Selecione a transportadora."
    : !trimmedNumber
      ? "Digite o número da fatura."
      : duplicate
        ? `A fatura ${trimmedNumber} já foi importada para esta transportadora.`
        : !ctes.length
          ? "Informe os números dos CT-es da fatura."
          : ctes.length > MAX_CTES
            ? `Uma fatura pode ter até ${MAX_CTES.toLocaleString("pt-BR")} CT-es.`
            : issuedOn && dueOn && dueOn < issuedOn
              ? "O vencimento não pode ser antes da emissão."
              : Number.isNaN(declared)
                ? "Valor total inválido."
                : "";

  const loadFile = async (file: File) => {
    try {
      if (file.size > 5_000_000) throw new Error("O arquivo excede o limite de 5 MB.");
      const rows = /\.(txt)$/i.test(file.name)
        ? (await file.text()).split(/\r?\n/).map((l) => [l])
        : await readSpreadsheetRows(file);
      const found = cteNumbersFromRows(rows);
      if (!found.length) throw new Error("Não encontrei números de CT-e no arquivo.");
      const merged = [...new Set([...ctes, ...found])];
      setCtesText(merged.join("\n"));
      setNotice({
        ok: true,
        text: `${found.length} número(s) de CT-e lido(s) de ${file.name}. Confira a lista antes de importar.`,
      });
    } catch (error) {
      setNotice({ ok: false, text: errorMessage(error) });
    }
  };

  const submit = async () => {
    if (problem || !carrier) return;
    setBusy(true);
    setNotice(null);
    try {
      const imported = await importInvoice(
        {
          cnpj: carrier.cnpj,
          number: trimmedNumber,
          issued_on: issuedOn || null,
          due_on: dueOn || null,
          declared_total: declared,
          ctes,
        },
        `Fatura ${trimmedNumber} (digitada)`,
      );
      setResult(imported);
      const pending = imported.missing.reduce((n, m) => n + m.numbers.length, 0);
      setNotice({
        ok: true,
        text:
          `Fatura ${trimmedNumber} importada com ${imported.ctes} CT-e(s) localizados nos XMLs.` +
          (pending ? ` ${pending} CT-e(s) ainda não importado(s) ficaram em destaque.` : ""),
      });
      setNumber("");
      setCtesText("");
      setIssuedOn("");
      setDueOn("");
      setTotal("");
    } catch (error) {
      setNotice({ ok: false, text: errorMessage(error) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">ENTRADA DE DOCUMENTOS</div>
          <h1>Importar Faturas</h1>
          <p className="subtitle">
            Escolha a transportadora, digite o número da fatura e informe os números dos CT-es. O
            sistema busca os CT-es nos XMLs importados e monta a fatura.
          </p>
        </div>
      </div>
      <InvoiceFolderImport />
      <div className="two-col">
        <div className="panel">
          <div className="panel-head">
            <div>
              <div className="panel-title">Dados da fatura</div>
              <div className="panel-sub">Filial, chave e valor de cada CT-e vêm do próprio XML</div>
            </div>
            <span className="tag">Importação</span>
          </div>
          <form
            className="panel-body invoice-entry"
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            <div className="invoice-entry-row">
              <div className="field">
                <div className="field-head step-field">
                  <label htmlFor="inv-entry-carrier">Transportadora</label>
                  <Help text="Quem emitiu a fatura. Os CT-es são procurados em todos os CNPJs com a mesma raiz." />
                </div>
                <select
                  id="inv-entry-carrier"
                  value={carrierId}
                  disabled={!canWrite || busy}
                  onChange={(e) => setCarrierId(e.target.value)}
                >
                  <option value="">Selecione…</option>
                  {carriers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.display_name || c.legal_name}
                    </option>
                  ))}
                </select>
                {carrier && <small className="cell-sub">CNPJ {carrier.cnpj}</small>}
              </div>
              <div className="field">
                <div className="field-head step-field">
                  <label htmlFor="inv-entry-number">Número da fatura</label>
                  <Help text="Como está impresso na fatura. Não pode repetir para a mesma transportadora." />
                </div>
                <input
                  id="inv-entry-number"
                  maxLength={100}
                  value={number}
                  disabled={!canWrite || busy}
                  onChange={(e) => setNumber(e.target.value)}
                />
              </div>
            </div>
            <div className="field">
              <div className="field-head step-field">
                <label htmlFor="inv-entry-ctes">
                  Números dos CT-es{" "}
                  {ctes.length > 0 && (
                    <span className="tag">{ctes.length.toLocaleString("pt-BR")} CT-e(s)</span>
                  )}
                </label>
                <Help text="Cole a coluna do Excel: um número por linha ou separados por vírgula. Use a chave de 44 dígitos quando houver números iguais em filiais diferentes." />
              </div>
              <textarea
                id="inv-entry-ctes"
                rows={8}
                placeholder={
                  "Cole aqui, um por linha ou separados por vírgula.\nEx.: 1001\n1002\n1003"
                }
                value={ctesText}
                disabled={!canWrite || busy}
                onChange={(e) => setCtesText(e.target.value)}
              />
              <small className="small-note">
                Aceita a coluna copiada do Excel e a chave de 44 dígitos. Números repetidos contam
                uma vez.
              </small>
            </div>
            <div className="invoice-entry-file">
              <input
                ref={fileInput}
                type="file"
                hidden
                accept=".xlsx,.csv,.txt"
                onChange={(e) => {
                  const chosen = e.target.files?.[0];
                  e.target.value = "";
                  if (chosen) void loadFile(chosen);
                }}
              />
              <Button
                type="button"
                variant="approved"
                size="approved"
                className="btn btn-sm"
                disabled={!canWrite || busy}
                onClick={() => fileInput.current?.click()}
              >
                <FileUp aria-hidden="true" />
                Carregar CT-es de arquivo
              </Button>
              <span className="small-note">Excel (.xlsx), CSV ou texto com os números</span>
            </div>
            <details className="invoice-entry-optional">
              <summary>Datas e valor total (opcional)</summary>
              <div className="invoice-entry-row">
                <div className="field">
                  <div className="field-head">
                    <label htmlFor="inv-entry-issued">Emissão</label>
                    <Help text="Data impressa na fatura. Em branco, a fatura fica com a data da importação." />
                  </div>
                  <input
                    id="inv-entry-issued"
                    type="date"
                    value={issuedOn}
                    disabled={!canWrite || busy}
                    onChange={(e) => setIssuedOn(e.target.value)}
                  />
                </div>
                <div className="field">
                  <div className="field-head">
                    <label htmlFor="inv-entry-due">Vencimento</label>
                    <Help text="Data de pagamento combinada. Não pode ser antes da emissão." />
                  </div>
                  <input
                    id="inv-entry-due"
                    type="date"
                    value={dueOn}
                    disabled={!canWrite || busy}
                    onChange={(e) => setDueOn(e.target.value)}
                  />
                </div>
                <div className="field">
                  <div className="field-head">
                    <label htmlFor="inv-entry-total">Valor total (R$)</label>
                    <Help text="Se informado, é comparado com a soma dos CT-es localizados." />
                  </div>
                  <input
                    id="inv-entry-total"
                    inputMode="decimal"
                    placeholder="0,00"
                    value={total}
                    disabled={!canWrite || busy}
                    onChange={(e) => setTotal(e.target.value)}
                  />
                </div>
              </div>
              <small className="small-note">
                Sem emissão, a fatura fica com a data da importação. O valor total é comparado com a
                soma dos CT-es.
              </small>
            </details>
            <div className="invoice-entry-actions">
              <Button
                type="submit"
                variant="approved"
                size="approved"
                className="btn btn-primary"
                disabled={!canWrite || busy || Boolean(problem)}
              >
                <Upload aria-hidden="true" />
                {busy ? "Importando…" : "Importar fatura"}
              </Button>
              <span
                className={`small-note ${notice && !notice.ok ? "error-note" : ""}`}
                role="status"
              >
                {!canWrite ? (
                  "Seu perfil não possui permissão para importar faturas."
                ) : notice ? (
                  notice.text
                ) : missing.length && !duplicate ? (
                  <ul className="missing-list">
                    {missing.map((m) => (
                      <li key={m}>{m}</li>
                    ))}
                  </ul>
                ) : (
                  problem
                )}
              </span>
            </div>
            {result && <InvoiceImportSummary result={result} onClose={() => setResult(null)} />}
          </form>
        </div>
        <div className="panel">
          <div className="panel-head">
            <div>
              <div className="panel-title">Como funciona</div>
              <div className="panel-sub">Regras de conciliação</div>
            </div>
          </div>
          <div className="panel-body">
            <div className="insight">
              <b>CT-e ainda não importado</b>
              <p>
                A fatura é importada mesmo assim: o CT-e fica em destaque como &quot;CT-e não
                importado&quot; e é ligado à fatura automaticamente quando o XML chegar (aba
                Auditoria de CT-es).
              </p>
            </div>
            <div className="insight">
              <b>O que impede a importação</b>
              <p>
                Fatura já importada para a mesma transportadora, CT-e que já está em outra fatura ou
                CT-e sem filial Rede ANCORA cadastrada.
              </p>
            </div>
            <div className="insight">
              <b>CT-e de outra filial da transportadora</b>
              <p>
                O número é procurado em todos os CNPJs com a mesma raiz da transportadora. Se dois
                CT-es tiverem o mesmo número, informe a chave de 44 dígitos.
              </p>
            </div>
          </div>
        </div>
      </div>
      {history}
    </>
  );
}
