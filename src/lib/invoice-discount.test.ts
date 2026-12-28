import { describe, expect, it } from "vitest";
import {
  activeDiscounts,
  discountedCteKeys,
  discountProblems,
  suggestedDiscount,
  type InvoiceDiscount,
} from "./invoice-discount";
import { auditSavingItems, discountSavingItems } from "./saving";
import type { CteRecord } from "@/components/audit/cte-detail-data";
import type { StoredOccurrence } from "./audit-occurrences";

const K1 = "1".repeat(44);
const K2 = "2".repeat(44);
const disc = (over: Partial<InvoiceDiscount> = {}): InvoiceDiscount => ({
  id: "d1",
  invoice_id: "inv",
  invoice_number: "4521",
  carrier_id: "car",
  branch_id: "br",
  action: "registrar",
  reverses_id: null,
  amount: 120,
  obtained_on: "2026-12-10",
  kind: "desconto_fatura",
  document_ref: "",
  ctes: [{ cte_key: K1, amount: 120 }],
  notes: "desconto aprovado por e-mail",
  ...over,
});

describe("desconto/correção por fatura", () => {
  it("estorno anula o registro", () => {
    const list = [disc(), disc({ id: "e", action: "estornar", reverses_id: "d1", amount: 0 })];
    expect(activeDiscounts(list)).toHaveLength(0);
    expect(activeDiscounts([disc()])).toHaveLength(1);
    expect([...discountedCteKeys([disc()])]).toEqual([K1]);
  });

  it("sugere a diferença acima da tabela e a parte do agrupamento", () => {
    const rec = {
      freight: { status: "informed", value: 300 },
      audited: { status: "informed", value: 250 },
      findings: [
        { type: "grouping", text: "", grouped: { value: 500, separate: 600, difference: 100 } },
        { type: "duplicate_nf", text: "" },
      ],
    } as unknown as CteRecord;
    // 50 acima da tabela + 100 × 300/600 do agrupamento.
    expect(suggestedDiscount(rec)).toEqual({
      amount: 100,
      reasons: ["acima da tabela", "agrupamento", "possível duplicidade"],
      duplicate: true,
    });
    expect(suggestedDiscount(null).amount).toBe(0);
  });

  it("Saving usa o valor obtido no mês obtido e não conta a ocorrência do mesmo CT-e", () => {
    const occ = (key: string): StoredOccurrence =>
      ({
        id: key,
        cte_key: key,
        type: "freight_difference",
        amount: 200,
        status: "RESOLVIDO",
        updated_at: "2026-11-05T10:00:00Z",
        issued_on: "2026-11-01",
        carrier: "",
        branch: "",
      }) as unknown as StoredOccurrence;
    const items = auditSavingItems([occ(K1), occ(K2)], discountedCteKeys([disc()]));
    expect(items.map((i) => i.cte_key)).toEqual([K2]);
    const fromDiscount = discountSavingItems(activeDiscounts([disc()]));
    expect(fromDiscount).toMatchObject([
      { month: "2026-12", amount: 120, status: "RESOLVIDO", source: "desconto", carrierId: "car" },
    ]);
  });

  it("valida o registro", () => {
    expect(
      discountProblems({
        amount: 0,
        obtained_on: "2027-01-01",
        ctes: [],
        notes: "",
        today: "2026-12-28",
      }),
    ).toEqual([
      "Marque ao menos um CT-e.",
      "Informe o valor obtido.",
      "A data não pode ser futura.",
      "Escreva a observação (mínimo 10 caracteres).",
    ]);
  });
});
