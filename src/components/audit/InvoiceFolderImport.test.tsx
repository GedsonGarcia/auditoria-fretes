import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { InvoiceFolderImport } from "./InvoiceFolderImport";

const invoice = (over: object) => ({
  folder: "1",
  number: "501",
  carrierName: "EXEMPLO",
  origin: "",
  status: "ready",
  reasons: [],
  warning: "",
  carrierCnpj: "99999999000199",
  dueOn: "2027-01-12",
  total: 200,
  sum: 200,
  keys: ["1", "2"],
  newCtes: [{}],
  ...over,
});
const plan = {
  skipped: 3,
  invoices: [
    invoice({}),
    invoice({ folder: "2", number: "502", status: "waiting", reasons: ["Falta o CT-e 9."] }),
    invoice({ folder: "3", number: "503", status: "problem", reasons: ["Sem cadastro."] }),
  ],
};
const mocks = vi.hoisted(() => ({ canWrite: true, importFolder: vi.fn(), openFolder: vi.fn() }));
vi.mock("./AuditData", () => ({
  useAuditData: () => ({ ...mocks, data: {}, loading: false, findCtes: vi.fn() }),
}));
vi.mock("@/lib/folder-access", () => ({ openFolder: mocks.openFolder, filesFromInput: vi.fn() }));
vi.mock("@/lib/cte-source.functions", () => ({ CTE_RETENTION_MONTHS: 6 }));
vi.mock("@/lib/invoice-folder", () => ({ planFolder: async () => plan }));

const click = (name: RegExp) =>
  act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });

beforeEach(() => {
  mocks.canWrite = true;
  mocks.importFolder.mockReset();
  mocks.openFolder.mockReset().mockResolvedValue({ name: "Faturas Portal", files: [] });
});

describe("Importar faturas da pasta", () => {
  it("mostra a conferência e só grava as prontas depois da confirmação", async () => {
    mocks.importFolder.mockResolvedValue({ newCtes: 1, imported: ["501"], failed: [] });
    render(<InvoiceFolderImport />);
    await click(/Importar faturas da pasta/);
    expect(screen.getByText(/1 pronta, 1 aguardando CT-es, 1 com problema/)).toBeTruthy();
    expect(screen.getByText(/3 já importadas foram ignoradas/)).toBeTruthy();
    expect(screen.getByText("Falta o CT-e 9.")).toBeTruthy();
    expect(mocks.importFolder).not.toHaveBeenCalled();
    await click(/Confirmar importação de 1 fatura/);
    expect(mocks.importFolder.mock.calls[0]![0].map((i: { number: string }) => i.number)).toEqual([
      "501",
    ]);
    expect(screen.getByText(/1 fatura importada e 1 CT-e novo/)).toBeTruthy();
  });

  it("mostra o motivo da fatura que falhou", async () => {
    mocks.importFolder.mockResolvedValue({
      newCtes: 0,
      imported: [],
      failed: [{ number: "501", error: "Não foi possível importar." }],
    });
    render(<InvoiceFolderImport />);
    await click(/Importar faturas da pasta/);
    await click(/Confirmar importação/);
    expect(screen.getByText(/Fatura 501: Não foi possível importar/)).toBeTruthy();
  });

  it("cancelar a escolha da pasta não muda nada; perfil de consulta não importa", async () => {
    mocks.openFolder.mockResolvedValue(null);
    const { unmount } = render(<InvoiceFolderImport />);
    await click(/Importar faturas da pasta/);
    expect(screen.queryByText(/pronta/)).toBeNull();
    unmount();
    mocks.canWrite = false;
    render(<InvoiceFolderImport />);
    const button = screen.getByRole("button", { name: /Importar faturas da pasta/ });
    expect((button as HTMLButtonElement).disabled).toBe(true);
  });
});
