import { describe, expect, it, vi, beforeEach } from "vitest";
import { createElement, type ReactNode } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const fetchCtes = vi.fn();
vi.mock("@tanstack/react-start", () => ({ useServerFn: () => fetchCtes }));
vi.mock("@/lib/cte-source.functions", () => ({ listCtes: {} }));

import {
  defaultCtePeriod,
  getCteSearchState,
  resetCteSearchState,
  sameCteFilters,
  updateCteSearchState,
  useCteList,
  useCteSearchState,
} from "./useCteList";
import type { CteListInput } from "@/lib/cte-list-schema";
import { carrierFilterKey, carrierFilterOptions } from "@/lib/cte-carrier-filter";

const result = { records: [], truncated: false, checkedAt: "" };
const period = { from: "2026-11-01", to: "2026-11-25" };

function wrapperWith(client: QueryClient) {
  return ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client }, children);
}

describe("Busca de CT-es com botão", () => {
  let client: QueryClient;
  beforeEach(() => {
    fetchCtes.mockReset();
    fetchCtes.mockResolvedValue(result);
    client = new QueryClient();
    resetCteSearchState();
  });

  it("começa nos últimos 15 dias corridos, incluindo hoje, no horário de Brasília", () => {
    // 02:00 UTC de 01/12 ainda é 30/11 em Brasília.
    expect(defaultCtePeriod(new Date("2026-12-01T02:00:00Z"))).toEqual({
      from: "2026-11-16",
      to: "2026-11-30",
    });
    expect(defaultCtePeriod(new Date("2026-03-05T15:00:00Z"))).toEqual({
      from: "2026-02-19",
      to: "2026-03-05",
    });
  });

  it("detecta filtros alterados e ainda não aplicados", () => {
    expect(sameCteFilters(period, { ...period, search: "  " })).toBe(true);
    expect(sameCteFilters(period, { ...period, search: "279025" })).toBe(false);
    expect(sameCteFilters(period, { ...period, branchCnpj: "19694199000123" })).toBe(false);
  });

  it("consulta só quando há um novo pedido de busca", async () => {
    const { result: state, rerender } = renderHook(
      ({ input, nonce, enabled }: { input: CteListInput; nonce: number; enabled: boolean }) =>
        useCteList(input, nonce, enabled),
      { initialProps: { input: period, nonce: 0, enabled: false }, wrapper: wrapperWith(client) },
    );
    expect(fetchCtes).not.toHaveBeenCalled();

    rerender({ input: period, nonce: 0, enabled: true });
    await waitFor(() => expect(state.current.result).toEqual(result));
    expect(fetchCtes).toHaveBeenCalledTimes(1);
    expect(fetchCtes).toHaveBeenCalledWith({ data: period });

    rerender({ input: period, nonce: 0, enabled: true });
    expect(fetchCtes).toHaveBeenCalledTimes(1);

    // Clique em Buscar com os mesmos filtros: consulta de novo.
    rerender({ input: period, nonce: 1, enabled: true });
    await waitFor(() => expect(fetchCtes).toHaveBeenCalledTimes(2));
  });

  it("ao voltar para a aba reaproveita o resultado sem consultar de novo", async () => {
    const wrapper = wrapperWith(client);
    const first = renderHook(() => useCteList(period, 0, true), { wrapper });
    await waitFor(() => expect(first.result.current.result).toEqual(result));
    first.unmount();
    const again = renderHook(() => useCteList(period, 0, true), { wrapper });
    expect(again.result.current.result).toEqual(result);
    expect(fetchCtes).toHaveBeenCalledTimes(1);
  });

  it("mostra o erro da consulta sem resultado", async () => {
    fetchCtes.mockRejectedValue(new Error("Não foi possível consultar os CT-es importados."));
    const { result: state } = renderHook(() => useCteList(period, 0, true), {
      wrapper: wrapperWith(client),
    });
    await waitFor(() =>
      expect(state.current.error).toBe("Não foi possível consultar os CT-es importados."),
    );
    expect(state.current.result).toBeNull();
    expect(state.current.loading).toBe(false);
  });

  it("guarda período, busca, filtros e pedido aplicado entre telas e no sessionStorage", () => {
    const first = renderHook(() => useCteSearchState());
    act(() =>
      first.result.current[1]((old) => ({
        ...old,
        draft: { from: "2026-10-01", to: "2026-10-31", search: "ALFA" },
        filters: { "cte-carrier": "cnpj:82110818002507" },
        applied: { from: "2026-10-01", to: "2026-10-31", search: "ALFA" },
      })),
    );
    first.unmount();
    const again = renderHook(() => useCteSearchState());
    expect(again.result.current[0].draft).toEqual({
      from: "2026-10-01",
      to: "2026-10-31",
      search: "ALFA",
    });
    expect(again.result.current[0].filters["cte-carrier"]).toBe("cnpj:82110818002507");
    expect(window.sessionStorage.getItem("auditoria:cte-search:v1")).toContain("2026-10-01");
  });

  it("o período não muda sozinho: só quando o usuário altera", () => {
    const before = getCteSearchState().draft;
    updateCteSearchState((old) => ({ ...old, filters: { "cte-branch": "x" } }));
    expect(getCteSearchState().draft).toEqual(before);
  });
});

describe("Filtro de transportadoras pelos CT-es consultados", () => {
  const records = [
    { carrier: "ALFA TRANSPORTES EIRELI", source: { carrierCnpj: "82110818002507" } },
    { carrier: "Alfa Transportes Ltda", source: { carrierCnpj: "82.110.818/0025-07" } },
    { carrier: "ZENIRA TRANSPORTES", source: { carrierCnpj: "26103312000114" } },
    { carrier: "Sem Cnpj Transp", source: { carrierCnpj: "" } },
  ];

  it("lista todas as transportadoras do resultado, uma por CNPJ, mesmo sem cadastro", () => {
    const options = carrierFilterOptions(records);
    expect(options.map((o) => o.value)).toEqual([
      "cnpj:82110818002507",
      "nome:SEM CNPJ TRANSP",
      "cnpj:26103312000114",
    ]);
    expect(options[0]?.label).toBe("ALFA TRANSPORTES EIRELI · 82.110.818/0025-07");
  });

  it("filtra os CT-es pela transportadora escolhida", () => {
    const chosen = "cnpj:82110818002507";
    expect(records.filter((r) => carrierFilterKey(r) === chosen)).toHaveLength(2);
  });
});
