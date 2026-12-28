import { createServerFn } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { DiscountKind, InvoiceDiscount } from "./invoice-discount";

/**
 * Descontos e correções obtidos por fatura, gravados em `invoice_discounts` (somente inserção)
 * pela função `audit_save_invoice_discount`, pedida à Lovable (docs/pedido-banco-lovable.md,
 * item 11). Até lá, a leitura responde `available: false` e a tela não permite registrar.
 * A função do banco confere o perfil e marca como RESOLVIDO as ocorrências dos CT-es.
 */

const PAGE = 1000;
const MISSING = new Set(["42P01", "42883", "PGRST202", "PGRST205"]);
const untyped = (client: unknown) => client as SupabaseClient;
const KINDS = [
  "desconto_fatura",
  "nota_debito",
  "cte_substituto",
  "cte_anulacao",
  "outro",
] as const;
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Informe a data em que foi obtido.");
const cte = z.object({ cte_key: z.string().regex(/^\d{44}$/), amount: z.number().min(0).max(1e9) });

const discountInput = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("registrar"),
    invoice_id: z.string().uuid(),
    amount: z.number().gt(0, "Informe o valor obtido.").max(1e9),
    obtained_on: day,
    kind: z.enum(KINDS),
    document_ref: z.string().trim().max(120),
    ctes: z.array(cte).min(1, "Marque ao menos um CT-e.").max(2000),
    notes: z.string().trim().min(10, "Escreva a observação (mínimo 10 caracteres).").max(1000),
  }),
  z.object({
    action: z.literal("estornar"),
    reverses_id: z.string().uuid(),
    notes: z
      .string()
      .trim()
      .min(10, "Escreva o motivo do estorno (mínimo 10 caracteres).")
      .max(1000),
  }),
]);
export type DiscountInput = z.infer<typeof discountInput>;

export type InvoiceDiscountsResult = { available: boolean; rows: InvoiceDiscount[] };

const str = (v: unknown) => (v === null || v === undefined ? "" : String(v));

export const listInvoiceDiscounts = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<InvoiceDiscountsResult> => {
    const db = untyped(context.supabase);
    const rows: InvoiceDiscount[] = [];
    for (let from = 0; ; from += PAGE) {
      const page = await db
        .from("invoice_discounts")
        .select(
          "id, invoice_id, invoice_number, carrier_id, branch_id, action, reverses_id, amount, obtained_on, kind, document_ref, ctes, notes, created_by_email, created_at",
        )
        .order("created_at", { ascending: true })
        .order("id")
        .range(from, from + PAGE - 1);
      if (page.error) {
        if (MISSING.has(page.error.code ?? "")) return { available: false, rows: [] };
        throw new Error("Não foi possível consultar os descontos registrados.");
      }
      const data = (page.data ?? []) as Record<string, unknown>[];
      for (const r of data) {
        const ctes = z.array(cte).safeParse(
          Array.isArray(r["ctes"])
            ? (r["ctes"] as Record<string, unknown>[]).map((c) => ({
                cte_key: str(c["cte_key"]),
                amount: Number(c["amount"]),
              }))
            : [],
        );
        const kind = (KINDS as readonly string[]).includes(str(r["kind"]))
          ? (str(r["kind"]) as DiscountKind)
          : "outro";
        rows.push({
          id: str(r["id"]),
          invoice_id: r["invoice_id"] ? str(r["invoice_id"]) : null,
          invoice_number: str(r["invoice_number"]),
          carrier_id: str(r["carrier_id"]),
          branch_id: r["branch_id"] ? str(r["branch_id"]) : null,
          action: r["action"] === "estornar" ? "estornar" : "registrar",
          reverses_id: r["reverses_id"] ? str(r["reverses_id"]) : null,
          amount: Number(r["amount"]) || 0,
          obtained_on: str(r["obtained_on"]).slice(0, 10),
          kind,
          document_ref: str(r["document_ref"]),
          ctes: ctes.success ? ctes.data : [],
          notes: str(r["notes"]),
          ...(r["created_by_email"] ? { created_by_email: str(r["created_by_email"]) } : {}),
          ...(r["created_at"] ? { created_at: str(r["created_at"]) } : {}),
        });
      }
      if (data.length < PAGE) return { available: true, rows };
    }
  });

/** Registra o desconto obtido (ou estorna um registro). O banco confere o perfil. */
export const saveInvoiceDiscount = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((value: unknown) => discountInput.parse(value))
  .handler(async ({ context, data }): Promise<{ id: string }> => {
    const result = await untyped(context.supabase).rpc("audit_save_invoice_discount", {
      item: data,
    });
    if (result.error) {
      if (result.error.code === "42501")
        throw new Error("Seu perfil não pode registrar descontos.");
      if (MISSING.has(result.error.code ?? ""))
        throw new Error(
          "O registro de descontos ainda não está habilitado no banco (pedido à Lovable, item 11).",
        );
      if (result.error.code === "P0002") throw new Error("Fatura ou registro não encontrado.");
      if (result.error.code === "22023" || result.error.code === "23514")
        throw new Error("O registro não passou nas regras do banco. Confira os valores.");
      throw new Error("Não foi possível gravar o desconto.");
    }
    return { id: String(result.data ?? "") };
  });
