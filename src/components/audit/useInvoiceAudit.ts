import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { listCtesByKeys } from "@/lib/cte-source.functions";
import { auditCte, type AuditContext } from "@/lib/cte-audit";
import { errorMessage } from "@/lib/audit-schemas";
import type { CteRecord } from "./cte-detail-data";

/**
 * CT-es das faturas auditados pela tabela de frete vigente, por chave de acesso.
 * null enquanto carrega (ou desligado). Consulta só quando a lista de chaves muda.
 */
export function useInvoiceCteAudit(
  keys: string[],
  context: AuditContext,
  enabled: boolean,
  /** Correção de dados aplicada antes do cálculo (peso, cubagem, destino…). */
  correct: (record: CteRecord) => CteRecord = (r) => r,
): { byKey: Map<string, CteRecord> | null; error: string } {
  const fetchByKeys = useServerFn(listCtesByKeys);
  const sorted = useMemo(() => [...new Set(keys)].sort(), [keys]);
  const query = useQuery({
    queryKey: ["invoice-ctes", sorted.length, hashKeys(sorted)],
    queryFn: () => fetchByKeys({ data: { keys: sorted } }),
    enabled: enabled && sorted.length > 0,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
    retry: false,
  });
  const byKey = useMemo(() => {
    if (!sorted.length) return new Map<string, CteRecord>();
    if (!query.data) return null;
    return new Map(query.data.map((r) => [r.key, auditCte(correct(r), context)]));
  }, [sorted.length, query.data, context, correct]);
  return { byKey, error: query.error ? errorMessage(query.error) : "" };
}

/** Identifica a lista de chaves no cache sem guardar milhares de chaves na chave da consulta. */
function hashKeys(keys: string[]) {
  let h = 0;
  for (const key of keys) for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) | 0;
  return h.toString(36);
}
