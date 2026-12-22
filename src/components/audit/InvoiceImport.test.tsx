import { describe, expect, it, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { InvoiceImport } from "./InvoiceImport";

const importInvoice = vi.fn(async (_invoice: unknown, _source: string) => ({
  count: 1,
  ctes: 2,
  missing: [],
}));
const data = {
  carriers: [
    { id: "c1", cnpj: "11222333000144", legal_name: "Transp Um", display_name: "UM", active: true },
    { id: "c2", cnpj: "55666777000188", legal_name: "Inativa", display_name: "", active: false },
  ],
  invoices: [{ id: "i1", carrier_id: "c1", number: "500" }],
};
vi.mock("./AuditData", () => ({
  useAuditData: () => ({ data, canWrite: true, importInvoice }),
}));

beforeEach(() => importInvoice.mockClear());

describe("Importar fatura por transportadora e número", () => {
  it("só lista transportadoras ativas e exige os três dados", () => {
    render(<InvoiceImport history={null} />);
    const options = screen.getAllByRole("option").map((o) => o.textContent);
    expect(options).toEqual(["Selecione…", "UM"]);
    const button = screen.getByRole("button", { name: /Importar fatura/ });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("Escolha a transportadora")).toBeTruthy();
    expect(screen.getByText("Informe o número da fatura")).toBeTruthy();
    expect(screen.getByText("Informe ao menos um CT-e")).toBeTruthy();
  });

  it("envia a fatura com o CNPJ da transportadora e os CT-es colados", async () => {
    render(<InvoiceImport history={null} />);
    fireEvent.change(screen.getByLabelText("Transportadora"), { target: { value: "c1" } });
    fireEvent.change(screen.getByLabelText("Número da fatura"), { target: { value: " 501 " } });
    fireEvent.change(screen.getByLabelText(/Números dos CT-es/), {
      target: { value: "0001001\n1002, 1001\n" },
    });
    expect(screen.getByText("2 CT-e(s)")).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Importar fatura/ }));
    });
    expect(importInvoice).toHaveBeenCalledWith(
      {
        cnpj: "11222333000144",
        number: "501",
        issued_on: null,
        due_on: null,
        declared_total: null,
        ctes: ["1001", "1002"],
      },
      "Fatura 501 (digitada)",
    );
    expect(screen.getByText(/Fatura 501 importada com 2 CT-e/)).toBeTruthy();
  });

  it("avisa quando a fatura já foi importada para a transportadora", () => {
    render(<InvoiceImport history={null} />);
    fireEvent.change(screen.getByLabelText("Transportadora"), { target: { value: "c1" } });
    fireEvent.change(screen.getByLabelText("Número da fatura"), { target: { value: "500" } });
    expect(screen.getByText(/já foi importada para esta transportadora/)).toBeTruthy();
  });
});
