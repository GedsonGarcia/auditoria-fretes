import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { RegionBar } from "./RegionBar";
import { slotKey } from "@/lib/table-regions";

const squares = [
  { id: "sq-cap", label: "PR CAPITAL · PR" },
  { id: "sq-int", label: "PR INTERIOR · PR" },
];

function renderBar(props: Partial<Parameters<typeof RegionBar>[0]> = {}) {
  const handlers = { onSelect: vi.fn(), onAdd: vi.fn(), onRemove: vi.fn(), onSave: vi.fn() };
  render(
    <RegionBar
      regions={["sq-cap", "sq-int"]}
      active="sq-cap"
      squares={squares}
      canWrite
      unsaved={[]}
      {...handlers}
      {...props}
    />,
  );
  return handlers;
}

describe("Valores por praça na mesma tabela", () => {
  it("salva os valores da praça ativa pelo botão próprio", () => {
    const { onSave } = renderBar({ unsaved: ["sq-cap"] });
    expect(screen.getByText("Valores alterados e ainda não salvos.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Salvar valores da praça PR CAPITAL/ }));
    expect(onSave).toHaveBeenCalledOnce();
  });

  it("marca as praças com valores não salvos e desabilita o botão quando já salvos", () => {
    renderBar({ unsaved: ["sq-int"] });
    expect(screen.getByRole("tab", { name: /PR INTERIOR/ })).toHaveTextContent("•");
    expect(screen.getByRole("tab", { name: /PR CAPITAL/ })).not.toHaveTextContent("•");
    expect(screen.getByRole("button", { name: /Salvar valores da praça/ })).toBeDisabled();
    expect(screen.getByText(/Valores salvos na tabela/)).toBeInTheDocument();
  });

  it("não mostra o botão em tabela sem praças com valores próprios", () => {
    renderBar({ regions: [], active: "" });
    expect(screen.queryByRole("button", { name: /Salvar valores/ })).toBeNull();
  });

  it("com praças cadastradas não cria a aba Padrão (demais localidades) automaticamente", () => {
    renderBar();
    expect(screen.getAllByRole("tab")).toHaveLength(2);
    expect(screen.queryByRole("tab", { name: /Padrão|Valores gerais/ })).toBeNull();
  });

  it("mostra os valores gerais antigos só quando a tabela ainda os tem", () => {
    renderBar({ showDefault: true });
    expect(screen.getAllByRole("tab")).toHaveLength(3);
  });

  it("considera campo vazio e linha de faixa vazia como valores iguais", () => {
    const a = slotKey({ values: { PEDÁGIO: { value: "8,3", na: false } }, bands: [] });
    const b = slotKey({
      values: { PEDÁGIO: { value: "8.3", na: false } },
      bands: [{ weight: "", value: "" }],
    });
    expect(a).toBe(b);
    expect(slotKey({ values: { PEDÁGIO: { value: "9", na: false } }, bands: [] })).not.toBe(a);
  });
});
