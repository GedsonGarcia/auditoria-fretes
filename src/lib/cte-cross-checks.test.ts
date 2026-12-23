import { describe, expect, it } from "vitest";
import type { CteRecord } from "@/components/audit/cte-detail-data";
import { cteHasAlert } from "@/components/audit/cte-detail-data";
import { crossCteFindings, nfNumberFromKey, withCrossFindings } from "./cte-cross-checks";
import { deriveOccurrences } from "./audit-occurrences";
import { cteAlertText } from "./invoice-cte-sheet";

const CARRIER = "11222333000181";
const OTHER_CARRIER = "44555666000199";
/** Chave de NF-e de teste com o número na posição certa (26 a 34). */
const nf = (n: number) => `3526110752345200010555001${String(n).padStart(9, "0")}1000000010`;
const cteKey = (n: number) => String(n).padStart(44, "3");

const cte = (
  n: number,
  opts: {
    nfs: number[];
    day?: string;
    carrier?: string;
    recipient?: string;
    sender?: string;
    freight?: number;
  },
) =>
  ({
    id: String(n),
    key: cteKey(n),
    number: String(n),
    issuedAt: "",
    carrier: "TRANSP",
    branch: "ES",
    recipient: "AUTO PECAS X",
    merchandise: { status: "informed", value: 1000 },
    freight: { status: "informed", value: opts.freight ?? 100 },
    audited: { status: "informed", value: opts.freight ?? 100 },
    invoice: "",
    status: "Conforme a tabela",
    auditOutcome: "conforme",
    components: [],
    weight: "",
    volumes: "",
    invoices: "",
    source: {
      carrierCnpj: opts.carrier ?? CARRIER,
      sender: "Rede ANCORA-ES",
      senderCnpj: opts.sender ?? "07523452000105",
      recipientCnpj: opts.recipient ?? "99888777000166",
      payer: "",
      payerCnpj: "",
      origin: "",
      destination: "",
      cfop: "",
      invoiceKeys: opts.nfs.map(nf),
      issuedOn: opts.day ?? "2026-12-01",
    },
  }) as unknown as CteRecord;

describe("verificações entre CT-es", () => {
  it("lê o número da NF-e na chave", () => {
    expect(nfNumberFromKey(nf(4521))).toBe("4521");
  });

  it("aponta a mesma NF-e em dois CT-es da mesma transportadora", () => {
    const found = crossCteFindings([
      cte(10, { nfs: [1, 2], day: "2026-12-01" }),
      cte(11, { nfs: [2], day: "2026-12-05" }),
      cte(12, { nfs: [2], day: "2026-12-06", carrier: OTHER_CARRIER }),
    ]);
    expect(found.get(cteKey(10))?.[0]).toMatchObject({ type: "duplicate_nf", related: ["11"] });
    expect(found.get(cteKey(10))?.[0]?.text).toContain("NF-e 2 também cobrada no CT-e 11");
    expect(found.get(cteKey(11))?.[0]).toMatchObject({ type: "duplicate_nf", related: ["10"] });
    // Outra transportadora com a mesma NF-e não é duplicidade de cobrança.
    expect(found.has(cteKey(12))).toBe(false);
  });

  it("aponta CT-es do mesmo dia, remetente e destinatário que poderiam ser um só", () => {
    const found = crossCteFindings([
      cte(20, { nfs: [5], freight: 80 }),
      cte(21, { nfs: [6], freight: 90 }),
      cte(22, { nfs: [7], recipient: "12345678000195" }),
      cte(23, { nfs: [8], day: "2026-12-02" }),
    ]);
    const f = found.get(cteKey(20))?.[0];
    expect(f).toMatchObject({ type: "grouping", related: ["21"] });
    expect(f?.text).toMatch(/2 CT-es no mesmo dia.*2 NF-es; frete somado R\$\s170,00/);
    expect(found.has(cteKey(22))).toBe(false);
    expect(found.has(cteKey(23))).toBe(false);
  });

  it("vira alerta no CT-e, no texto da fatura e na Central de Alertas", () => {
    const records = withCrossFindings([cte(30, { nfs: [9] }), cte(31, { nfs: [9] })]);
    expect(cteHasAlert(records[0]!)).toBe(true);
    expect(records[0]!.findings!.map((f) => f.type)).toEqual(["duplicate_nf", "grouping"]);
    expect(cteAlertText(records[0]!)).toContain("possível cobrança duplicada");
    const occ = deriveOccurrences(records);
    expect(occ.map((o) => o.type).sort()).toEqual([
      "duplicate_nf",
      "duplicate_nf",
      "grouping",
      "grouping",
    ]);
    // Reaplicar não duplica os achados.
    expect(withCrossFindings(records)[0]!.findings).toHaveLength(2);
  });
});
