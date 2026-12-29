import { describe, expect, it } from "vitest";
import {
  applyCorrection,
  correctionProblems,
  correctionsByKey,
  currentFields,
  describeCorrection,
  type CteCorrection,
} from "./cte-correction";
import type { CteRecord } from "@/components/audit/cte-detail-data";

const record = {
  key: "1".repeat(44),
  merchandise: { status: "informed", value: 1000 },
  source: { realWeightKg: 95.5, realWeightSource: "nfe", cubicMeters: null, recipientCep: null },
} as unknown as CteRecord;

const corr = (over: Partial<CteCorrection> = {}): CteCorrection => ({
  id: "c1",
  cte_key: record.key,
  action: "corrigir",
  fields: { cubic_meters: 0.4, merchandise_value: 1500, tda: "nao_aplica" },
  original: { real_weight_kg: 95.5, merchandise_value: 1000 },
  reason: "XML sem cubagem; m³ do romaneio",
  ...over,
});

describe("correção de dados do CT-e", () => {
  it("vale a última correção de cada CT-e; desfazer remove", () => {
    const a = corr({ id: "a" });
    const b = corr({ id: "b", fields: { real_weight_kg: 120 } });
    expect(correctionsByKey([a, b]).get(record.key)?.id).toBe("b");
    expect(correctionsByKey([a, corr({ id: "u", action: "desfazer", fields: {} })]).size).toBe(0);
  });

  it("aplica os dados corrigidos antes da auditoria, sem mexer no original", () => {
    const out = applyCorrection(record, corr());
    expect(out.source?.cubicMeters).toBe(0.4);
    expect(out.merchandise).toEqual({ status: "informed", value: 1500 });
    expect(out.source?.feeOverrides).toEqual({ tda: "nao_aplica" });
    expect(out.correction?.id).toBe("c1");
    expect(record.source?.cubicMeters).toBeNull();
    expect(applyCorrection(record, undefined)).toBe(record);
  });

  it("peso corrigido deixa de ser preliminar (fonte CT-e)", () => {
    const out = applyCorrection(record, corr({ fields: { real_weight_kg: 120 } }));
    expect(out.source?.realWeightKg).toBe(120);
    expect(out.source?.realWeightSource).toBe("cte");
  });

  it("descreve o antes e o depois e valida os campos", () => {
    expect(describeCorrection(corr()).map((l) => l.replace(/\u00a0/g, " "))).toEqual([
      "Cubagem (m³): 0,4 (XML: não informado)",
      "Valor da mercadoria (R$): R$ 1.500,00 (XML: R$ 1.000,00)",
      "TDA: não cobrar (definido na correção)",
    ]);
    expect(currentFields(record)).toEqual({ real_weight_kg: 95.5, merchandise_value: 1000 });
    expect(correctionProblems({})).toEqual(["Corrija ao menos um dado."]);
    expect(correctionProblems({ recipient_cep: "123", destination_state: "sp" })).toEqual([
      "O CEP precisa ter 8 dígitos.",
      "A UF precisa ter 2 letras.",
    ]);
  });
});
