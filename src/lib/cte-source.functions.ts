import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { CteRecord } from "@/components/audit/cte-detail-data";
import { mapImportedCte } from "./cte-imported";
import { cteListSchema } from "./cte-list-schema";
import { importedCteSchema } from "./cte-xml";

/** Maior lote enviado de uma vez para gravação (a função do banco aceita até 500). */
export const CTE_IMPORT_BATCH = 500;
/** Por quanto tempo o portal guarda os CT-es importados (a limpeza é feita no banco). */
export const CTE_RETENTION_MONTHS = 6;

export type CteListResult = {
  records: CteRecord[];
  truncated: boolean;
  checkedAt: string;
};

const LIST_COLUMNS =
  "access_key,number,issued_at,cfop,carrier_name,carrier_cnpj,sender_name,sender_cnpj,sender_email,sender_city,sender_state,recipient_name,recipient_cnpj,recipient_city,recipient_state,payer_name,payer_cnpj,start_city,start_state,end_city,end_state,cargo_value,total_freight,quantities,components,invoice_keys,icms" as const;

/** Início e fim do dia no horário de Brasília (UTC-3, sem horário de verão). */
const dayStart = (d: string) => `${d}T00:00:00-03:00`;
const dayEnd = (d: string) => `${d}T23:59:59.999-03:00`;

/**
 * Lista os CT-es importados por XML (guardados por 6 meses) para a Auditoria de CT-es.
 * Exige usuário com perfil ativo; a leitura é liberada pela política do banco.
 */
export const listCtes = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((value: unknown) => cteListSchema.parse(value))
  .handler(async ({ context, data }): Promise<CteListResult> => {
    const limit = data.limit ?? 500;
    let query = context.supabase
      .from("imported_ctes")
      .select(LIST_COLUMNS)
      .gte("issued_at", dayStart(data.from))
      .lte("issued_at", dayEnd(data.to))
      .order("issued_at", { ascending: false })
      .limit(limit + 1);
    const search = data.search?.replace(/[^\p{L}\p{N} .\-/&]/gu, "").trim();
    if (search) {
      const digits = search.replace(/\D/g, "");
      const parts = [`recipient_name.ilike.%${search}%`, `carrier_name.ilike.%${search}%`];
      if (digits.length === 44)
        parts.push(`access_key.eq.${digits}`, `invoice_keys.cs.{${digits}}`);
      else if (digits && digits === search.replace(/\s/g, ""))
        parts.push(`number.eq.${digits.replace(/^0+(?=\d)/, "")}`);
      query = query.or(parts.join(","));
    }
    if (data.carrierCnpj) query = query.eq("carrier_cnpj", data.carrierCnpj);
    if (data.branchCnpj) {
      const b = data.branchCnpj;
      query = query.or(`payer_cnpj.eq.${b},recipient_cnpj.eq.${b},sender_cnpj.eq.${b}`);
    }
    const result = await query;
    if (result.error) {
      if (result.error.code === "42501")
        throw new Error("Acesso pendente de autorização do administrador.");
      throw new Error("Não foi possível consultar os CT-es importados.");
    }
    const rows = result.data ?? [];
    return {
      records: rows.slice(0, limit).map(mapImportedCte),
      truncated: rows.length > limit,
      checkedAt: new Date().toISOString(),
    };
  });

const importSchema = z.object({
  ctes: z.array(importedCteSchema).min(1).max(CTE_IMPORT_BATCH),
});

export type CteImportBatchResult = {
  inserted: number;
  updated: number;
  skippedOld: number;
  purged: number;
};

/**
 * Grava um lote de CT-es lidos dos XMLs (até 500). CT-e já importado é atualizado pela
 * chave de acesso; CT-es emitidos há mais de 6 meses são ignorados e apagados.
 */
export const importCtes = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((value: unknown) => importSchema.parse(value))
  .handler(async ({ context, data }): Promise<CteImportBatchResult> => {
    const result = await context.supabase.rpc("audit_import_ctes", {
      payload: { ctes: data.ctes },
    });
    if (result.error)
      throw new Error(
        result.error.code === "42501"
          ? "Seu perfil não possui permissão para importar CT-es."
          : "Não foi possível gravar os CT-es. Nenhum CT-e deste lote foi salvo.",
      );
    const r = (result.data ?? {}) as Record<string, unknown>;
    const n = (k: string) => (typeof r[k] === "number" ? (r[k] as number) : 0);
    return {
      inserted: n("inserted"),
      updated: n("updated"),
      skippedOld: n("skipped_old"),
      purged: n("purged"),
    };
  });

export type CteImportStatus = { total: number; lastImportedAt: string | null };

/** Quantos CT-es estão guardados e quando foi a última importação. */
export const cteImportStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<CteImportStatus> => {
    const [count, last] = await Promise.all([
      context.supabase.from("imported_ctes").select("id", { count: "exact", head: true }),
      context.supabase
        .from("imported_ctes")
        .select("updated_at")
        .order("updated_at", { ascending: false })
        .limit(1),
    ]);
    if (count.error || last.error) throw new Error("Não foi possível consultar as importações.");
    return { total: count.count ?? 0, lastImportedAt: last.data?.[0]?.updated_at ?? null };
  });
