import { useCallback, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { listCteCorrections } from "@/lib/cte-correction.functions";
import { applyCorrection, correctionsByKey, type CteCorrection } from "@/lib/cte-correction";
import type { CteRecord } from "./cte-detail-data";
import { useAuditData } from "./AuditData";
import { useAuditSession } from "./AuditSession";

export const CORRECTIONS_QUERY_KEY = "cte-corrections";
const NONE: CteCorrection[] = [];

/**
 * Correções de dados em vigor por CT-e. `correct` aplica a correção ao registro antes da
 * auditoria. `available` fica false até o banco ter a tabela.
 */
export function useCteCorrections() {
  const { data } = useAuditData();
  const { user } = useAuditSession();
  const fetchAll = useServerFn(listCteCorrections);
  const query = useQuery({
    queryKey: [CORRECTIONS_QUERY_KEY, user?.id],
    queryFn: () => fetchAll(),
    enabled: Boolean(user) && data.roles.length > 0,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    retry: false,
  });
  const list = query.data?.corrections ?? NONE;
  const byKey = useMemo(() => correctionsByKey(list), [list]);
  const correct = useCallback(
    (record: CteRecord) => (byKey.size ? applyCorrection(record, byKey.get(record.key)) : record),
    [byKey],
  );
  return {
    available: query.data?.available ?? false,
    loading: query.isLoading,
    list,
    byKey,
    correct,
  };
}
