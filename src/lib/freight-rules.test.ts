import { describe, expect, it } from "vitest";
import {
  DEFAULT_CONFIG,
  DEFAULT_RULES,
  describeRule,
  isCustomized,
  ruleToRecord,
  isNotApplicable,
  missingFields,
  TAC_FIXED_FIELD,
  TAC_PERCENT_FIELD,
  simulate,
  type CommercialValues,
  type SkipWhen,
} from "./freight-rules";

const values: CommercialValues = {
  "FRETE PESO (GATILHO)": { value: "0.50", na: false },
  "FRETE VALOR (% SOBRE $ NF)": { value: "0.5", na: false },
  "FRETE MÍNIMO": { value: "60", na: false },
  "GRIS (% SOBRE $ NF)": { value: "0.3", na: false },
  "GRIS MÍNIMO": { value: "5", na: false },
  "AD VALOREM (% SOBRE $ NF)": { value: "0", na: true },
  PEDÁGIO: { value: "4.5", na: false },
  "DESPACHO (OU COLETA)": { value: "12", na: false },
  "FATOR DE CUBAGEM": { value: "300", na: false },
  TDE: { value: "80", na: false },
};
const bands = [
  { weight: "50", value: "40" },
  { weight: "100", value: "70" },
];

describe("simulate", () => {
  it("usa o peso cubado quando maior e cobra o excedente acima da última faixa", () => {
    // 0,5 m³ × 300 = 150 kg cubado > 120 kg real → 70 + 50 kg × 0,50 = 95
    const r = simulate(
      { nf: 10000, pesoReal: 120, m3: 0.5, condicionais: false, aliquotaIcms: 0 },
      values,
      bands,
      DEFAULT_RULES,
      DEFAULT_CONFIG,
    );
    expect(r.pesoConsiderado).toBe(150);
    expect(r.fretePeso).toBe(95);
    expect(r.freteValor).toBe(50);
    expect(r.freteBase).toBe(145);
    const get = (k: string) => r.lines.find((l) => l.key === k)?.value;
    expect(get("gris")).toBe(30);
    expect(get("pedagio")).toBe(9); // 150 kg = 2 frações
    expect(get("despacho")).toBe(12);
    expect(get("ad_valorem")).toBeUndefined(); // não aplicável
    expect(get("tde")).toBeUndefined(); // condicional desligada
    expect(r.total).toBe(196);
  });

  it("aplica o frete mínimo, o mínimo do GRIS e o ICMS por dentro", () => {
    const r = simulate(
      { nf: 1000, pesoReal: 20, m3: 0, condicionais: true, aliquotaIcms: 12 },
      values,
      bands,
      DEFAULT_RULES,
      { ...DEFAULT_CONFIG, icms: "por_dentro" },
    );
    expect(r.minimoAplicado).toBe(true);
    expect(r.freteBase).toBe(60);
    expect(r.lines.find((l) => l.key === "gris")?.value).toBe(5);
    expect(r.lines.find((l) => l.key === "tde")?.value).toBe(80);
    expect(r.subtotal).toBe(161.5);
    expect(r.icms).toBe(22.02);
  });
});

describe("campo em branco = não aplicável", () => {
  const rule = (key: string) => DEFAULT_RULES.find((r) => r.key === key)!;
  const blank: CommercialValues = {
    ...values,
    "AD VALOREM (% SOBRE $ NF)": { value: "", na: false },
    "FRETE PESO (GATILHO)": { value: "", na: false },
  };

  it("taxa sem valor não se aplica nem aparece como falta", () => {
    expect(isNotApplicable(rule("ad_valorem"), blank)).toBe(true);
    expect(missingFields(rule("ad_valorem"), blank)).toEqual([]);
    expect(isNotApplicable(rule("gris"), blank)).toBe(false);
  });

  it("frete peso por faixas vale pelas faixas mesmo sem o excedente", () => {
    const r = simulate(
      { nf: 10000, pesoReal: 80, m3: 0, condicionais: false, aliquotaIcms: 0 },
      blank,
      bands,
      DEFAULT_RULES,
      DEFAULT_CONFIG,
    );
    expect(r.fretePeso).toBe(70);
    expect(r.lines.find((l) => l.key === "ad_valorem")).toBeUndefined();
  });
});

