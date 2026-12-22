import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { listPpvRules } from "@/lib/ppv.functions";
import type { PpvRule } from "@/lib/ppv";
import { useAuditData } from "./AuditData";
import { useAuditSession } from "./AuditSession";

export const PPV_QUERY_KEY = "ppv-rules";
const NONE: PpvRule[] = [];

/** PPVs cadastrados (todas as vigências). `available` fica false até o banco ter a tabela. */
export function usePpvRules() {
  const { data } = useAuditData();
  const { user } = useAuditSession();
  const fetchRules = useServerFn(listPpvRules);
  const query = useQuery({
    queryKey: [PPV_QUERY_KEY, user?.id],
    queryFn: () => fetchRules(),
    enabled: Boolean(user) && data.roles.length > 0,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
    retry: false,
  });
  return {
    rules: query.data?.rows ?? NONE,
    available: query.data?.available ?? false,
    loading: query.isLoading,
    error: query.error,
  };
}
