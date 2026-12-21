import { createServerFn } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { FEE_KEYS, type SavingInitiative } from "./saving";

/**
 * Iniciativas de saving (troca de transportadora, BID e negociação de reajuste) gravadas em
 * `saving_initiatives` pela função `audit_save_saving_initiative`, criadas pela Lovable
 * (docs/pedido-banco-lovable.md, item 6). Até lá, a leitura responde `available: false` e a
 * tela não permite registrar. O cliente sem tipos é usado só porque os tipos gerados ainda
 * não têm essas estruturas; as regras de acesso ficam no banco (RLS e função).
 */

const PAGE = 1000;
/** Erros de "tabela/função ainda não existe" (Postgres e PostgREST). */
const MISSING = new Set(["42P01", "42883", "PGRST202", "PGRST205"]);
const untyped = (client: unknown) => client as SupabaseClient;

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const pct = z.number().min(0).max(100).nullable();
const fields = {
  kind: z.enum(["troca", "bid", "reajuste"]),
  name: z.string().trim().min(1).max(160),
  branch_id: z.string().uuid().nullable(),
  carrier_from_id: z.string().uuid(),
  carrier_to_id: z.string().uuid(),
  requested_pct: pct,
  negotiated_pct: pct,
  scope: z.enum(["linear", "nao_linear"]).nullable(),
  fees: z
    .array(z.string().refine((k) => FEE_KEYS.includes(k)))
    .max(FEE_KEYS.length)
    .nullable(),
  start_on: day,
  projected_12m: z.number().min(-1e10).max(1e10),
  base_ctes: z.number().int().min(0),
  base_cost: z.number().min(0).max(1e11),
  notes: z.string().max(1000),
};
const rowSchema = z.object({
  id: z.string().min(1),
  ...fields,
  created_at: z.string().optional(),
});
const inputSchema = z
  .object(fields)
  .refine((v) => v.kind !== "reajuste" || v.carrier_from_id === v.carrier_to_id, {
    message: "No reajuste, a transportadora é a mesma.",
  })
  .refine(
    (v) =>
      v.kind !== "reajuste" ||
      (v.requested_pct !== null && v.negotiated_pct !== null && v.scope !== null),
    { message: "Informe o reajuste pedido, o negociado e onde ele se aplica." },
  )
  .refine((v) => v.scope !== "nao_linear" || (v.fees !== null && v.fees.length > 0), {
    message: "No reajuste não linear, marque ao menos uma taxa.",
  })
  .refine((v) => v.kind === "reajuste" || v.branch_id !== null, {
    message: "Informe a filial.",
  });

export type SavingInitiativesResult = { available: boolean; rows: SavingInitiative[] };

const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

export const listSavingInitiatives = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<SavingInitiativesResult> => {
    const db = untyped(context.supabase);
    const rows: SavingInitiative[] = [];
    for (let from = 0; ; from += PAGE) {
      const page = await db
        .from("saving_initiatives")
        .select(
          "id, kind, name, branch_id, carrier_from_id, carrier_to_id, requested_pct, negotiated_pct, scope, fees, start_on, projected_12m, base_ctes, base_cost, notes, created_at",
        )
        .order("start_on", { ascending: false })
        .order("id")
        .range(from, from + PAGE - 1);
      if (page.error) {
        if (MISSING.has(page.error.code ?? "")) return { available: false, rows: [] };
        throw new Error("Não foi possível consultar as iniciativas de saving.");
      }
      const data = (page.data ?? []) as Record<string, unknown>[];
      for (const r of data) {
        const parsed = rowSchema.safeParse({
          ...r,
          id: String(r["id"] ?? ""),
          requested_pct: num(r["requested_pct"]),
          negotiated_pct: num(r["negotiated_pct"]),
          projected_12m: Number(r["projected_12m"]),
          base_ctes: Number(r["base_ctes"]),
          base_cost: Number(r["base_cost"]),
          notes: r["notes"] ?? "",
          fees: Array.isArray(r["fees"]) ? r["fees"] : null,
        });
        if (parsed.success) rows.push(parsed.data);
      }
      if (data.length < PAGE) return { available: true, rows };
    }
  });

/** Registra uma iniciativa (perfil com permissão de escrita, checado no banco). */
export const saveSavingInitiative = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((value: unknown) => inputSchema.parse(value))
  .handler(async ({ context, data }): Promise<{ id: string }> => {
    const result = await untyped(context.supabase).rpc("audit_save_saving_initiative", {
      item: data,
    });
    if (result.error) {
      if (result.error.code === "42501")
        throw new Error("Seu perfil não pode registrar iniciativas de saving.");
      if (MISSING.has(result.error.code ?? ""))
        throw new Error("A tabela de iniciativas de saving ainda não foi criada no banco.");
      throw new Error("Não foi possível registrar a iniciativa.");
    }
    return { id: String(result.data ?? "") };
  });
