import { describe, expect, it } from "vitest";
import { compileFormula, evaluateFormula, formulaError, FormulaError } from "./formula";
import {
  COMMERCIAL_FIELDS,
  DEFAULT_CONFIG,
  DEFAULT_RULES,
  ruleFormulaWarnings,
  simulate,
} from "./freight-rules";

const run = (f: string, vars = {}, fields: Record<string, number> = {}) =>
  evaluateFormula(f, vars, (n) => fields[n] ?? null);

describe("fórmulas no formato do Excel", () => {
  it("calcula a regra da planilha: excedente acima de 100 kg", () => {
    const f = "=SE(PESO>100;(PESO-100)*[FRETE PESO (GATILHO)];0)";
    const field = { "FRETE PESO (GATILHO)": 0.5 };
    expect(run(f, { PESO: 150 }, field)).toBe(25);
    expect(run(f, { PESO: 80 }, field)).toBe(0);
  });

  it("aceita vírgula decimal, precedência, potência, comparações e funções", () => {
    expect(run("1+2*3")).toBe(7);
    expect(run("(1+2)*3")).toBe(9);
    expect(run("2^3^2")).toBe(512);
    expect(run("-2^2")).toBe(4);
    expect(run("0,5*4")).toBe(2);
    expect(run("MÁXIMO(1;5;3)+MINIMO(4;2)")).toBe(7);
    expect(run("ARRED(2,345;2)")).toBe(2.35);
    expect(run("ARREDONDAR.PARA.CIMA(130/100)")).toBe(2);
    expect(run("ARREDONDAR.PARA.BAIXO(1,99)")).toBe(1);
    expect(run("SE(E(NF>=1000;OU(PESO<10;FALSO));1;2)", { NF: 1000, PESO: 5 })).toBe(1);
    expect(run("SE(NÃO(1<>1);ABS(-3))")).toBe(3);
    expect(run("se(nf>0;nf)", { NF: 7 })).toBe(7);
  });

  it("explica os erros de digitação", () => {
    const err = (f: string) => {
      try {
        compileFormula(f);
        return "";
      } catch (e) {
        expect(e).toBeInstanceOf(FormulaError);
        return (e as Error).message;
      }
    };
    expect(err("SE(PESO>100,1,0)")).toMatch(/Use ";"/);
    expect(err("SE(PESO>100,(PESO-100)*2;0)")).toMatch(/Use ";"/);
    expect(err("(1+2")).toMatch(/parêntese/);
    expect(err("PROCV(1;2)")).toMatch(/Função desconhecida/);
    expect(err("FRETE PESO")).toMatch(/Nome desconhecido/);
    expect(err("[FRETE")).toMatch(/colchete/);
    expect(err("SE(1)")).toMatch(/SE recebeu 1/);
    expect(err("")).toMatch(/Escreva/);
    expect(() => run("1/0")).toThrow(/Divisão por zero/);
  });

  it("confere campos da aba 1 e as variáveis permitidas na regra", () => {
    expect(formulaError("[GRIS (% sobre $ nf)]*NF", COMMERCIAL_FIELDS, ["NF"])).toBe("");
    expect(formulaError("[NAO EXISTE]", COMMERCIAL_FIELDS, ["NF"])).toMatch(/não existe/);
    expect(formulaError("FRETE_VALOR*2", COMMERCIAL_FIELDS, ["NF"])).toMatch(/não pode/);
  });

  it("entra no simulador como regra personalizada", () => {
    const values = {
      "FRETE PESO (GATILHO)": { value: "0,5", na: false },
      "FRETE VALOR (% SOBRE $ NF)": { value: "0.5", na: false },
      "GRIS (% SOBRE $ NF)": { value: "0.3", na: false },
    };
    const rules = DEFAULT_RULES.map((r) =>
      r.key === "frete_peso"
        ? {
            ...r,
            mode: "personalizado" as const,
            type: "formula" as const,
            expression: "=SE(PESO>100;(PESO-100)*[FRETE PESO (GATILHO)];0)",
          }
        : r.key === "gris"
          ? {
              ...r,
              type: "formula" as const,
              expression: "MÁXIMO(NF*[GRIS (% SOBRE $ NF)]/100; FRETE_BASE*0,1)",
              minimum: "",
            }
          : r,
    );
    const input = { nf: 10000, pesoReal: 150, m3: 0, condicionais: false, aliquotaIcms: 0 };
    const r = simulate(input, values, [], rules, DEFAULT_CONFIG);
    expect(r.fretePeso).toBe(25);
    expect(r.freteValor).toBe(50);
    expect(r.lines.find((l) => l.key === "gris")?.value).toBe(30);
    const light = simulate({ ...input, pesoReal: 80 }, values, [], rules, DEFAULT_CONFIG);
    expect(light.fretePeso).toBe(0);
    expect(light.freteValor).toBe(50);
  });
});

describe("avisos da fórmula", () => {
  const rule = (expression: string, key = "frete_peso") => ({
    ...DEFAULT_RULES.find((r) => r.key === key)!,
    type: "formula" as const,
    expression,
  });

  it("avisa quando o Frete Valor entra no Frete Peso e quando o % é somado como R$", () => {
    // Caso real: 66 kg × 0,39 = 25,74, mas a fórmula somava o 1,8 do % → 27,54.
    const values = {
      "FRETE PESO (GATILHO)": { value: "0,39", na: false },
      "FRETE VALOR (% SOBRE $ NF)": { value: "1,8", na: false },
    };
    const wrong = rule(
      "=SE(PESO>100;(PESO-100)*[FRETE PESO (GATILHO)]+[FRETE VALOR (% SOBRE $ NF)];0)",
    );
    const w = ruleFormulaWarnings(wrong);
    expect(w[0]).toMatch(/cobra duas vezes/);
    expect(w[1]).toMatch(/traz o percentual/);
    const input = { nf: 9783.49, pesoReal: 166, m3: 0, condicionais: false, aliquotaIcms: 0 };
    const rules = (r: ReturnType<typeof rule>) =>
      DEFAULT_RULES.map((d) => (d.key === "frete_peso" ? r : d));
    expect(simulate(input, values, [], rules(wrong), DEFAULT_CONFIG).fretePeso).toBe(27.54);
    const right = rule("=SE(PESO>100;(PESO-100)*[FRETE PESO (GATILHO)];0)");
    expect(ruleFormulaWarnings(right)).toEqual([]);
    expect(simulate(input, values, [], rules(right), DEFAULT_CONFIG).fretePeso).toBe(25.74);
    expect(ruleFormulaWarnings(rule("NF*[GRIS (% SOBRE $ NF)]/100", "gris"))).toEqual([]);
  });
});
