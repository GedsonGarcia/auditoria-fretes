import { Fragment, useMemo, useRef, useState } from "react";
import { Calculator, ListChecks, RotateCcw, SlidersHorizontal, Workflow } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Help } from "./Help";
import { FORMULA_VARIABLES } from "@/lib/formula";
import { formulaAllowed } from "@/lib/freight-rules";
import {
  COMMERCIAL_FIELDS,
  CUBAGE_FIELD,
  MIN_FREIGHT_FIELD,
  appliesLabels,
  baseLabels,
  calcTypeLabels,
  defaultRule,
  describeRule,
  describeMinWeight,
  describeSkipWhen,
  isCustomized,
  isNotApplicable,
  missingFields,
  readValue,
  ruleFormulaError,
  ruleFormulaWarnings,
  simulate,
  type Applies,
  type CalcType,
  type CommercialValues,
  type FeeRule,
  type FreightConfig,
  type PercentBase,
  type SkipWhen,
  type WeightBand,
} from "@/lib/freight-rules";

/** Explicação curta de cada campo da personalização (ícone "?"). */
const TIP = {
  type: 'Como a taxa é calculada: faixa de peso, R$ por kg, R$ por kg excedente (só o peso acima do "Cobrar só acima de"), R$ por fração de 100 kg, percentual ou valor fixo por CT-e.',
  base: "Sobre qual valor incide o percentual: valor da NF, Frete Peso, frete base (peso + valor) ou frete com as taxas.",
  rate: "Campo da Tabela Comercial (aba 1) de onde vem o número da taxa (o R$, o R$/kg ou o %).",
  alt: "Opcional: um segundo jeito de calcular a mesma taxa. A auditoria calcula os dois e cobra o maior (ex.: TDE em R$ fixo ou % do frete, vale o maior).",
  altBase: "Sobre qual valor incide o percentual do segundo cálculo.",
  altRate: "Campo da aba 1 com o número do segundo cálculo.",
  minimum: "Campo da aba 1 com o valor mínimo da taxa: se o cálculo der menos, cobra o mínimo.",
  maximum: "Teto da taxa em R$, digitado aqui. Em branco, sem limite.",
  minWeight:
    'Só cobra quando o peso considerado (real ou taxado) passa deste valor. Ex.: 100 = não cobra em CT-e de até 100 kg. Com o tipo "R$ por kg excedente", cobra só os kg acima deste valor (150 kg → 50 kg). Em branco, cobra em qualquer peso.',
  applies:
    "Sempre: entra em todo CT-e. Condicional: só quando o destino exige (TDE, TDA, TRT…), conforme as listas da tabela ou a marcação na simulação.",
  skip: "Retira a taxa numa situação: quando o frete mínimo foi aplicado ou quando outra taxa já foi cobrada no mesmo CT-e.",
  formula:
    'Escreva a regra como no Excel em português, com ou sem "=": SE, E, OU, MÁXIMO, MÍNIMO, ARRED… separados por ";". Use PESO, NF, M3 e os campos da aba 1 entre colchetes, ex.: =SE(PESO>100;(PESO-100)*[FRETE PESO (GATILHO)];0). O mínimo, o máximo e o "cobrar só acima de" continuam valendo sobre o resultado.',
  note: "Texto livre para registrar exceções, CEPs ou cidades. Não entra no cálculo.",
};