describe("describeRule", () => {
  it("escreve a regra com os valores da tabela comercial", () => {
    const gris = DEFAULT_RULES.find((r) => r.key === "gris")!;
    expect(describeRule(gris, values).replace(/\u00a0/g, " ")).toBe(
      "Maior entre 0,3% × valor da NF e R$ 5,00",
    );
  });
});

describe("TAC — adicional de frete", () => {
  const input = { nf: 10000, pesoReal: 120, m3: 0.5, condicionais: false, aliquotaIcms: 0 };
  const tac = DEFAULT_RULES.find((r) => r.key === "tac")!;
  const run = (extra: CommercialValues) =>
    simulate(input, { ...values, ...extra }, bands, DEFAULT_RULES, DEFAULT_CONFIG);

  it("em %, cobra sobre o frete sem imposto (frete + taxas)", () => {
    // frete sem imposto 196 × 10% = 19,60 → 215,60
    const r = run({
      [TAC_PERCENT_FIELD]: { value: "10", na: false },
      [TAC_FIXED_FIELD]: { value: "", na: true },
    });
    expect(r.lines.find((l) => l.key === "tac")?.value).toBe(19.6);
    expect(r.total).toBe(215.6);
  });

  // Exemplos da área de transporte: frete sem imposto R$ 40,00 e ICMS por dentro de 12%.
  const flat = (tac: CommercialValues) =>
    simulate(
      { nf: 1000, pesoReal: 10, m3: 0, condicionais: false, aliquotaIcms: 12 },
      { "FRETE MÍNIMO": { value: "40", na: false }, ...tac },
      [],
      DEFAULT_RULES,
      { ...DEFAULT_CONFIG, icms: "por_dentro" },
    );

  it("TAC de 2% sobre R$ 40,00 = R$ 0,80; o ICMS incide sobre R$ 40,80", () => {
    const r = flat({
      [TAC_PERCENT_FIELD]: { value: "2", na: false },
      [TAC_FIXED_FIELD]: { value: "", na: true },
    });
    expect(r.lines.find((l) => l.key === "tac")?.value).toBe(0.8);
    expect(r.subtotal).toBe(40.8);
    expect(r.icms).toBe(5.56); // 40,80 / 0,88 − 40,80
    expect(r.total).toBe(46.36);
  });

  it("TAC de R$ 10,00 sobre R$ 40,00; o ICMS incide sobre R$ 50,00", () => {
    const r = flat({
      [TAC_PERCENT_FIELD]: { value: "", na: true },
      [TAC_FIXED_FIELD]: { value: "10", na: false },
    });
    expect(r.subtotal).toBe(50);
    expect(r.icms).toBe(6.82); // 50 / 0,88 − 50
  });

  it("em R$, cobra o valor fixo por CT-e", () => {
    const r = run({
      [TAC_PERCENT_FIELD]: { value: "", na: true },
      [TAC_FIXED_FIELD]: { value: "25", na: false },
    });
    expect(r.lines.find((l) => l.key === "tac")?.value).toBe(25);
    expect(r.total).toBe(221);
    expect(
      describeRule(tac, {
        [TAC_PERCENT_FIELD]: { value: "", na: true },
        [TAC_FIXED_FIELD]: { value: "25", na: false },
      }).replace(/ /g, " "),
    ).toBe("R$ 25,00 por CT-e");
  });

  it("vazia ou em tabelas antigas, não cobra e não aparece como faltando", () => {
    const r = run({});
    expect(r.lines.find((l) => l.key === "tac")).toBeUndefined();
    expect(r.total).toBe(196);
    expect(missingFields(tac, values)).toEqual([]);
  });
});

