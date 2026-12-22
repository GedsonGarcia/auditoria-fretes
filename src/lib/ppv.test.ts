import { describe, expect, it } from "vitest";
import type { CteRecord } from "@/components/audit/cte-detail-data";
import { ctePpv, currentPpvRules, invoicePpv, ppvFor, type PpvRule } from "./ppv";

const rule = (p: Partial<PpvRule>): PpvRule => ({
  id: Math.random().toString(36),
  branch_id: "es",
  dest_uf: "*",
  max_pct: 4,
  valid_from: "2026-01-01",
  ...p,
});

const cte = (freight: number, merchandise: number, uf = "ES", day = "2026-12-10") =>
  ({
    id: `${freight}-${merchandise}`,
    number: "1",
    key: "k",
    issuedAt: "",
    carrier: "",
    branch: "",
    recipient: "",
    merchandise: { status: "informed", value: merchandise },
    weight: "",
    volumes: "",
    invoices: "",
    freight: { status: "informed", value: freight },
    audited: { status: "pending" },
    invoice: "",
    status: "",
    components: [],
    source: { destinationState: uf, issuedOn: day },
  }) as unknown as CteRecord;

describe("PPV", () => {
  const rules = [
    rule({ dest_uf: "*", max_pct: 4 }),
    rule({ dest_uf: "BA", max_pct: 6 }),
    rule({ dest_uf: "BA", max_pct: 5, valid_from: "2026-12-01" }),
  ];

  it("usa o PPV da UF de destino, senão o de todas as UFs, vigente na emissão", () => {
    expect(ppvFor(rules, "es", "BA", "2026-11-30")?.max_pct).toBe(6);
    expect(ppvFor(rules, "es", "BA", "2026-12-01")?.max_pct).toBe(5);
    expect(ppvFor(rules, "es", "MG", "2026-12-01")?.max_pct).toBe(4);
    expect(ppvFor(rules, "mg", "MG", "2026-12-01")).toBeNull();
    expect(ppvFor(rules, "es", "MG", "2025-12-31")).toBeNull();
  });

  it("avalia o CT-e pelo frete total sobre a mercadoria", () => {
    expect(ctePpv(cte(50, 1000), "es", rules)).toMatchObject({ pct: 5, limit: 4, status: "acima" });
    expect(ctePpv(cte(40, 1000), "es", rules).status).toBe("dentro");
    expect(ctePpv(cte(40, 0), "es", rules).status).toBe("sem_dados");
    expect(ctePpv(cte(40, 1000), "mg", rules).status).toBe("sem_ppv");
  });

  it("a fatura pode estar dentro com CT-e acima do PPV", () => {
    const result = invoicePpv([
      ctePpv(cte(50, 1000), "es", rules), // 5% > 4%
      ctePpv(cte(20, 1000), "es", rules), // 2%
      ctePpv(cte(10, 1000), "mg", rules), // sem PPV: fora do total
    ]);
    expect(result).toMatchObject({
      status: "dentro",
      pct: 3.5,
      limit: 4,
      above: 1,
      evaluated: 2,
      skipped: 1,
    });
    expect(invoicePpv([ctePpv(cte(50, 1000), "es", rules)]).status).toBe("acima");
  });

  it("lista o PPV vigente de cada filial e UF", () => {
    const current = currentPpvRules(rules, "2026-12-22");
    expect(current.map((r) => `${r.dest_uf}=${r.max_pct}`).sort()).toEqual(["*=4", "BA=5"]);
  });
});

describe("PPV da fatura pelos itens", () => {
  it("usa a filial do item e, sem ela, a do CNPJ do tomador", async () => {
    const { invoiceItemsPpv } = await import("./ppv");
    const a = cte(50, 1000, "ES");
    const b = {
      ...cte(20, 1000, "ES"),
      source: { destinationState: "ES", issuedOn: "2026-12-10", payerCnpj: "11.222.333/0001-44" },
    } as unknown as CteRecord;
    const byKey = new Map([
      ["a", a],
      ["b", b],
    ]);
    const { invoice, byKey: per } = invoiceItemsPpv(
      [
        { cte_key: "a", branch_id: "es" },
        { cte_key: "b", branch_id: null },
        { cte_key: null, branch_id: "es" },
      ],
      byKey,
      [rule({ max_pct: 4 })],
      [{ id: "es", cnpj: "11222333000144" }],
    );
    expect(per.get("a")?.status).toBe("acima");
    expect(per.get("b")?.status).toBe("dentro");
    expect(invoice).toMatchObject({ status: "dentro", above: 1, evaluated: 2 });
  });
});

describe("PPV por transportadora", () => {
  it("agrupa pelo nome e ordena pelos mais acima do PPV", async () => {
    const { ppvByCarrier } = await import("./ppv");
    const withCarrier = (r: CteRecord, carrier: string, cnpj: string) =>
      ({ ...r, carrier, source: { ...r.source, payerCnpj: cnpj } }) as CteRecord;
    const branches = [{ id: "es", cnpj: "11222333000144" }];
    const list = ppvByCarrier(
      [
        withCarrier(cte(20, 1000), "ALFA", "11222333000144"),
        withCarrier(cte(60, 1000), "BETA", "11222333000144"),
        withCarrier(cte(30, 1000), "BETA", "11222333000144"),
        withCarrier(cte(30, 1000), "GAMA", "99999999000199"), // filial sem cadastro
      ],
      [rule({ max_pct: 4 })],
      branches,
    );
    expect(list.map((c) => [c.name, c.pct, c.status])).toEqual([
      ["BETA", 4.5, "acima"],
      ["ALFA", 2, "dentro"],
    ]);
  });
});