/** Modelos das funções ao inserir pela lista: o cursor fica logo após o "(". */
const FUNCTION_TEMPLATES: { fn: string; text: string; hint: string }[] = [
  { fn: "SE", text: "SE(;;)", hint: "SE(condição; valor se sim; valor se não)" },
  { fn: "MÁXIMO", text: "MÁXIMO(;)", hint: "MÁXIMO(a; b; …): o maior valor" },
  { fn: "MÍNIMO", text: "MÍNIMO(;)", hint: "MÍNIMO(a; b; …): o menor valor" },
  { fn: "E", text: "E(;)", hint: "E(cond1; cond2): todas verdadeiras" },
  { fn: "OU", text: "OU(;)", hint: "OU(cond1; cond2): pelo menos uma verdadeira" },
  { fn: "NÃO", text: "NÃO()", hint: "NÃO(condição): inverte" },
  { fn: "ARRED", text: "ARRED(;2)", hint: "ARRED(valor; casas): arredonda" },
  {
    fn: "ARREDONDAR.PARA.CIMA",
    text: "ARREDONDAR.PARA.CIMA(;0)",
    hint: "ARREDONDAR.PARA.CIMA(valor; casas): ex.: frações de 100 kg",
  },
  {
    fn: "ARREDONDAR.PARA.BAIXO",
    text: "ARREDONDAR.PARA.BAIXO(;0)",
    hint: "ARREDONDAR.PARA.BAIXO(valor; casas)",
  },
  { fn: "ABS", text: "ABS()", hint: "ABS(valor): valor sem sinal" },
];
const OPERATORS = ["+", "-", "*", "/", ">", "<", ">=", "<=", "=", "(", ")", ";"];

/**
 * Campo da fórmula com listas para inserir, na posição do cursor, os campos da aba 1, os dados
 * do CT-e e as funções — sem precisar lembrar os nomes.
 */
function FormulaEditor({
  rule,
  values,
  disabled,
  onChange,
}: {
  rule: FeeRule;
  values: CommercialValues;
  disabled: boolean;
  onChange: (expression: string) => void;
}) {
  const box = useRef<HTMLTextAreaElement>(null);
  const text = rule.expression ?? "";
  const insert = (piece: string, caretOffset = piece.length) => {
    const el = box.current;
    const start = el ? el.selectionStart : text.length;
    const end = el ? el.selectionEnd : text.length;
    // Fórmula vazia começa com "=", como no Excel.
    const before = text.slice(0, start) || (text ? "" : "=");
    const next = before + piece + text.slice(end);
    onChange(next);
    const caret = before.length + caretOffset;
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(caret, caret);
    });
  };
  const fieldText = (f: string) => {
    const v = readValue(values, f);
    return v === null ? `${f} (vazio)` : `${f} = ${v.toLocaleString("pt-BR")}`;
  };
  return (
    <>
      <div className="formula-insert">
        <select
          aria-label={`Inserir campo da aba 1 na fórmula ${rule.label}`}
          value=""
          disabled={disabled}
          onChange={(e) => e.target.value && insert(`[${e.target.value}]`)}
        >
          <option value="">+ Campo da aba 1…</option>
          {COMMERCIAL_FIELDS.map((f) => (
            <option key={f} value={f}>
              {fieldText(f)}
            </option>
          ))}
        </select>
        <select
          aria-label={`Inserir dado do CT-e na fórmula ${rule.label}`}
          value=""
          disabled={disabled}
          onChange={(e) => e.target.value && insert(e.target.value)}
        >
          <option value="">+ Dado do CT-e / frete…</option>
          {formulaAllowed(rule.key).map((v) => (
            <option key={v} value={v}>
              {v} — {FORMULA_VARIABLES[v]}
            </option>
          ))}
        </select>
        <select
          aria-label={`Inserir função na fórmula ${rule.label}`}
          value=""
          disabled={disabled}
          onChange={(e) => {
            const t = FUNCTION_TEMPLATES.find((x) => x.fn === e.target.value);
            if (t) insert(t.text, t.text.indexOf("(") + 1);
          }}
        >
          <option value="">+ Função…</option>
          {FUNCTION_TEMPLATES.map((t) => (
            <option key={t.fn} value={t.fn}>
              {t.hint}
            </option>
          ))}
        </select>
        <span className="formula-ops" role="group" aria-label="Operadores">
          {OPERATORS.map((op) => (
            <button
              key={op}
              type="button"
              disabled={disabled}
              onClick={() => insert(op)}
              title={op === ";" ? "Separa os argumentos das funções" : undefined}
            >
              {op}
            </button>
          ))}
        </span>
      </div>
      <textarea
        ref={box}
        aria-label={`Fórmula ${rule.label}`}
        rows={2}
        maxLength={1000}
        spellCheck={false}
        placeholder="Monte a fórmula pelas listas acima ou digite, ex.: =SE(PESO>100;(PESO-100)*[FRETE PESO (GATILHO)];0)"
        value={text}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      />
    </>
  );
}

