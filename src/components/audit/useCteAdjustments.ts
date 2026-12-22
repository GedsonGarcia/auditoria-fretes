import { useCallback, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { listCteAdjustments } from "@/lib/cte-adjustment.functions";
import {
  adjustmentsByKey,
  applyAdjustment,
  currentLimit,
  type AdjustmentLimit,
  type CteAdjustment,
} from "@/lib/cte-adjustment";
import type { CteRecord } from "./cte-detail-data";
import { useAuditData } from "./AuditData";
import { useAuditSession } from "./AuditSession";

export const ADJUSTMENTS_QUERY_KEY = "cte-adjustments";
const NO_ADJ: CteAdjustment[] = [];
const NO_LIMITS: AdjustmentLimit[] = [];
const todayBr = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });

/** Ajustes manuais em vigor e o limite atual. `available` fica false até o banco ter as tabelas. */
export function useCteAdjustments() {
  const { data } = useAuditData();
  const { user } = useAuditSession();
  const fetchAll = useServerFn(listCteAdjustments);
  const query = useQuery({
    queryKey: [ADJUSTMENTS_QUERY_KEY, user?.id],
    queryFn: () => fetchAll(),
    enabled: Boolean(user) && data.roles.length > 0,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    retry: false,
  });
  const adjustments = query.data?.adjustments ?? NO_ADJ;
  const limits = query.data?.limits ?? NO_LIMITS;
  const byKey = useMemo(() => adjustmentsByKey(adjustments), [adjustments]);
  const apply = useCallback(
    (record: CteRecord) => (byKey.size ? applyAdjustment(record, byKey.get(record.key)) : record),
    [byKey],
  );
  return {
    available: query.data?.available ?? false,
    limitsAvailable: query.data?.limitsAvailable ?? false,
    loading: query.isLoading,
    limits,
    limit: currentLimit(limits, todayBr()),
    byKey,
    apply,
  };
}
