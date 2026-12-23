import { createServerFn } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { CteRecord } from "@/components/audit/cte-detail-data";
import { mapImportedCte } from "./cte-imported";
import {
  LEGACY_OCCURRENCE_TYPES,
  OCCURRENCE_STATUSES,
  OCCURRENCE_TYPES,
  type StoredOccurrence,
} from "./audit-occurrences";

/**
 * Central de Alertas: CT-es de todo o período guardado (independente do filtro da tela de
 * CT-es) e as ocorrências gravadas em `audit_occurrences`.
 *
 * A tabela `audit_occurrences` e as funções `audit_upsert_occurrences` /
 * `audit_set_occurrence_status` são criadas pela Lovable (docs/pedido-banco-lovable.md).
 * Até lá, a leitura responde `available: false` e a tela mostra as ocorrências calculadas
 * sem permitir gravar status. O cliente sem tipos é usado só porque os tipos gerados ainda
 * não têm essas estruturas; as regras de acesso continuam no banco (RLS e funções).
 */

/** Teto de CT-es lidos para a Central (o portal guarda 6 meses). */
export const ALERT_CTE_LIMIT = 20_000;
const PAGE = 1000;

/** Erros de "tabela/função ainda não existe" (Postgres e PostgREST). */
const MISSING = new Set(["42P01", "42883", "PGRST202", "PGRST205"]);

const untyped = (client: unknown) => client as SupabaseClient;

export type AlertCtesResult = { records: CteRecord[]; truncated: boolean };

export const listAlertCtes = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<AlertCtesResult> => {
    const rows: Parameters<typeof mapImportedCte>[0][] = [];
    for (let from = 0; from < ALERT_CTE_LIMIT; from += PAGE) {
      const page = await context.supabase
        .from("imported_ctes")
        .select("*")
        .order("issued_at", { ascending: false })
        .order("access_key", { ascending: true })
        .range(from, from + PAGE - 1);
      if (page.error) {
        if (page.error.code === "42501")
          throw new Error("Acesso pendente de autorização do administrador.");
        throw new Error("Não foi possível consultar os CT-es importados.");
      }
      rows.push(...(page.data ?? []));
      if ((page.data ?? []).length < PAGE)
        return { records: rows.map(mapImportedCte), truncated: false };
    }
    return { records: rows.map(mapImportedCte), truncated: true };
  });

const statusSchema = z.enum(OCCURRENCE_STATUSES);
const typeSchema = z.enum(Object.keys(OCCURRENCE_TYPES) as [keyof typeof OCCURRENCE_TYPES]);
const occurrenceSchema = z.object({
  id: z.string().max(80),
  cte_key: z.string().regex(/^\d{44}$/),
  cte_number: z.string().max(20),
  type: typeSchema,
  carrier: z.string().max(200),
  branch: z.string().max(200),
  issued_on: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable(),
  description: z.string().max(1000),
  amount: z.number().finite().nullable(),
  status: statusSchema,
  updated_at: z.string().optional(),
});

export type OccurrencesResult = { available: boolean; rows: StoredOccurrence[] };

export const listOccurrences = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<OccurrencesResult> => {
    const db = untyped(context.supabase);
    const rows: StoredOccurrence[] = [];
    for (let from = 0; ; from += PAGE) {
      const page = await db
        .from("audit_occurrences")
        .select(
          "id, cte_key, cte_number, type, carrier, branch, issued_on, description, amount, status, updated_at",
        )
        .order("id")
        .range(from, from + PAGE - 1);
      if (page.error) {
        if (MISSING.has(page.error.code ?? "")) return { available: false, rows: [] };
        throw new Error("Não foi possível consultar as ocorrências.");
      }
      const data = (page.data ?? []) as Record<string, unknown>[];
      for (const r of data) {
        const parsed = occurrenceSchema.safeParse({
          ...r,
          amount: r["amount"] === null ? null : Number(r["amount"]),
        });
        if (parsed.success) rows.push(parsed.data);
      }
      if (data.length < PAGE) return { available: true, rows };
    }
  });

const upsertSchema = z.object({ rows: z.array(occurrenceSchema).min(1).max(5000) });

/**
 * Grava as ocorrências novas ou alteradas (upsert por id). O status de uma linha existente
 * não é alterado pelo banco: reauditar nunca reabre uma ocorrência resolvida.
 */
export const upsertOccurrences = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((value: unknown) => upsertSchema.parse(value))
  .handler(async ({ context, data }): Promise<{ saved: number }> => {
    const rows = data.rows.map(({ status: _status, updated_at: _u, ...row }) => row);
    let result = await untyped(context.supabase).rpc("audit_upsert_occurrences", { rows });
    // Enquanto o banco só aceita os tipos originais (check de `type`), grava só esses; os novos
    // (mínimo de embarque, duplicidade e agrupamento) aparecem na tela calculados na hora.
    if (result.error?.code === "23514") {
      const legacy = rows.filter((r) => LEGACY_OCCURRENCE_TYPES.includes(r.type));
      if (!legacy.length) return { saved: 0 };
      result = await untyped(context.supabase).rpc("audit_upsert_occurrences", { rows: legacy });
      if (!result.error) return { saved: legacy.length };
    }
    if (result.error) {
      if (result.error.code === "42501")
        throw new Error("Seu perfil não pode registrar ocorrências.");
      if (MISSING.has(result.error.code ?? ""))
        throw new Error("A tabela de ocorrências ainda não foi criada no banco.");
      throw new Error("Não foi possível registrar as ocorrências.");
    }
    return { saved: data.rows.length };
  });

const statusInput = z.object({ id: z.string().min(1).max(80), status: statusSchema });

/** Altera o status de uma ocorrência (perfil com permissão de escrita, checado no banco). */
export const setOccurrenceStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((value: unknown) => statusInput.parse(value))
  .handler(
    async ({ context, data }): Promise<{ id: string; status: StoredOccurrence["status"] }> => {
      const result = await untyped(context.supabase).rpc("audit_set_occurrence_status", {
        p_id: data.id,
        p_status: data.status,
      });
      if (result.error) {
        if (result.error.code === "42501")
          throw new Error("Seu perfil não pode alterar o status das ocorrências.");
        if (MISSING.has(result.error.code ?? ""))
          throw new Error("A tabela de ocorrências ainda não foi criada no banco.");
        throw new Error("Não foi possível salvar o status. Tente novamente.");
      }
      return data;
    },
  );