const money = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/** Teste da fórmula: simula um CT-e de exemplo e mostra quanto esta regra daria. */
function FormulaTester({
  rule,
  rules,
  values,
  bands,
  config,
}: {
  rule: FeeRule;
  rules: FeeRule[];
  values: CommercialValues;
  bands: WeightBand[];
  config: FreightConfig;
}) {
  const [t, setT] = useState({ peso: "150", nf: "10000", m3: "0" });
  const error = ruleFormulaError(rule);
  const value = useMemo(() => {
    if (error) return null;
    const r = simulate(
      { nf: num(t.nf), pesoReal: num(t.peso), m3: num(t.m3), condicionais: true, aliquotaIcms: 0 },
      values,
      bands,
      rules,
      config,
    );
    if (rule.key === "frete_peso" || rule.key === "frete_valor")
      return {
        value: rule.key === "frete_peso" ? r.fretePeso : r.freteValor,
        skipped: "",
        extra: `Frete Peso ${money(r.fretePeso)} + Frete Valor ${money(r.freteValor)} = frete base ${money(r.freteBase)}${r.minimoAplicado ? " (frete mínimo)" : ""}`,
      };
    const line = r.lines.find((l) => l.key === rule.key);
    const skipped = r.skipped.find((l) => l.key === rule.key);
    return { value: line?.value ?? 0, skipped: skipped?.reason ?? "", extra: "" };
  }, [error, t, values, bands, rules, config, rule.key]);
  return (
    <div className="formula-test">
      <b>Testar:</b>
      <label>
        Peso (kg)
        <input
          type="number"
          min="0"
          value={t.peso}
          aria-label="Peso de teste (kg)"
          onChange={(e) => setT({ ...t, peso: e.target.value })}
        />
      </label>
      <label>
        Valor da NF (R$)
        <input
          type="number"
          min="0"
          value={t.nf}
          aria-label="Valor da NF de teste"
          onChange={(e) => setT({ ...t, nf: e.target.value })}
        />
      </label>
      <label>
        m³
        <input
          type="number"
          min="0"
          step="0.01"
          value={t.m3}
          aria-label="Cubagem de teste (m³)"
          onChange={(e) => setT({ ...t, m3: e.target.value })}
        />
      </label>
      <span className="formula-test-result">
        {value === null
          ? "—"
          : `${rule.label}: ${value.value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}`}
        {value?.skipped ? ` (${value.skipped})` : ""}
      </span>
      {value?.extra && <span className="formula-test-extra">{value.extra}</span>}
    </div>
  );
}

type Props = {
  values: CommercialValues;
  bands: WeightBand[];
  rules: FeeRule[];
  onRulesChange: (rules: FeeRule[]) => void;
  config: FreightConfig;
  onConfigChange: (config: FreightConfig) => void;
  canWrite: boolean;
};

const brl = (n: number) =>
  n.toLocaleString("pt-BR", { style: "currency", currency: "BRL", minimumFractionDigits: 2 });
const num = (s: string) => {
  const n = Number(s.replace(",", "."));
  return Number.isFinite(n) && n > 0 ? n : 0;
};

function Head({ icon: Icon, title, sub }: { icon: typeof Calculator; title: string; sub: string }) {
  return (
    <div className="panel-head">
      <div className="panel-head-main">
        <span className="panel-icon" aria-hidden="true">
          <Icon />
        </span>
        <div>
          <div className="panel-title">{title}</div>
          <div className="panel-sub">{sub}</div>
        </div>
      </div>
    </div>
  );
}

function TypeSelect({
  value,
  onChange,
  allowNone,
  disabled,
  label,
  noFormula,
}: {
  value: CalcType | "";
  onChange: (v: CalcType | "") => void;
  allowNone?: boolean;
  noFormula?: boolean;
  disabled?: boolean;
  label: string;
}) {
  return (
    <select
      aria-label={label}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value as CalcType | "")}
    >
      {allowNone && <option value="">Não comparar</option>}
      {(Object.keys(calcTypeLabels) as CalcType[])
        .filter((t) => !noFormula || t !== "formula")
        .map((t) => (
          <option key={t} value={t}>
            {calcTypeLabels[t]}
          </option>
        ))}
    </select>
  );
}

