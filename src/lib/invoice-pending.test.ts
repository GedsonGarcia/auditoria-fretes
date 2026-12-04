import { describe, expect, it } from "vitest";
import { resolveInvoiceItems, summarizeInvoiceCtes } from "./invoice-pending";

const invoices = [{ id: "i1", carrier_id: "c1", number: "F-10" }];
const carriers = [{ id: "c1", cnpj: "82110818002507" }];
const branches = [{ id: "b-es", cnpj: "07523452000105" }];
const item = (n: string, extra: Record<string, unknown> = {}) => ({
  id: `it-${n}`,
  invoice_id: "i1",
  branch_id: null as string | null,
  cte_key: null as string | null,
  cte_number: n,
  charged_total: null as number | null,
  source_row: { cnpj_transportadora: "82110818000121", numero_cte: n },
  ...extra,
});
const cte = (n: string, extra: Record<string, unknown> = {}) => ({
  access_key: n.padStart(44, "3"),
  number: n,
  carrier_cnpj: "82110818002507",
  payer_cnpj: "07523452000105",
  sender_cnpj: null,
  recipient_cnpj: null,
  receivable: 120.5,
  ...extra,
});

describe("CT-es pendentes da fatura", () => {
  it("liga o CT-e quando o XML é importado: filial, chave e valor vêm do XML", () => {
    const [linked, missing] = resolveInvoiceItems(
      [item("10"), item("11")],
      invoices,
      carriers,
      branches,
      [cte("10")],
    );
    expect(linked).toMatchObject({
      cte_key: "10".padStart(44, "3"),
      branch_id: "b-es",
      charged_total: 120.5,
      cte_situation: "importado",
    });
    expect(missing).toMatchObject({ cte_key: null, cte_situation: "nao_importado" });
  });

  it("número repetido na transportadora fica pendente até informar a chave", () => {
    const [ambiguous] = resolveInvoiceItems([item("10")], invoices, carriers, branches, [
      cte("10"),
      cte("10", { access_key: "4".repeat(44) }),
    ]);
    expect(ambiguous?.cte_situation).toBe("ambiguo");
  });

  it("resume a fatura: aguardando CT-es ou com CT-es não importados", () => {
    const waiting = summarizeInvoiceCtes([
      { cte_number: "1", cte_key: null },
      { cte_number: "2", cte_key: null },
    ]);
    expect(waiting).toMatchObject({ waiting: true, imported: 0, missing: ["1", "2"] });
    const partial = summarizeInvoiceCtes([
      { cte_number: "1", cte_key: "3".repeat(44) },
      { cte_number: "2", cte_key: null },
    ]);
    expect(partial).toMatchObject({ waiting: false, imported: 1, missing: ["2"] });
  });
});
