import { describe, expect, it } from "vitest";
import type { CteRecord } from "@/components/audit/cte-detail-data";
import { buildInvoiceCteRows } from "./invoice-cte-sheet";
import { buildInvoiceCteReport } from "./invoice-cte-report";
import { buildStyledXlsx } from "./xlsx-styled";

const key = (n: number) => String(n).padStart(44, "3");
const record = (n: number, freight: number, audited: number) =>
  ({
    key: key(n),
    number: String(n),
    issuedAt: "05/11/2026",
    recipient: "AUTO PECAS X",
    merchandise: { status: "informed", value: 4000 },
    freight: { status: "informed", value: freight },
    audited: { status: "informed", value: audited },
    weight: "12,00",
    auditOutcome: freight > audited ? "acima" : "conforme",
    status: freight > audited ? "Cobrado acima da tabela" : "Conforme a tabela",
    source: { destinationState: "MG", destinationCity: "Uberaba" },
  }) as CteRecord;

describe("relatório Excel do Ver CT-es", () => {
  const audited = new Map([
    [key(1), record(1, 100, 100)],
    [key(2), record(2, 120, 100)],
  ]);
  const rows = buildInvoiceCteRows(
    [1, 2].map((n) => ({ id: `i${n}`, cte_key: key(n), cte_number: String(n), charged_total: 0 })),
    audited,
  );

  it("traz % de frete por CT-e e o % geral", () => {
    expect(rows.map((r) => r.freightPct)).toEqual([0.025, 0.03]);
    const sheet = buildInvoiceCteReport({
      invoiceNumber: "FAT-1",
      carrier: "TRANSP",
      description: "2 de 2",
      rows,
      generatedAt: new Date("2026-12-23T12:00:00Z"),
    });
    const flat = sheet.rows.flatMap((r) => r.map((c) => c?.v));
    // Cartões: fatura 220, auditado 200, diferença 20 e % geral 220 / 8000.
    expect(flat).toEqual(expect.arrayContaining(["TOTAL DA FATURA", 220, 200, 20, 0.0275]));
    expect(flat).toContain("% FRETE");
    const total = sheet.rows.at(-1)!;
    expect(total[0]?.v).toBe("Total");
    expect(total[10]?.v).toBe(0.0275);
    expect(sheet.merges?.length).toBeGreaterThan(10);
    expect(buildStyledXlsx(sheet).length).toBeGreaterThan(2000);
  });
});