function FieldSelect({
  value,
  onChange,
  noneLabel,
  disabled,
  label,
}: {
  value: string;
  onChange: (v: string) => void;
  noneLabel?: string;
  disabled?: boolean;
  label: string;
}) {
  return (
    <select
      aria-label={label}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
    >
      {noneLabel && <option value="">{noneLabel}</option>}
      {COMMERCIAL_FIELDS.map((f) => (
        <option key={f} value={f}>
          {f}
        </option>
      ))}
    </select>
  );
}

function BaseSelect({
  value,
  onChange,
  disabled,
  label,
}: {
  value: PercentBase;
  onChange: (v: PercentBase) => void;
  disabled?: boolean;
  label: string;
}) {
  return (
    <select
      aria-label={label}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value as PercentBase)}
    >
      {(Object.keys(baseLabels) as PercentBase[]).map((b) => (
        <option key={b} value={b}>
          Sobre o {baseLabels[b]}
        </option>
      ))}
    </select>
  );
}

export function CalcRulesEditor({
  values,
  bands,
  rules,
  onRulesChange,
  config,
  onConfigChange,
  canWrite,
}: Props) {
  const [open, setOpen] = useState<string | null>(null);
  const [sim, setSim] = useState({ nf: "", peso: "", m3: "", icms: "12", condicionais: false });
  const fator = readValue(values, CUBAGE_FIELD);
  const minimo = readValue(values, MIN_FREIGHT_FIELD);
  const result = useMemo(
    () =>
      simulate(
        {
          nf: num(sim.nf),
          pesoReal: num(sim.peso),
          m3: num(sim.m3),
          condicionais: sim.condicionais,
          aliquotaIcms: num(sim.icms),
        },
        values,
        bands,
        rules,
        config,
      ),
    [sim, values, bands, rules, config],
  );
  const hasSim = num(sim.nf) > 0 || num(sim.peso) > 0 || num(sim.m3) > 0;
  const setConfig = <K extends keyof FreightConfig>(key: K, value: FreightConfig[K]) =>
    onConfigChange({ ...config, [key]: value });
  const update = (key: string, patch: Partial<FeeRule>) =>
    onRulesChange(
      rules.map((r) => {
        if (r.key !== key) return r;
        const next = { ...r, ...patch };
        return { ...next, mode: isCustomized(next) ? "personalizado" : "padrao" };
      }),
    );
  const reset = (key: string) => {
    const d = defaultRule(key);
    if (d) onRulesChange(rules.map((r) => (r.key === key ? { ...d } : r)));
  };
  const customCount = rules.filter((r) => r.mode === "personalizado").length;

  return (
    <div className="calc-editor">
      {!canWrite && (
        <div className="access-note">
          Somente os perfis Administrador e Transportes podem alterar as regras. A simulação está
          liberada.
        </div>
      )}

      <div className="panel">
        <Head
          icon={Workflow}
          title="Como o frete é calculado"
          sub="A sequência é sempre a mesma. Ajuste cada etapa conforme o acordo com a transportadora."
        />
        <div className="panel-body calc-steps">
          <div className="calc-step">
            <span className="calc-step-n">1</span>
            <b>Peso considerado</b>
            <select
              aria-label="Peso considerado"
              value={config.peso}
              disabled={!canWrite}
              onChange={(e) => setConfig("peso", e.target.value as FreightConfig["peso"])}
            >
              <option value="taxado">Peso taxado (maior entre real e cubado)</option>
              <option value="real">Somente o peso real</option>
            </select>
            <small>
              Peso cubado = m³ × fator de cubagem
              {fator !== null ? ` (${fator} kg/m³)` : " (preencha o fator na aba 1)"}.
            </small>
          </div>
          <div className="calc-step">
            <span className="calc-step-n">2</span>
            <b>Frete base</b>
            <select
              aria-label="Composição do frete base"
              value={config.composicao}
              disabled={!canWrite}
              onChange={(e) =>
                setConfig("composicao", e.target.value as FreightConfig["composicao"])
              }
            >
              <option value="soma">Frete Peso + Frete Valor</option>
              <option value="maior">Maior entre Frete Peso e Frete Valor</option>
              <option value="so_peso">Somente Frete Peso</option>
              <option value="so_valor">Somente Frete Valor</option>
            </select>
            <small>O padrão de mercado é somar os dois.</small>
          </div>
          <div className="calc-step">
            <span className="calc-step-n">3</span>
            <b>Frete mínimo</b>
            <select
              aria-label="Frete mínimo aplicado sobre"
              value={config.minimoSobre}
              disabled={!canWrite}
              onChange={(e) =>
                setConfig("minimoSobre", e.target.value as FreightConfig["minimoSobre"])
              }
            >
              <option value="frete_base">Piso do frete base</option>
              <option value="total">Piso do total com taxas</option>
            </select>
            <small>
              {minimo !== null
                ? `Se ficar abaixo de ${brl(minimo)}, cobra-se ${brl(minimo)}.`
                : "Sem frete mínimo informado na aba 1."}
            </small>
          </div>
          <div className="calc-step">
            <span className="calc-step-n">4</span>
            <b>Taxas</b>
            <span className="calc-step-value">
              {rules.length - 2} taxas · {customCount} personalizada(s)
            </span>
            <small>Somadas ao frete base, conforme as regras abaixo.</small>
          </div>
          <div className="calc-step">
            <span className="calc-step-n">5</span>
            <b>ICMS</b>
            <select
              aria-label="ICMS"
              value={config.icms}
              disabled={!canWrite}
              onChange={(e) => setConfig("icms", e.target.value as FreightConfig["icms"])}
            >
              <option value="incluso">Já incluso nos valores da tabela</option>
              <option value="por_dentro">Somar ICMS por dentro (alíquota do CT-e)</option>
            </select>
            <small>
              {config.icms === "incluso"
                ? "O total da tabela já é o valor do CT-e."
                : "Total = subtotal ÷ (1 − alíquota)."}
            </small>
          </div>
        </div>
      </div>

      <div className="panel">
        <Head
          icon={ListChecks}
          title="Regras por taxa"
          sub="Cada taxa já vem com a regra padrão de mercado. Use Personalizar só para casos específicos da transportadora."
        />
        <div className="panel-body">
          <div className="table-wrap">
            <table className="calc-table">
              <thead>
                <tr>
                  <th>Taxa</th>
                  <th>Como é calculada</th>
                  <th>Quando aplica</th>
                  <th>Situação</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rules.map((r) => {
                  const na = isNotApplicable(r, values);
                  const missing = na ? [] : missingFields(r, values);
                  const expanded = open === r.key;
                  return (
                    <Fragment key={r.key}>
                      <tr className={na ? "calc-row-na" : ""}>
                        <td>
                          <b>{r.label}</b>
                        </td>
                        <td>
                          {describeRule(r, values)}
                          {r.note && <small className="calc-note">{r.note}</small>}
                        </td>
                        <td>
                          {appliesLabels[r.applies]}
                          {r.skipWhen && (
                            <small className="calc-note">
                              {describeSkipWhen(r.skipWhen, rules).replace(/^n/, "N")}
                            </small>
                          )}
                          {describeMinWeight(r) && (
                            <small className="calc-note">
                              {describeMinWeight(r).replace(/^s/, "S")}
                            </small>
                          )}
                        </td>
                        <td>
                          {ruleFormulaError(r) ? (
                            <span className="calc-chip red" title={ruleFormulaError(r)}>
                              Fórmula com erro
                            </span>
                          ) : na ? (
                            <span className="calc-chip gray">Não aplicável</span>
                          ) : missing.length ? (
                            <span className="calc-chip red" title={missing.join(", ")}>
                              Falta valor na aba 1
                            </span>
                          ) : r.mode === "personalizado" ? (
                            <span className="calc-chip blue">Personalizada</span>
                          ) : (
                            <span className="calc-chip green">Padrão</span>
                          )}
                        </td>
                        <td className="calc-actions">
                          <Button
                            variant="outline"
                            size="sm"
                            type="button"
                            onClick={() => setOpen(expanded ? null : r.key)}
                          >
                            <SlidersHorizontal />
                            {expanded ? "Fechar" : "Personalizar"}
                          </Button>
                        </td>
                      </tr>
                      {expanded && (
                        <tr className="calc-edit-row">
                          <td colSpan={5}>
                            <div className="calc-edit">
                              <div className="field">
                                <label>
                                  Tipo de cálculo <Help text={TIP.type} />
                                </label>
                                <TypeSelect
                                  label={`Tipo de cálculo ${r.label}`}
                                  value={r.type}
                                  disabled={!canWrite}
                                  onChange={(v) => update(r.key, { type: v as CalcType })}
                                />
                              </div>
                              {r.type === "formula" && (
                                <div className="field calc-formula">
                                  <label>
                                    Fórmula <Help text={TIP.formula} />
                                  </label>
                                  <FormulaEditor
                                    rule={r}
                                    values={values}
                                    disabled={!canWrite}
                                    onChange={(expression) => update(r.key, { expression })}
                                  />
                                  {ruleFormulaError(r) ? (
                                    <small className="formula-error" role="alert">
                                      {ruleFormulaError(r)}
                                    </small>
                                  ) : (
                                    <small className="formula-ok">Fórmula válida.</small>
                                  )}
                                  {ruleFormulaWarnings(r).map((w) => (
                                    <small key={w} className="formula-warn">
                                      ⚠ {w}
                                    </small>
                                  ))}
                                  <small className="calc-note">
                                    Escolha nas listas o campo da aba 1, o dado do CT-e ou a função;
                                    eles entram onde está o cursor. Separe os argumentos das funções
                                    com &quot;;&quot;.
                                  </small>
                                  <FormulaTester
                                    rule={r}
                                    rules={rules}
                                    values={values}
                                    bands={bands}
                                    config={config}
                                  />
                                </div>
                              )}
                              {r.type === "percentual" && (
                                <div className="field">
                                  <label>
                                    Base do percentual <Help text={TIP.base} />
                                  </label>
                                  <BaseSelect
                                    label={`Base ${r.label}`}
                                    value={r.base}
                                    disabled={!canWrite}
                                    onChange={(v) => update(r.key, { base: v })}
                                  />
                                </div>
                              )}
                              {r.type !== "formula" && (
                                <>
                                  <div className="field">
                                    <label>
                                      Valor vem do campo (aba 1) <Help text={TIP.rate} />
                                    </label>
                                    <FieldSelect
                                      label={`Campo ${r.label}`}
                                      value={r.rate}
                                      disabled={!canWrite}
                                      onChange={(v) => update(r.key, { rate: v })}
                                    />
                                  </div>
                                  <div className="field">
                                    <label>
                                      Comparar com <Help text={TIP.alt} />
                                    </label>
                                    <TypeSelect
                                      label={`Comparar ${r.label}`}
                                      value={r.altType}
                                      allowNone
                                      noFormula
                                      disabled={!canWrite}
                                      onChange={(v) => update(r.key, { altType: v })}
                                    />
                                  </div>
                                  {r.altType && (
                                    <>
                                      {r.altType === "percentual" && (
                                        <div className="field">
                                          <label>
                                            Base da comparação <Help text={TIP.altBase} />
                                          </label>
                                          <BaseSelect
                                            label={`Base comparação ${r.label}`}
                                            value={r.altBase}
                                            disabled={!canWrite}
                                            onChange={(v) => update(r.key, { altBase: v })}
                                          />
                                        </div>
                                      )}
                                      <div className="field">
                                        <label>
                                          Campo da comparação <Help text={TIP.altRate} />
                                        </label>
                                        <FieldSelect
                                          label={`Campo comparação ${r.label}`}
                                          value={r.altRate}
                                          noneLabel="Selecione"
                                          disabled={!canWrite}
                                          onChange={(v) => update(r.key, { altRate: v })}
                                        />
                                      </div>
                                    </>
                                  )}
                                </>
                              )}
                              <div className="field">
                                <label>
                                  Valor mínimo <Help text={TIP.minimum} />
                                </label>
                                <FieldSelect
                                  label={`Mínimo ${r.label}`}
                                  value={r.minimum}
                                  noneLabel="Sem mínimo"
                                  disabled={!canWrite}
                                  onChange={(v) => update(r.key, { minimum: v })}
                                />
                              </div>
                              <div className="field">
                                <label>
                                  Valor máximo (R$) <Help text={TIP.maximum} />
                                </label>
                                <input
                                  aria-label={`Máximo ${r.label}`}
                                  type="number"
                                  min="0"
                                  step="0.01"
                                  placeholder="Sem limite"
                                  value={r.maximum}
                                  disabled={!canWrite}
                                  onChange={(e) => update(r.key, { maximum: e.target.value })}
                                />
                              </div>
                              <div className="field">
                                <label>
                                  Cobrar só acima de (kg) <Help text={TIP.minWeight} />
                                </label>
                                <input
                                  aria-label={`Cobrar ${r.label} só acima de (kg)`}
                                  type="number"
                                  min="0"
                                  step="0.01"
                                  placeholder="Qualquer peso"
                                  value={r.minWeight ?? ""}
                                  disabled={!canWrite}
                                  onChange={(e) => update(r.key, { minWeight: e.target.value })}
                                />
                              </div>
                              {/* Frete Peso e Frete Valor compõem o frete: entram sempre. */}
                              {r.key !== "frete_peso" && r.key !== "frete_valor" && (
                                <>
                                  <div className="field">
                                    <label>
                                      Quando aplica <Help text={TIP.applies} />
                                    </label>
                                    <select
                                      aria-label={`Quando aplica ${r.label}`}
                                      value={r.applies}
                                      disabled={!canWrite}
                                      onChange={(e) =>
                                        update(r.key, { applies: e.target.value as Applies })
                                      }
                                    >
                                      {(Object.keys(appliesLabels) as Applies[]).map((a) => (
                                        <option key={a} value={a}>
                                          {appliesLabels[a]}
                                        </option>
                                      ))}
                                    </select>
                                  </div>
                                  <div className="field">
                                    <label>
                                      Não cobrar quando <Help text={TIP.skip} />
                                    </label>
                                    <select
                                      aria-label={`Não cobrar ${r.label} quando`}
                                      value={r.skipWhen ?? ""}
                                      disabled={!canWrite}
                                      onChange={(e) =>
                                        update(r.key, { skipWhen: e.target.value as SkipWhen })
                                      }
                                    >
                                      <option value="">Sempre cobrar</option>
                                      <option value="minimo">O frete mínimo for aplicado</option>
                                      {rules
                                        .filter(
                                          (o) =>
                                            o.key !== r.key &&
                                            o.key !== "frete_peso" &&
                                            o.key !== "frete_valor",
                                        )
                                        .map((o) => (
                                          <option key={o.key} value={`fee:${o.key}`}>
                                            {o.label} for cobrada
                                          </option>
                                        ))}
                                    </select>
                                  </div>
                                </>
                              )}
                              <div className="field calc-edit-note">
                                <label>
                                  Observação (exceções, CEPs, cidades) <Help text={TIP.note} />
                                </label>
                                <input
                                  aria-label={`Observação ${r.label}`}
                                  maxLength={500}
                                  value={r.note}
                                  disabled={!canWrite}
                                  onChange={(e) =>
                                    onRulesChange(
                                      rules.map((x) =>
                                        x.key === r.key ? { ...x, note: e.target.value } : x,
                                      ),
                                    )
                                  }
                                />
                              </div>
                              <div className="calc-edit-actions">
                                <span className="calc-preview">
                                  <b>Resultado:</b> {describeRule(r, values)}
                                  {r.skipWhen ? `; ${describeSkipWhen(r.skipWhen, rules)}` : ""}
                                </span>
                                <Button
                                  variant="outline"
                                  size="sm"
                                  type="button"
                                  disabled={!canWrite || r.mode === "padrao"}
                                  onClick={() => reset(r.key)}
                                >
                                  <RotateCcw />
                                  Voltar ao padrão
                                </Button>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="panel">
        <Head
          icon={Calculator}
          title="Simular um CT-e"
          sub="Confira o resultado das regras com um embarque de exemplo antes de salvar."
        />
        <div className="panel-body">
          <div className="calc-sim-inputs">
            <div className="field">
              <label htmlFor="sim-nf">Valor da NF (R$)</label>
              <input
                id="sim-nf"
                type="number"
                min="0"
                step="0.01"
                value={sim.nf}
                onChange={(e) => setSim({ ...sim, nf: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="sim-peso">Peso real (kg)</label>
              <input
                id="sim-peso"
                type="number"
                min="0"
                step="0.01"
                value={sim.peso}
                onChange={(e) => setSim({ ...sim, peso: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="sim-m3">Volume (m³)</label>
              <input
                id="sim-m3"
                type="number"
                min="0"
                step="0.001"
                value={sim.m3}
                onChange={(e) => setSim({ ...sim, m3: e.target.value })}
              />
            </div>
            {config.icms === "por_dentro" && (
              <div className="field">
                <label htmlFor="sim-icms">Alíquota de ICMS (%)</label>
                <input
                  id="sim-icms"
                  type="number"
                  min="0"
                  max="99"
                  step="0.01"
                  value={sim.icms}
                  onChange={(e) => setSim({ ...sim, icms: e.target.value })}
                />
              </div>
            )}
            <label className="calc-sim-check">
              <input
                type="checkbox"
                checked={sim.condicionais}
                onChange={(e) => setSim({ ...sim, condicionais: e.target.checked })}
              />
              Destino com taxas condicionais (TDE, TDA, TRT, EMEX, TRF)
            </label>
          </div>
          {hasSim ? (
            <table className="calc-sim-table">
              <tbody>
                <tr>
                  <td>
                    Peso considerado
                    <small>
                      Real {num(sim.peso)} kg · cubado {result.pesoCubado} kg
                    </small>
                  </td>
                  <td>{result.pesoConsiderado.toLocaleString("pt-BR")} kg</td>
                </tr>
                <tr>
                  <td>Frete Peso</td>
                  <td>{brl(result.fretePeso)}</td>
                </tr>
                <tr>
                  <td>Frete Valor</td>
                  <td>{brl(result.freteValor)}</td>
                </tr>
                <tr className="calc-sim-strong">
                  <td>
                    Frete base
                    {result.minimoAplicado && <small>Frete mínimo aplicado</small>}
                  </td>
                  <td>{brl(result.freteBase)}</td>
                </tr>
                {result.lines.map((l) => (
                  <tr key={l.key}>
                    <td>
                      {l.label}
                      <small>{l.detail}</small>
                    </td>
                    <td>{brl(l.value)}</td>
                  </tr>
                ))}
                {result.skipped.map((l) => (
                  <tr key={`skip-${l.key}`} className="calc-row-na">
                    <td>
                      {l.label}
                      <small>Não cobrada: {l.reason.replace(/^não cobrada /, "")}</small>
                    </td>
                    <td>{brl(0)}</td>
                  </tr>
                ))}
                {config.icms === "por_dentro" && (
                  <>
                    <tr>
                      <td>Subtotal sem ICMS</td>
                      <td>{brl(result.subtotal)}</td>
                    </tr>
                    <tr>
                      <td>ICMS por dentro ({num(sim.icms)}%)</td>
                      <td>{brl(result.icms)}</td>
                    </tr>
                  </>
                )}
                <tr className="calc-sim-total">
                  <td>Frete calculado</td>
                  <td>{brl(result.total)}</td>
                </tr>
              </tbody>
            </table>
          ) : (
            <p className="empty">
              Informe o valor da NF, o peso e o volume para ver o cálculo passo a passo.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
