import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { listInvoiceDiscounts } from "@/lib/invoice-discount.functions";
import {
  activeDiscounts,
  discountedCteKeys,
  discountsByInvoice,
  type InvoiceDiscount,
} from "@/lib/invoice-discount";
import { useAuditData } from "./AuditData";
import { useAuditSession } from "./AuditSession";

export const DISCOUNTS_QUERY_KEY = "invoice-discounts";
const NONE: InvoiceDiscount[] = [];

/** Descontos/correções obtidos por fatura. `available` fica false até o banco ter a tabela. */
export function useInvoiceDiscounts() {
  const { data } = useAuditData();
  const { user } = useAuditSession();
  const fetchAll = useServerFn(listInvoiceDiscounts);
  const query = useQuery({
    queryKey: [DISCOUNTS_QUERY_KEY, user?.id],
    queryFn: () => fetchAll(),
    enabled: Boolean(user) && data.roles.length > 0,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    retry: false,
  });
  const rows = query.data?.rows ?? NONE;
  const active = useMemo(() => activeDiscounts(rows), [rows]);
  const byInvoice = useMemo(() => discountsByInvoice(rows), [rows]);
  const cteKeys = useMemo(() => discountedCteKeys(rows), [rows]);
  return {
    available: query.data?.available ?? false,
    loading: query.isLoading,
    rows,
    active,
    byInvoice,
    cteKeys,
  };
}
