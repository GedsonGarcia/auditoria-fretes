import { describe, expect, it } from "vitest";
import type { CteRecord } from "@/components/audit/cte-detail-data";
import { auditInvoice } from "./invoice-audit";

const key = (n: number) => String(n).padStart(44, "3");
const item = (n: number, charged: number | null = 100) => ({
  cte_key: key(n),
  cte_number: String(n),
  charged_total: charged,
  cte_situation: "importado" as const,
});
const audited = (n: number, value: number, outcome: CteRecord["auditOutcome"] = "conforme") =>
  [
    key(n),
    {
      key: key(n),
      audited: { status: "informed", value },
      auditOutcome: outcome,
    } as CteRecord,
  ] as const;

describe("auditoria da fatura", () => {
  it("fatura correta: todos os CT-es conferem e o valor bate", () => {
    const audit = auditInvoice(
      { declared_total: 200 },
      [item(1), item(2)],
      new Map([audited(1, 100), audited(2, 100)]),
    );
    expect(audit).toMatchObject({ auditedValue: 200, divergence: 0, alerts: 0, correct: true });
  });

  it("conta os CT-es com alerta e calcula a divergência fatura − auditado", () => {
    const audit = auditInvoice(
      { declared_total: null },
      [item(1, 120), item(2, 100), item(3, 90)],
      new Map([audited(1, 100, "acima"), audited(2, 100), audited(3, 100, "abaixo")]),
    );
    expect(audit).toMatchObject({
      invoiceValue: 310,
      auditedValue: 300,
      divergence: 10,
      alerts: 2,
      correct: false,
    });
  });

  it("valor da fatura diferente da soma dos CT-es conferidos vira um alerta", () => {
    const audit = auditInvoice({ declared_total: 250 }, [item(1)], new Map([audited(1, 100)]));
    expect(audit).toMatchObject({ divergence: 150, alerts: 1, correct: false });
  });

  it("CT-e não importado ou sem tabela: valor auditado parcial e sem divergência", () => {
    const missing = { cte_key: null, cte_number: "9", charged_total: null };
    const audit = auditInvoice(
      { declared_total: 300 },
      [item(1), item(2), missing],
      new Map([
        audited(1, 100),
        [
          key(2),
          { key: key(2), audited: { status: "pending" }, auditOutcome: "pendente" } as CteRecord,
        ],
      ]),
    );
    expect(audit).toMatchObject({
      auditedValue: 100,
      auditComplete: false,
      divergence: null,
      alerts: 1,
      missing: ["9"],
      correct: false,
    });
  });

  it("enquanto os CT-es carregam não há resultado", () => {
    expect(auditInvoice({ declared_total: 100 }, [item(1)], null)).toMatchObject({
      loading: true,
      correct: false,
      alerts: 0,
    });
  });
});
