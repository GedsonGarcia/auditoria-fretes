import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Undo2, Wrench } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  CORRECTION_LABELS,
  correctionProblems,
  currentFields,
  describeCorrection,
  type CorrectionFields,
  type FeeOverride,
} from "@/lib/cte-correction";
import { saveCteCorrection, type CorrectionInput } from "@/lib/cte-correction.functions";
import { errorMessage } from "@/lib/audit-schemas";
import { MIN_REASON } from "@/lib/cte-adjustment";
import type { CteRecord } from "./cte-detail-data";
import { useAuditData } from "./AuditData";
import { Help } from "./Help";
import { CORRECTIONS_QUERY_KEY, useCteCorrections } from "./useCteCorrections";

type NumKey = "real_weight_kg" | "cubic_meters" | "cubed_weight_kg" | "merchandise_value";
type TextKey = "recipient_cep" | "destination_city" | "destination_state";
type FeeKey = "tde" | "tda" | "trt";
const NUMS: NumKey[] = ["real_weight_kg", "cubic_meters", "cubed_weight_kg", "merchandise_value"];
const TEXTS: TextKey[] = ["recipient_cep", "destination_city", "destination_state"];
const FEES: FeeKey[] = ["tde", "tda", "trt"];

const TIPS: Partial<Record<keyof CorrectionFields, string>> = {
  real_weight_kg: "Peso real da carga. Substitui o peso do XML no cálculo.",
  cubic_meters:
    "Cubagem em m³. Com o fator de cubagem da tabela, vira o peso cubado (a tabela com peso taxado cobra o maior entre real e cubado).",
  cubed_weight_kg:
    "Peso cubado em kg, quando a transportadora informa o peso cubado e não o m³. Use um dos dois.",
  merchandise_value: "Valor da mercadoria (NF), base do Frete Valor, GRIS e Ad Valorem.",
  recipient_cep: "8 dígitos, sem traço. Usado na TDA e na TRT por CEP.",
  destination_city: "Cidade de destino, usada na praça, na TDA e na TRT.",
  destination_state: "UF de destino (2 letras).",
  tde: "Força a TDE: cobrar (pela lista da tabela ou pela regra) ou não cobrar.",
  tda: "Força a TDA: cobrar (pela lista da tabela ou pela regra) ou não cobrar.",
  trt: "Força a TRT: cobrar (pela lista da tabela ou pela regra) ou não cobrar.",
};

const parseNum = (v: string) => {
  const t = v.trim();
  if (!t) return null;
  const n = Number(t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t);
  return Number.isFinite(n) ? n : NaN;
};

/**
 * Correção dos dados de entrada da auditoria do CT-e (peso, cubagem, mercadoria, destino e
 * taxas condicionais). O cálculo continua pela tabela de frete; fica registrado quem corrigiu,
 * quando e por quê, e a correção pode ser desfeita.
 */
