import { createServerFn } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { AdjustmentLimit, CteAdjustment } from "./cte-adjustment";

/**
 * Ajuste manual da auditoria e o limite dele, gravados em `cte_manual_adjustments` e
 * `audit_adjustment_limits` (somente inserção) pelas funções `audit_save_cte_adjustment` e
 * `audit_save_adjustment_limit`, criadas pela Lovable (docs/pedido-banco-lovable.md, item 8).
 * Até lá, a leitura responde `available: false` e a tela não permite ajustar. O cliente sem
 * tipos é usado só porque os tipos gerados ainda não têm essas estruturas; as regras de acesso
 * (perfil de escrita, limite vigente e checagens de valor) ficam no banco.
 */

const PAGE = 1000;
const MISSING = new Set(["42P01", "42883", "PGRST202", "PGRST205"]);
const untyped = (client: unknown) => client as SupabaseClient;
const money = z.number().min(0).max(1e9);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Informe o início da vigência.");

const componentSchema = z.object({
  name: z.string().min(1).max(120),
  calculated: money,
  adjusted: money,
});
const adjustmentFields = {
  cte_key: z.string().regex(/^\d{44}$/),
  action: z.enum(["ajuste", "desfazer"]),
  components: z.array(componentSchema).max(60),
  audited_before: money,
  audited_after: money,
  charged: money,
  reason: z.string().trim().min(10, "Escreva a justificativa (mínimo 10 caracteres).").max(1000),
};
const adjustmentInput = z
  .object(adjustmentFields)
  .refine((v) => v.action === "desfazer" || v.components.length > 0, {
    message: "Altere ao menos um componente.",
  })
  .refine((v) => v.components.every((c) => c.adjusted <= c.calculated), {
    message: "O ajuste só reduz o valor calculado.",
  })
  .refine((v) => v.action === "desfazer" || v.audited_after >= v.charged - 0.01, {
    message: "O total ajustado não pode ficar abaixo do frete cobrado.",
  });
export type AdjustmentInput = z.infer<typeof adjustmentInput>;
const adjustmentRow = z.object({
  id: z.string().min(1),
  ...adjustmentFields,
  reason: z.string(),
  created_by_email: z.string().optional(),
  created_at: z.string().optional(),
});

const limitFields = {
  max_brl: z.number().min(0).max(1e6).nullable(),
  max_pct: z.number().min(0).max(100).nullable(),
  valid_from: day,
  notes: z.string().trim().max(500),
};
const limitInput = z.object(limitFields).refine((v) => v.max_brl !== null || v.max_pct !== null, {
  message: "Informe o limite em R$, em % ou os dois.",
});
const limitRow = z.object({
  id: z.string().min(1),
  ...limitFields,
  created_at: z.string().optional(),
});

const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));

async function readAll(db: SupabaseClient, table: string, columns: string) {
  const rows: Record<string, unknown>[] = [];
  for (let from = 0; ; from += PAGE) {
    const page = await db
      .from(table)
      .select(columns)
      .order("created_at", { ascending: true })
      .order("id")
      .range(from, from + PAGE - 1);
    if (page.error) {
      if (MISSING.has(page.error.code ?? "")) return null;
      throw new Error("Não foi possível consultar os ajustes manuais.");
    }
    const data = (page.data ?? []) as unknown as Record<string, unknown>[];
    rows.push(...data);
    if (data.length < PAGE) return rows;
  }
}

export type CteAdjustmentsResult = {
  available: boolean;
  limitsAvailable: boolean;
  adjustments: CteAdjustment[];
  limits: AdjustmentLimit[];
};

export const listCteAdjustments = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<CteAdjustmentsResult> => {
    const db = untyped(context.supabase);
    const [adj, lim] = await Promise.all([
      readAll(
        db,
        "cte_manual_adjustments",
        "id, cte_key, action, components, audited_before, audited_after, charged, reason, created_by_email, created_at",
      ),
      readAll(db, "audit_adjustment_limits", "id, max_brl, max_pct, valid_from, notes, created_at"),
    ]);
    const adjustments: CteAdjustment[] = [];
    for (const r of adj ?? []) {
      const parsed = adjustmentRow.safeParse({
        ...r,
        id: String(r["id"] ?? ""),
        components: Array.isArray(r["components"])
          ? (r["components"] as Record<string, unknown>[]).map((c) => ({
              name: String(c["name"] ?? ""),
              calculated: Number(c["calculated"]),
              adjusted: Number(c["adjusted"]),
            }))
          : [],
        audited_before: Number(r["audited_before"]),
        audited_after: Number(r["audited_after"]),
        charged: Number(r["charged"]),
        reason: String(r["reason"] ?? ""),
        created_by_email: r["created_by_email"] ? String(r["created_by_email"]) : undefined,
      });
      if (parsed.success) adjustments.push(parsed.data);
    }
    const limits: AdjustmentLimit[] = [];
    for (const r of lim ?? []) {
      const parsed = limitRow.safeParse({
        ...r,
        id: String(r["id"] ?? ""),
        max_brl: num(r["max_brl"]),
        max_pct: num(r["max_pct"]),
        notes: r["notes"] ?? "",
      });
      if (parsed.success) limits.push(parsed.data);
    }
    return { available: adj !== null, limitsAvailable: lim !== null, adjustments, limits };
  });

/** Grava um ajuste (ou o desfazer). O banco confere o perfil e o limite vigente. */
export const saveCteAdjustment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((value: unknown) => adjustmentInput.parse(value))
  .handler(async ({ context, data }): Promise<{ id: string }> => {
    const result = await untyped(context.supabase).rpc("audit_save_cte_adjustment", { item: data });
    if (result.error) {
      if (result.error.code === "42501")
        throw new Error("Seu perfil não pode ajustar a auditoria.");
      if (MISSING.has(result.error.code ?? ""))
        throw new Error("A tabela de ajustes manuais ainda não foi criada no banco.");
      if (result.error.code === "22023" || result.error.code === "23514")
        throw new Error("O ajuste não passou nas regras do banco (limite ou valores).");
      throw new Error("Não foi possível gravar o ajuste.");
    }
    return { id: String(result.data ?? "") };
  });

/** Cadastra um novo limite para ajuste manual (nova vigência). */
export const saveAdjustmentLimit = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((value: unknown) => limitInput.parse(value))
  .handler(async ({ context, data }): Promise<{ id: string }> => {
    const result = await untyped(context.supabase).rpc("audit_save_adjustment_limit", {
      item: data,
    });
    if (result.error) {
      if (result.error.code === "42501")
        throw new Error("Seu perfil não pode alterar o limite de ajuste.");
      if (MISSING.has(result.error.code ?? ""))
        throw new Error("A tabela de limites de ajuste ainda não foi criada no banco.");
      throw new Error("Não foi possível cadastrar o limite.");
    }
    return { id: String(result.data ?? "") };
  });
