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
    pickups?: Record<number, string>;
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
      pickupDates: Object.fromEntries(
        Object.entries(opts.pickups ?? {}).map(([n, day]) => [nf(Number(n)), day]),
      ),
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

describe("coleta das notas no agrupamento", () => {
  const find = (records: CteRecord[], n: number) =>
    withCrossFindings(records).find((r) => r.key === cteKey(n))!;

  it("mantém o alerta quando as notas foram coletadas no mesmo dia", () => {
    const records = [
      cte(40, { nfs: [1], pickups: { 1: "2026-11-30" } }),
      cte(41, { nfs: [2], pickups: { 2: "2026-11-30" } }),
    ];
    const r = find(records, 40);
    expect(r.findings?.[0]).toMatchObject({ type: "grouping", related: ["41"] });
    expect(r.findings?.[0]?.text).toContain("Notas coletadas no mesmo dia (30/11/2026)");
    expect(r.pickupNote).toBeUndefined();
  });

  it("troca o alerta por informação quando foram coletadas em dias diferentes", () => {
    const records = [
      cte(42, { nfs: [1], pickups: { 1: "2026-11-29" } }),
      cte(43, { nfs: [2], pickups: { 2: "2026-11-30" } }),
    ];
    const r = find(records, 42);
    expect(r.findings).toBeUndefined();
    expect(cteHasAlert(r)).toBe(false);
    expect(r.pickupNote).toMatch(
      /^Notas coletadas em dias diferentes: este CT-e 29\/11\/2026; CT-e 43 30\/11\/2026\./,
    );
  });

  it("com três CT-es, alerta só os coletados juntos", () => {
    const records = [
      cte(44, { nfs: [1], pickups: { 1: "2026-11-30" } }),
      cte(45, { nfs: [2], pickups: { 2: "2026-11-30" } }),
      cte(46, { nfs: [3], pickups: { 3: "2026-12-01" } }),
    ];
    expect(find(records, 44).findings?.[0]?.related).toEqual(["45"]);
    expect(find(records, 46).findings).toBeUndefined();
    expect(find(records, 46).pickupNote).toContain("dias diferentes");
  });

  it("sem a data de alguma nota, o alerta continua e pede conferência", () => {
    const none = find([cte(47, { nfs: [1] }), cte(48, { nfs: [2] })], 47);
    expect(none.findings?.[0]?.text).toContain("Data de embarque das notas não encontrada");
    // Nota 2 sem data: não dá para afirmar que os CT-es saíram em dias diferentes.
    const partial = find(
      [
        cte(49, { nfs: [1, 2], pickups: { 1: "2026-11-29" } }),
        cte(50, { nfs: [3], pickups: { 3: "2026-11-30" } }),
      ],
      49,
    );
    expect(partial.findings?.[0]?.text).toContain("Falta a data de embarque de algumas notas");
  });
});
