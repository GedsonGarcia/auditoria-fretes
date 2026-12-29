import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CteRecord } from "./cte-detail-data";
import { DacteButton } from "./DacteButton";

const getDacte = vi.hoisted(() => vi.fn());
vi.mock("@/lib/dacte.functions", () => ({ getDacte }));
vi.mock("@/lib/dacte-pdf", () => ({ renderDactePdf: async () => new Uint8Array([1]) }));

const record = { id: "1", number: "987", key: "1".repeat(44) } as CteRecord;
const tab = () => ({
  closed: false,
  close: vi.fn(),
  document: { title: "", body: { textContent: "" } },
  location: { replace: vi.fn() },
});
const click = () => fireEvent.click(screen.getByRole("button", { name: "Abrir DACTE (PDF)" }));

beforeEach(() => {
  getDacte.mockReset().mockResolvedValue({ problems: [] });
  URL.createObjectURL = vi.fn(() => "blob:dacte");
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("botão Abrir DACTE", () => {
  it("gera o PDF do CT-e e abre na nova aba", async () => {
    const t = tab();
    vi.spyOn(window, "open").mockReturnValue(t as unknown as Window);
    render(<DacteButton record={record} />);
    click();
    await waitFor(() => expect(t.location.replace).toHaveBeenCalledWith("blob:dacte"));
    expect(getDacte).toHaveBeenCalledWith({ data: { key: record.key } });
  });

  it("mostra o erro e fecha a aba quando a consulta falha", async () => {
    const t = tab();
    vi.spyOn(window, "open").mockReturnValue(t as unknown as Window);
    getDacte.mockRejectedValue(new Error("Não foi possível consultar os dados do CT-e."));
    render(<DacteButton record={record} />);
    click();
    expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível consultar");
    expect(t.close).toHaveBeenCalled();
  });

  it("oferece o download quando o navegador bloqueia a aba e mostra divergências", async () => {
    vi.spyOn(window, "open").mockReturnValue(null);
    getDacte.mockResolvedValue({ problems: ["A série é diferente."] });
    render(<DacteButton record={record} />);
    click();
    expect(await screen.findByRole("link")).toHaveAttribute("href", "blob:dacte");
    expect(screen.getByRole("alert")).toHaveTextContent("A série é diferente.");
  });

  it("fica desativado sem chave de acesso", () => {
    render(<DacteButton record={{ ...record, key: "" }} />);
    expect(screen.getByRole("button")).toBeDisabled();
  });
});