export function CteCorrectionPanel({
  record,
  onSaved,
}: {
  record: CteRecord;
  onSaved: () => void;
}) {
  const { canWrite } = useAuditData();
  const corr = useCteCorrections();
  const save = useServerFn(saveCteCorrection);
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const [form, setForm] = useState<Record<string, string>>({});
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const current = record.correction;
  // Valores do XML: os guardados na correção em vigor ou os atuais do registro.
  const xml: CorrectionFields = current ? current.original : currentFields(record);

  if (!record.source || corr.loading) return null;
  if (!corr.available)
    return (
      <p className="small-note adj-box">
        Correção de dados indisponível: falta criar a tabela de correções no banco (pedido à
        Lovable, item 12).
      </p>
    );

  async function persist(item: CorrectionInput) {
    setBusy(true);
    setError("");
    try {
      await save({ data: item });
      await queryClient.invalidateQueries({ queryKey: [CORRECTIONS_QUERY_KEY] });
      setOpen(false);
      setUndoing(false);
      setForm({});
      setReason("");
      onSaved();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  // Valor no formulário: o digitado ou, ao corrigir de novo, o da correção em vigor.
  const fieldValue = (k: keyof CorrectionFields) =>
    form[k] ??
    (current?.fields[k] !== undefined ? String(current.fields[k]).replace(".", ",") : "");
  // Campos alterados em relação ao XML.
  const fields: CorrectionFields = {};
  const bad: string[] = [];
  for (const k of NUMS) {
    const raw = fieldValue(k);
    if (raw.trim() === "") continue;
    const n = parseNum(raw);
    if (n === null) continue;
    if (Number.isNaN(n)) bad.push(`${CORRECTION_LABELS[k]} inválido.`);
    else if (n !== xml[k]) fields[k] = n;
  }
  for (const k of TEXTS) {
    const raw = fieldValue(k).trim();
    if (!raw) continue;
    const v = k === "recipient_cep" ? raw.replace(/\D/g, "") : raw.toUpperCase();
    if (v !== xml[k]) fields[k] = v;
  }
  for (const k of FEES) {
    const v = form[k] ?? current?.fields[k] ?? "";
    if (v === "aplica" || v === "nao_aplica") fields[k] = v as FeeOverride;
  }
  const problems = [...bad, ...correctionProblems(fields)];
  const ready = !problems.length && reason.trim().length >= MIN_REASON;

  if (current && !open)
    return (
      <div className="adj-box adj-done">
        <div className="adj-head">
          <b>
            <Wrench aria-hidden="true" /> Dados da auditoria corrigidos
          </b>
          <span className="small-note">
            {current.created_by_email ? `por ${current.created_by_email}` : ""}
            {current.created_at
              ? ` em ${new Date(current.created_at).toLocaleString("pt-BR")}`
              : ""}
          </span>
        </div>
        <ul>
          {describeCorrection(current).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        <p className="small-note">Motivo: {current.reason}</p>
        {undoing ? (
          <div className="adj-form">
            <label htmlFor="corr-undo">
              Motivo para desfazer
              <Help text="Fica no histórico do CT-e. A auditoria volta a usar os dados do XML." />
            </label>
            <textarea
              id="corr-undo"
              rows={2}
              maxLength={1000}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
            <div className="adj-actions">
              <Button
                type="button"
                variant="approved"
                size="approved"
                className="btn-primary"
                disabled={busy || reason.trim().length < MIN_REASON}
                onClick={() =>
                  void persist({
                    cte_key: record.key,
                    action: "desfazer",
                    fields: {},
                    original: current.original as Record<string, string | number>,
                    reason,
                  })
                }
              >
                {busy ? "Gravando…" : "Confirmar desfazer"}
              </Button>
              <Button type="button" variant="outline" onClick={() => setUndoing(false)}>
                Cancelar
              </Button>
              {error && <span className="small-note error-note">{error}</span>}
            </div>
          </div>
        ) : (
          canWrite && (
            <span className="adj-actions">
              <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>
                <Wrench aria-hidden="true" /> Corrigir de novo
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={() => setUndoing(true)}>
                <Undo2 aria-hidden="true" /> Desfazer correção
              </Button>
            </span>
          )
        )}
      </div>
    );

  if (!open)
    return (
      <div className="adj-box">
        <div className="adj-head">
          <span>
            Algum dado do CT-e veio errado ou faltando (peso, cubagem, valor da mercadoria,
            destino)?
            <Help text="Corrija o dado de entrada e a auditoria recalcula pela tabela de frete. O XML não muda; fica registrado quem corrigiu, quando e por quê, e dá para desfazer." />
          </span>
          <Button
            type="button"
            variant="outline"
            disabled={!canWrite}
            title={canWrite ? undefined : "Seu perfil só consulta."}
            onClick={() => setOpen(true)}
          >
            <Wrench aria-hidden="true" /> Corrigir dados da auditoria
          </Button>
        </div>
      </div>
    );

  const shown = (k: keyof CorrectionFields) => {
    const v = xml[k];
    return v === undefined ? "não informado" : String(v).replace(".", ",");
  };
  return (
    <div className="adj-box adj-form corr-form">
      <p className="small-note">
        Preencha só o que precisa corrigir. Em branco, vale o dado do XML (mostrado em cinza).
      </p>
      <div className="corr-grid">
        {[...NUMS, ...TEXTS].map((k) => (
          <label key={k}>
            <span>
              {CORRECTION_LABELS[k]} <Help text={TIPS[k] ?? ""} />
            </span>
            <input
              aria-label={CORRECTION_LABELS[k]}
              inputMode={NUMS.includes(k as NumKey) ? "decimal" : undefined}
              maxLength={k === "destination_state" ? 2 : k === "recipient_cep" ? 9 : 120}
              placeholder={`XML: ${shown(k)}`}
              value={fieldValue(k)}
              onChange={(e) => setForm({ ...form, [k]: e.target.value })}
            />
          </label>
        ))}
        {FEES.map((k) => (
          <label key={k}>
            <span>
              {CORRECTION_LABELS[k]} <Help text={TIPS[k] ?? ""} />
            </span>
            <select
              aria-label={`${CORRECTION_LABELS[k]} na correção`}
              value={form[k] ?? current?.fields[k] ?? ""}
              onChange={(e) => setForm({ ...form, [k]: e.target.value })}
            >
              <option value="">Como a tabela indica</option>
              <option value="aplica">Cobrar</option>
              <option value="nao_aplica">Não cobrar</option>
            </select>
          </label>
        ))}
      </div>
      <label htmlFor="corr-reason">
        Justificativa
        <Help text="Obrigatória. Ex.: XML sem cubagem; m³ conforme romaneio nº 123." />
      </label>
      <textarea
        id="corr-reason"
        rows={2}
        maxLength={1000}
        placeholder={`mínimo ${MIN_REASON} caracteres`}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
      />
      <div className="adj-actions">
        <Button
          type="button"
          variant="approved"
          size="approved"
          className="btn-primary"
          disabled={busy || !ready}
          onClick={() =>
            void persist({
              cte_key: record.key,
              action: "corrigir",
              fields,
              original: xml as Record<string, string | number>,
              reason,
            })
          }
        >
          {busy ? "Gravando…" : "Salvar correção e recalcular"}
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            setOpen(false);
            setForm({});
            setReason("");
            setError("");
          }}
        >
          Cancelar
        </Button>
        <span className={`small-note ${error ? "error-note" : ""}`} role="status">
          {error || (Object.keys(fields).length || bad.length ? problems.join(" ") : "")}
        </span>
      </div>
    </div>
  );
}
