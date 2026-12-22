import { createServerFn } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { ALL_UFS, UFS, type PpvRule } from "./ppv";

/**
 * PPV por filial e UF de destino, gravado em `ppv_rules` (somente inserção) pela função
 * `audit_save_ppv_rule`, criadas pela Lovable (docs/pedido-banco-lovable.md, item 7). Até lá,
 * a leitura responde `available: false` e Configurações não permite cadastrar. O cliente sem
 * tipos é usado só porque os tipos gerados ainda não têm essas estruturas; as regras de acesso
 * ficam no banco (RLS e função).
 */

const PAGE = 1000;
/** Erros de "tabela/função ainda não existe" (Postgres e PostgREST). */
const MISSING = new Set(["42P01", "42883", "PGRST202", "PGRST205"]);
const untyped = (client: unknown) => client as SupabaseClient;

const fields = {
  branch_id: z.string().uuid(),
  dest_uf: z.string().refine((v) => v === ALL_UFS || UFS.includes(v), "UF de destino inválida."),
  max_pct: z.number().gt(0, "O PPV deve ser maior que zero.").max(100),
  valid_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Informe o início da vigência."),
  notes: z.string().trim().max(500),
};
const rowSchema = z.object({
  id: z.string().min(1),
  ...fields,
  created_at: z.string().optional(),
});

export type PpvRulesResult = { available: boolean; rows: PpvRule[] };

export const listPpvRules = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<PpvRulesResult> => {
    const db = untyped(context.supabase);
    const rows: PpvRule[] = [];
    for (let from = 0; ; from += PAGE) {
      const page = await db
        .from("ppv_rules")
        .select("id, branch_id, dest_uf, max_pct, valid_from, notes, created_at")
        .order("valid_from", { ascending: false })
        .order("id")
        .range(from, from + PAGE - 1);
      if (page.error) {
        if (MISSING.has(page.error.code ?? "")) return { available: false, rows: [] };
        throw new Error("Não foi possível consultar os PPVs.");
      }
      const data = (page.data ?? []) as Record<string, unknown>[];
      for (const r of data) {
        const parsed = rowSchema.safeParse({
          ...r,
          id: String(r["id"] ?? ""),
          max_pct: Number(r["max_pct"]),
          notes: r["notes"] ?? "",
        });
        if (parsed.success) rows.push(parsed.data);
      }
      if (data.length < PAGE) return { available: true, rows };
    }
  });

/** Cadastra um PPV (nova vigência). Perfil com permissão de escrita, checado no banco. */
export const savePpvRule = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((value: unknown) => z.object(fields).parse(value))
  .handler(async ({ context, data }): Promise<{ id: string }> => {
    const result = await untyped(context.supabase).rpc("audit_save_ppv_rule", { item: data });
    if (result.error) {
      if (result.error.code === "42501") throw new Error("Seu perfil não pode cadastrar PPV.");
      if (MISSING.has(result.error.code ?? ""))
        throw new Error("A tabela de PPV ainda não foi criada no banco.");
      throw new Error("Não foi possível cadastrar o PPV.");
    }
    return { id: String(result.data ?? "") };
  });
