import { describe, expect, it } from "vitest";
import type { CteRecord } from "@/components/audit/cte-detail-data";
import {
  adjustCheck,
  adjustmentsByKey,
  applyAdjustment,
  currentLimit,
  validateAdjustment,
  type CteAdjustment,
} from "./cte-adjustment";

const record = (charged = 100, audited = 103) =>
  ({
    id: "1",
    number: "10",
    key: "k1",
    issuedAt: "",
    carrier: "",
    branch: "",
    recipient: "",
    merchandise: { status: "informed", value: 5000 },
    weight: "",
    volumes: "",
    invoices: "",
    freight: { status: "informed", value: charged },
    audited: { status: "informed", value: audited },
    invoice: "",
    status: "",
    auditOutcome: charged < audited - 0.01 ? "abaixo" : "conforme",
    components: [
      {
        name: "FRETE PESO",
        carrier: { status: "informed", value: 90 },
        audited: { status: "informed", value: 92 },
      },
      {
        name: "PEDAGIO",
        carrier: { status: "informed", value: 10 },
        audited: { status: "informed", value: 11 },
      },
    ],
  }) as unknown as CteRecord;

const limit = { id: "l", max_brl: 5, max_pct: null, valid_from: "2026-01-01" };

describe("ajuste manual da auditoria", () => {
  it("usa o limite vigente na data", () => {
    const limits = [limit, { ...limit, id: "l2", max_brl: 2, valid_from: "2026-12-01" }];
    expect(currentLimit(limits, "2026-11-30")?.max_brl).toBe(5);
    expect(currentLimit(limits, "2026-12-22")?.max_brl).toBe(2);
    expect(currentLimit(limits, "2025-12-31")).toBeNull();
  });

  it("só permite quando a tabela calcula a mais e a diferença cabe no limite", () => {
    expect(adjustCheck(record(), limit)).toEqual({ ok: true, diff: 3 });
    expect(adjustCheck(record(100, 108), limit).ok).toBe(false);
    expect(adjustCheck(record(103, 100), limit).ok).toBe(false);
    expect(adjustCheck(record(), null).ok).toBe(false);
    expect(adjustCheck(record(), { ...limit, max_brl: null, max_pct: 2 }).ok).toBe(false); // 2% de 103 = 2,06
  });

  it("valida por componente: só reduz, não fica abaixo do cobrado e exige justificativa", () => {
    const r = record();
    const reason = "Arredondamento do pedágio na tabela";
    expect(validateAdjustment(r, { "FRETE PESO": "93" }, reason)).toMatchObject({ ok: false });
    expect(validateAdjustment(r, { "FRETE PESO": "80" }, reason)).toMatchObject({ ok: false });
    expect(validateAdjustment(r, { "FRETE PESO": "90" }, "curto")).toMatchObject({ ok: false });
    expect(validateAdjustment(r, {}, reason)).toMatchObject({ ok: false });
    expect(validateAdjustment(r, { "FRETE PESO": "90", PEDAGIO: "10" }, reason)).toEqual({
      ok: true,
      total: 100,
      components: [
        { name: "FRETE PESO", calculated: 92, adjusted: 90 },
        { name: "PEDAGIO", calculated: 11, adjusted: 10 },
      ],
    });
  });

  it("aplica o ajuste em vigor e ignora se a tabela mudou ou se foi desfeito", () => {
    const adj: CteAdjustment = {
      id: "a1",
      cte_key: "k1",
      action: "ajuste",
      components: [
        { name: "FRETE PESO", calculated: 92, adjusted: 90 },
        { name: "PEDAGIO", calculated: 11, adjusted: 10 },
      ],
      audited_before: 103,
      audited_after: 100,
      charged: 100,
      reason: "Arredondamento",
      created_at: "2026-12-20T10:00:00Z",
    };
    const applied = applyAdjustment(record(), adj);
    expect(applied.audited).toEqual({ status: "informed", value: 100 });
    expect(applied.auditOutcome).toBe("conforme");
    expect(applied.components[0]!.audited).toEqual({ status: "informed", value: 90 });
    expect(applied.manualAdjustment?.stale).toBe(false);

    const stale = applyAdjustment(record(100, 104), adj);
    expect(stale.audited).toEqual({ status: "informed", value: 104 });
    expect(stale.manualAdjustment?.stale).toBe(true);

    const undone = adjustmentsByKey([
      adj,
      { ...adj, id: "a2", action: "desfazer", created_at: "2026-12-21T10:00:00Z" },
    ]);
    expect(undone.size).toBe(0);
    expect(adjustmentsByKey([adj]).get("k1")?.id).toBe("a1");
  });
});
