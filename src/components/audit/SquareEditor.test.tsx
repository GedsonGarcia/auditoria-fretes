import { describe, expect, it, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { SquareEditor } from "./SquareEditor";

const C1 = "11111111-1111-4111-8111-111111111111";
const C2 = "22222222-2222-4222-8222-222222222222";
const S1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const S2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const S3 = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

const updateSquare = vi.fn(async (_value: unknown) => {});
const data = {
  carriers: [
    { id: C1, legal_name: "Transp Um", display_name: "UM", active: true },
    { id: C2, legal_name: "Transp Dois", display_name: "DOIS", active: true },
  ],
  squares: [
    { id: S1, name: "Grande Vitória", state: "ES", carrier_id: C1 },
    { id: S2, name: "Norte", state: "ES", carrier_id: C1 },
    { id: S3, name: "Outra", state: "ES", carrier_id: C2 },
  ],
  localities: [
    { square_id: S1, name: "Vitória" },
    { square_id: S1, name: "Serra" },
    { square_id: S2, name: "Linhares" },
    { square_id: S3, name: "Cachoeiro" },
  ],
  versions: [],
};
vi.mock("./AuditData", () => ({
  useAuditData: () => ({
    data,
    canWrite: true,
    saveSquare: vi.fn(),
    updateSquare,
    deleteSquare: vi.fn(),
  }),
}));

beforeEach(() => updateSquare.mockClear());

describe("Guia Praças da tabela de frete", () => {
  it("mostra só as praças da transportadora da tabela, as da tabela primeiro", () => {
    render(<SquareEditor carrierId={C1} tableSquareIds={[S2]} />);
    const names = screen.getAllByRole("row").map((r) => r.textContent ?? "");
    expect(names.some((t) => t.includes("Outra"))).toBe(false);
    expect(names[1]).toContain("Norte");
    expect(names[1]).toContain("Nesta tabela");
    fireEvent.click(screen.getByLabelText("Mostrar praças de outras transportadoras"));
    expect(screen.getByText("Outra")).toBeTruthy();
  });

  it("inclui localidades na praça em edição e só grava ao salvar, mantendo as atuais", async () => {
    render(<SquareEditor carrierId={C1} />);
    fireEvent.click(screen.getAllByRole("button", { name: /Editar/ })[0]!);
    expect(screen.getByText("Localidades da praça (2)")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Localidades para incluir"), {
      target: { value: "Cariacica\nserra\nViana" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Incluir na lista/ }));
    expect(screen.getByText("Localidades da praça (4)")).toBeTruthy();
    expect(updateSquare).not.toHaveBeenCalled();
    // O botão de salvar continua na tela depois de incluir.
    fireEvent.click(screen.getByLabelText("Remover Vitória"));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Salvar edição/ }));
    });
    expect(updateSquare).toHaveBeenCalledWith({
      id: S1,
      name: "Grande Vitória",
      state: "ES",
      carrier_id: C1,
      localities: ["Serra", "Cariacica", "Viana"],
    });
    expect(screen.getByRole("status").textContent).toContain("2 incluída(s), 1 removida(s)");
  });

  it("sem mudar as localidades, salva só os dados da praça", async () => {
    render(<SquareEditor />);
    fireEvent.click(screen.getAllByRole("button", { name: /Editar/ })[0]!);
    fireEvent.change(screen.getByLabelText("Nome da praça *"), { target: { value: "GV" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Salvar edição/ }));
    });
    expect(updateSquare).toHaveBeenCalledWith({
      id: S1,
      name: "GV",
      state: "ES",
      carrier_id: C1,
    });
  });
});
