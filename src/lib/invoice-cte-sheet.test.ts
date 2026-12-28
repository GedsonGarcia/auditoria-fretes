import { describe, expect, it } from "vitest";
import type { CteRecord } from "@/components/audit/cte-detail-data";
import {
  buildInvoiceCteRows,
  cteInvoiceNumbers,
  invoiceCteSheet,
  invoiceCteTotals,
} from "./invoice-cte-sheet";
import { buildXlsx } from "./xlsx";

const key = (n: number) => String(n).padStart(44, "3");
const record = (n: number, extra: Partial<CteRecord> = {}) =>
  ({
    key: key(n),
    number: String(n),
    issuedAt: "05/11/2026",
    recipient: "AUTO PECAS X",
    merchandise: { status: "informed", value: 1000 },
    freight: { status: "informed", value: 110 },
    audited: { status: "informed", value: 100 },
    weight: "12,00",
    auditOutcome: "conforme",
    status: "Conforme a tabela",
    source: {
      destinationState: "MG",
      destinationCity: "Uberaba",
      cteWeights: { realKg: 10, baseKg: 12 },
    },
    ...extra,
  }) as CteRecord;
const item = (n: number, linked = true) => ({
  id: `i${n}`,
  cte_key: linked ? key(n) : null,
  cte_number: String(n),
  charged_total: 110,
});

describe("planilha dos CT-es da fatura", () => {
  const audited = new Map([
    [key(1), record(1, { recipient: "ZETA PECAS" })],
    [
      key(2),
      record(2, {
        recipient: "ALFA AUTO PECAS",
        auditOutcome: "acima",
        status: "Cobrado R$ 10,00 acima da tabela",
      }),
    ],
  ]);
  const rows = buildInvoiceCteRows([item(1), item(2), item(3, false)], audited);

  it("ordena por destinatário (A–Z), com os CT-es sem XML no fim", () => {
    expect(rows.map((r) => [r.number, r.recipient, r.alert])).toEqual([
      ["2", "ALFA AUTO PECAS", "Cobrado R$ 10,00 acima da tabela"],
      ["1", "ZETA PECAS", ""],
      ["3", "", "CT-e não importado: importe o XML na Auditoria de CT-es."],
    ]);
    expect(rows[1]).toMatchObject({ state: "MG", city: "Uberaba", weight: "12,00 kg" });
    expect(rows[1]?.audited).toMatch(/R\$\s100,00/);
  });

  it("lista os números das NF-es do CT-e, sem repetir", () => {
    const nf = (n: number) =>
      `352611${"1".repeat(14)}55001${String(n).padStart(9, "0")}1${"0".repeat(9)}`;
    const rec = record(9, { source: { invoiceKeys: [nf(123), nf(4567), nf(123)] } } as never);
    expect(cteInvoiceNumbers(rec)).toBe("123, 4567");
  });

  it("exporta em Excel com as linhas de alerta em vermelho", () => {
    const { table, red } = invoiceCteSheet(rows);
    expect(table[0]?.[0]).toBe("Nº CT-e");
    expect([...red]).toEqual([1, 3]);
    expect(buildXlsx("CT-es", table, [], red).length).toBeGreaterThan(500);
    expect(table.at(-1)?.[0]).toBe("Total");
    expect(table.at(-1)?.[8]).toMatch(/R\$\s330,00/);
    expect(table.at(-1)?.[9]).toMatch(/R\$\s200,00/);
  });

  it("soma o total da fatura e o total auditado", () => {
    // 3 CT-es cobrados a R$ 110 (fatura R$ 330); 2 auditados a R$ 100 (auditado R$ 200).
    expect(invoiceCteTotals(rows)).toEqual({
      charged: 330,
      audited: 200,
      chargedAudited: 220,
      difference: 20,
      auditedCount: 2,
      total: 3,
      // % geral só com os CT-es que têm mercadoria: 220 / 2000.
      merchandise: 2000,
      freightPct: 0.11,
      pctCount: 2,
    });
  });
});
