import { createServerFn } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { CorrectionFields, CteCorrection } from "./cte-correction";

/**
 * Correções dos dados de entrada da auditoria (peso, cubagem, destino…), gravadas em
 * `cte_data_corrections` (somente inserção) pela função `audit_save_cte_correction`, pedida à
 * Lovable (docs/pedido-banco-lovable.md, item 12). Até lá, a leitura responde
 * `available: false` e a tela não permite corrigir. As regras de acesso ficam no banco.
 */

const PAGE = 1000;
const MISSING = new Set(["42P01", "42883", "PGRST202", "PGRST205"]);
const untyped = (client: unknown) => client as SupabaseClient;
const fee = z.enum(["aplica", "nao_aplica"]);
const qty = z.number().min(0).max(1e7);

export const correctionFieldsSchema = z
  .object({
    real_weight_kg: z.number().gt(0).max(1e7).optional(),
    cubic_meters: qty.optional(),
    cubed_weight_kg: qty.optional(),
    merchandise_value: z.number().min(0).max(1e10).optional(),
    recipient_cep: z
      .string()
      .regex(/^\d{8}$/)
      .optional(),
    destination_city: z.string().trim().min(1).max(120).optional(),
    destination_state: z
      .string()
      .regex(/^[A-Z]{2}$/)
      .optional(),
    tde: fee.optional(),
    tda: fee.optional(),
    trt: fee.optional(),
  })
  .strict();

const correctionInput = z
  .object({
    cte_key: z.string().regex(/^\d{44}$/),
    action: z.enum(["corrigir", "desfazer"]),
    fields: correctionFieldsSchema,
    original: z.record(z.union([z.number(), z.string().max(200)])),
    reason: z.string().trim().min(10, "Escreva a justificativa (mínimo 10 caracteres).").max(1000),
  })
  .refine((v) => v.action === "desfazer" || Object.keys(v.fields).length > 0, {
    message: "Corrija ao menos um dado.",
  });
export type CorrectionInput = z.infer<typeof correctionInput>;

/** Remove as chaves sem valor (o tipo não aceita `undefined` explícito). */
const clean = (o: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as CorrectionFields;

export type CteCorrectionsResult = { available: boolean; corrections: CteCorrection[] };

export const listCteCorrections = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<CteCorrectionsResult> => {
    const db = untyped(context.supabase);
    const corrections: CteCorrection[] = [];
    for (let from = 0; ; from += PAGE) {
      const page = await db
        .from("cte_data_corrections")
        .select("id, cte_key, action, fields, original, reason, created_by_email, created_at")
        .order("created_at", { ascending: true })
        .order("id")
        .range(from, from + PAGE - 1);
      if (page.error) {
        if (MISSING.has(page.error.code ?? "")) return { available: false, corrections: [] };
        throw new Error("Não foi possível consultar as correções de dados.");
      }
      const rows = (page.data ?? []) as Record<string, unknown>[];
      for (const r of rows) {
        const fields = correctionFieldsSchema.safeParse(r["fields"] ?? {});
        const original = correctionFieldsSchema
          .strip()
          .partial()
          .safeParse(r["original"] ?? {});
        const action = r["action"] === "desfazer" ? "desfazer" : "corrigir";
        if (!fields.success || typeof r["cte_key"] !== "string") continue;
        corrections.push({
          id: String(r["id"] ?? ""),
          cte_key: r["cte_key"],
          action,
          fields: clean(fields.data),
          original: original.success ? clean(original.data) : {},
          reason: String(r["reason"] ?? ""),
          ...(r["created_by_email"] ? { created_by_email: String(r["created_by_email"]) } : {}),
          ...(r["created_at"] ? { created_at: String(r["created_at"]) } : {}),
        });
      }
      if (rows.length < PAGE) return { available: true, corrections };
    }
  });

/** Grava uma correção (ou o desfazer). O banco confere o perfil e os campos. */
export const saveCteCorrection = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((value: unknown) => correctionInput.parse(value))
  .handler(async ({ context, data }): Promise<{ id: string }> => {
    const result = await untyped(context.supabase).rpc("audit_save_cte_correction", {
      item: data,
    });
    if (result.error) {
      if (result.error.code === "42501")
        throw new Error("Seu perfil não pode corrigir dados da auditoria.");
      if (MISSING.has(result.error.code ?? ""))
        throw new Error(
          "A correção de dados ainda não está habilitada no banco (pedido à Lovable, item 12).",
        );
      if (result.error.code === "22023" || result.error.code === "23514")
        throw new Error("A correção não passou nas regras do banco. Confira os valores.");
      throw new Error("Não foi possível gravar a correção.");
    }
    return { id: String(result.data ?? "") };
  });