describe("Não cobrar quando", () => {
  const withSkip = (key: string, skipWhen: SkipWhen) =>
    DEFAULT_RULES.map((r) => (r.key === key ? { ...r, skipWhen } : r));
  const small = { nf: 1000, pesoReal: 20, m3: 0, condicionais: false, aliquotaIcms: 0 };
  const big = { nf: 10000, pesoReal: 120, m3: 0.5, condicionais: false, aliquotaIcms: 0 };

  it("não cobra o despacho quando o frete mínimo é aplicado sobre o frete base", () => {
    const rules = withSkip("despacho", "minimo");
    const r = simulate(small, values, bands, rules, DEFAULT_CONFIG);
    const normal = simulate(small, values, bands, DEFAULT_RULES, DEFAULT_CONFIG);
    expect(r.minimoAplicado).toBe(true);
    expect(r.lines.find((l) => l.key === "despacho")).toBeUndefined();
    expect(r.skipped).toEqual([expect.objectContaining({ key: "despacho", value: 12 })]);
    expect(r.total).toBe(round(normal.total - 12));
  });

  it("cobra o despacho quando o frete base passa do mínimo", () => {
    const r = simulate(big, values, bands, withSkip("despacho", "minimo"), DEFAULT_CONFIG);
    expect(r.lines.find((l) => l.key === "despacho")?.value).toBe(12);
    expect(r.skipped).toEqual([]);
  });

  it("com o mínimo sobre o total, tira a taxa da decomposição e mantém o mínimo", () => {
    const config = { ...DEFAULT_CONFIG, minimoSobre: "total" as const };
    const rich = { ...values, "FRETE MÍNIMO": { value: "200", na: false } };
    const r = simulate(small, rich, bands, withSkip("despacho", "minimo"), config);
    expect(r.minimoAplicado).toBe(true);
    expect(r.subtotal).toBe(200);
    expect(r.lines.find((l) => l.key === "despacho")).toBeUndefined();
    expect(r.skipped.map((l) => l.key)).toEqual(["despacho"]);
  });

  it("não cobra uma taxa quando outra é cobrada", () => {
    const r = simulate(big, values, bands, withSkip("pedagio", "fee:despacho"), DEFAULT_CONFIG);
    expect(r.lines.find((l) => l.key === "pedagio")).toBeUndefined();
    expect(r.skipped[0]?.reason).toBe("não cobrada quando Despacho / Coleta é cobrada");
    expect(r.total).toBe(196 - 9);
  });

  it("em exclusão mútua, cobra só uma das duas", () => {
    const rules = DEFAULT_RULES.map((r) =>
      r.key === "pedagio"
        ? { ...r, skipWhen: "fee:despacho" as const }
        : r.key === "despacho"
          ? { ...r, skipWhen: "fee:pedagio" as const }
          : r,
    );
    const r = simulate(big, values, bands, rules, DEFAULT_CONFIG);
    const charged = ["pedagio", "despacho"].filter((k) => r.lines.some((l) => l.key === k));
    expect(charged).toHaveLength(1);
  });
});

const round = (n: number) => Math.round(n * 100) / 100;

describe("TAC por último", () => {
  it("taxa sobre o frete sem imposto (TRT) não inclui a TAC, e a TAC inclui o TRT", () => {
    const rules = DEFAULT_RULES.map((r) =>
      r.key === "trt"
        ? { ...r, base: "frete_sem_imposto" as const, minimum: "", applies: "sempre" as const }
        : r,
    );
    const v: CommercialValues = {
      ...values,
      TRT: { value: "10", na: false },
      [TAC_PERCENT_FIELD]: { value: "4.5", na: false },
    };
    const input = { nf: 10000, pesoReal: 120, m3: 0.5, condicionais: false, aliquotaIcms: 0 };
    const r = simulate(input, v, bands, rules, DEFAULT_CONFIG);
    const get = (k: string) => r.lines.find((l) => l.key === k)?.value ?? 0;
    // Frete 145 + GRIS 30 + pedágio 9 + despacho 12 = 196 → TRT 10% = 19,60
    expect(get("trt")).toBe(19.6);
    // TAC 4,5% × (196 + 19,60) = 9,70
    expect(get("tac")).toBe(9.7);
    expect(r.total).toBe(225.3);
  });
});

