import { useCallback, useSyncExternalStore } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { listCtes, type CteListResult } from "@/lib/cte-source.functions";
import type { CteListInput } from "@/lib/cte-list-schema";
import { errorMessage } from "@/lib/audit-schemas";

export type CteListState = {
  loading: boolean;
  error: string;
  result: CteListResult | null;
};

/** Dias do período inicial da Auditoria de CT-es, contando hoje. */
export const CTE_DEFAULT_DAYS = 15;

/** Últimos 15 dias corridos, incluindo hoje, no horário de Brasília (YYYY-MM-DD). */
export function defaultCtePeriod(now = new Date()): { from: string; to: string } {
  const iso = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
  const to = iso(now);
  const start = new Date(`${to}T12:00:00Z`);
  start.setUTCDate(start.getUTCDate() - (CTE_DEFAULT_DAYS - 1));
  return { from: start.toISOString().slice(0, 10), to };
}

/** Compara filtros ignorando campos vazios (para avisar que há filtros não aplicados). */
export function sameCteFilters(a: CteListInput, b: CteListInput): boolean {
  const norm = (v: CteListInput) =>
    JSON.stringify([v.from, v.to, v.search?.trim() || "", v.carrierCnpj || "", v.branchCnpj || ""]);
  return norm(a) === norm(b);
}

/**
 * Estado da pesquisa de CT-es compartilhado entre as telas: as rotas remontam a tela a cada
 * troca de aba, então o período, a busca, os filtros da relação e o último pedido aplicado
 * ficam aqui (memória do módulo + sessionStorage, que sobrevive a recarregar a página).
 * O período só muda quando o usuário altera; a consulta só roda quando um pedido é aplicado.
 */
export type CteSearchState = {
  draft: { from: string; to: string; search: string };
  /** Filtros da relação (transportadora, filial, faturas), pelo id do campo. */
  filters: Record<string, string>;
  /** Último pedido aplicado (Buscar) e um contador que força nova consulta (ex.: importação). */
  applied: CteListInput;
  nonce: number;
};

const STORAGE_KEY = "auditoria:cte-search:v1";
const listeners = new Set<() => void>();
let state: CteSearchState | null = null;

function initialState(): CteSearchState {
  const period = defaultCtePeriod();
  return { draft: { ...period, search: "" }, filters: {}, applied: { ...period }, nonce: 0 };
}

function readStored(): CteSearchState | null {
  try {
    const raw = typeof window === "undefined" ? null : window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CteSearchState>;
    if (!parsed.draft?.from || !parsed.draft.to || !parsed.applied?.from) return null;
    return {
      draft: { from: parsed.draft.from, to: parsed.draft.to, search: parsed.draft.search ?? "" },
      filters: parsed.filters ?? {},
      applied: parsed.applied,
      nonce: 0,
    };
  } catch {
    return null;
  }
}

export function getCteSearchState(): CteSearchState {
  state ??= readStored() ?? initialState();
  return state;
}

export function updateCteSearchState(change: (old: CteSearchState) => CteSearchState) {
  state = change(getCteSearchState());
  try {
    if (typeof window !== "undefined")
      window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ ...state, nonce: 0 }));
  } catch {
    // Sem sessionStorage (janela privada): o estado continua na memória enquanto a aba existir.
  }
  listeners.forEach((listener) => listener());
}

/** Só para testes: volta ao estado inicial. */
export function resetCteSearchState() {
  state = null;
  try {
    if (typeof window !== "undefined") window.sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function useCteSearchState() {
  const current = useSyncExternalStore(subscribe, getCteSearchState, getCteSearchState);
  const update = useCallback(
    (change: (old: CteSearchState) => CteSearchState) => updateCteSearchState(change),
    [],
  );
  return [current, update] as const;
}

export const cteListKey = (input: CteListInput, nonce: number) =>
  ["cte-list", input.from, input.to, input.search ?? "", input.branchCnpj ?? "", nonce] as const;

/**
 * Consulta os CT-es do pedido aplicado. O resultado fica no cache do TanStack Query pela
 * chave dos filtros aplicados: voltar à aba reaproveita o resultado sem consultar de novo.
 * Nova consulta só com novo pedido (Buscar) ou `refresh` (fim de uma importação).
 */
export function useCteList(
  applied: CteListInput,
  nonce: number,
  enabled: boolean,
): CteListState & { refresh: () => void } {
  const fetchCtes = useServerFn(listCtes);
  const client = useQueryClient();
  const query = useQuery({
    queryKey: cteListKey(applied, nonce),
    queryFn: () => fetchCtes({ data: applied }),
    enabled,
    staleTime: Infinity,
    gcTime: 60 * 60 * 1000,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
    placeholderData: (previous) => previous,
  });
  const refresh = useCallback(() => {
    void client.invalidateQueries({ queryKey: ["cte-list"] });
  }, [client]);
  return {
    loading: query.isFetching,
    error: query.error ? errorMessage(query.error) : "",
    result: query.data ?? null,
    refresh,
  };
}