describe("Cobrar só acima de (kg)", () => {
  const withWeight = (key: string, minWeight: string) =>
    DEFAULT_RULES.map((r) => (r.key === key ? { ...r, minWeight } : r));
  const light = { nf: 10000, pesoReal: 80, m3: 0, condicionais: false, aliquotaIcms: 0 };
  const heavy = { nf: 10000, pesoReal: 120, m3: 0, condicionais: false, aliquotaIcms: 0 };

  it("não cobra a taxa até o peso indicado e explica o motivo", () => {
    const rules = withWeight("pedagio", "100");
    const r = simulate(light, values, bands, rules, DEFAULT_CONFIG);
    expect(r.lines.find((l) => l.key === "pedagio")).toBeUndefined();
    expect(r.skipped[0]?.reason).toBe("não cobrada: peso de 80 kg não passa de 100 kg");
    const h = simulate(heavy, values, bands, rules, DEFAULT_CONFIG);
    expect(h.lines.find((l) => l.key === "pedagio")?.value).toBe(9);
  });

  it("zera o Frete Peso até o peso indicado (vale o frete mínimo)", () => {
    const rules = withWeight("frete_peso", "100");
    const r = simulate(light, values, bands, rules, DEFAULT_CONFIG);
    expect(r.fretePeso).toBe(0);
    expect(r.minimoAplicado).toBe(true);
    expect(simulate(heavy, values, bands, rules, DEFAULT_CONFIG).fretePeso).toBe(80);
  });

  it("descreve o limite e grava junto da regra", () => {
    const rule = withWeight("pedagio", "100").find((r) => r.key === "pedagio")!;
    expect(describeRule(rule, values)).toMatch(/só quando o peso passa de 100 kg$/);
    expect(ruleToRecord(rule, values)["min_weight"]).toBe("100");
    expect(isCustomized(rule)).toBe(true);
  });
});

describe("R$ por kg excedente", () => {
  // Frete Peso = (peso − 100) × R$/kg acima de 100 kg, zero até 100 kg; o Frete Valor
  // (% sobre a NF) entra sempre.
  const rules = DEFAULT_RULES.map((r) =>
    r.key === "frete_peso" ? { ...r, type: "por_kg_excedente" as const, minWeight: "100" } : r,
  );
  const noMin = { ...values, "FRETE MÍNIMO": { value: "", na: false } };

  it("cobra só os kg acima do peso mínimo, mais o % sobre a NF", () => {
    const r = simulate(
      { nf: 10000, pesoReal: 150, m3: 0, condicionais: false, aliquotaIcms: 0 },
      noMin,
      bands,
      rules,
      DEFAULT_CONFIG,
    );
    // (150 − 100) × 0,50 = 25; 0,5% × 10.000 = 50
    expect(r.fretePeso).toBe(25);
    expect(r.freteValor).toBe(50);
    expect(r.freteBase).toBe(75);
  });

  it("até o peso mínimo, zera só o Frete Peso e cobra o Frete Valor", () => {
    const r = simulate(
      { nf: 10000, pesoReal: 100, m3: 0, condicionais: false, aliquotaIcms: 0 },
      noMin,
      bands,
      rules,
      DEFAULT_CONFIG,
    );
    expect(r.fretePeso).toBe(0);
    expect(r.freteValor).toBe(50);
    expect(r.freteBase).toBe(50);
  });

  it("descreve a fórmula com o peso mínimo", () => {
    const rule = rules.find((r) => r.key === "frete_peso")!;
    expect(describeRule(rule, values)).toMatch(/^R\$\s0,50\/kg × \(peso − 100 kg\)/);
  });
});
