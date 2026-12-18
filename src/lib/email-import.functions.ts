import { createServerFn } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { emailImportListSchema, type EmailImportLogRow } from "./email-import";

/** Quantos e-mails a tela mostra (os mais recentes). */
export const EMAIL_IMPORT_LIST_LIMIT = 200;

export type EmailImportList =
  | { available: true; rows: EmailImportLogRow[]; truncated: boolean }
  | { available: false; rows: []; truncated: false };

/**
 * Registro das importações automáticas por e-mail, para administradores e Transportes. A
 * leitura também é restrita pela política do banco. Enquanto a tabela não existe no banco,
 * devolve `available: false` (a tela explica o que falta).
 */
export const listEmailImports = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((value: unknown) => emailImportListSchema.parse(value ?? {}))
  .handler(async ({ data, context }): Promise<EmailImportList> => {
    const permission = await context.supabase.rpc("audit_can_write");
    if (permission.error || !permission.data)
      throw new Error(
        "Somente administradores e o time de Transportes veem as importações automáticas.",
      );
    // Tabela ainda fora dos tipos gerados do banco (pedido ao Lovable, item 6).
    let query = (context.supabase as unknown as SupabaseClient)
      .from("email_imports")
      .select(
        "id,message_id,received_at,subject,sender,files,status,result,messages,created_at,finished_at",
      )
      .order("created_at", { ascending: false })
      .limit(EMAIL_IMPORT_LIST_LIMIT + 1);
    if (data.status !== "todos") query = query.eq("status", data.status);
    const result = await query;
    if (result.error) {
      if (["42P01", "PGRST205"].includes(result.error.code ?? ""))
        return { available: false, rows: [], truncated: false };
      throw new Error("Não foi possível carregar as importações automáticas.");
    }
    const rows = (result.data ?? []) as EmailImportLogRow[];
    return {
      available: true,
      rows: rows.slice(0, EMAIL_IMPORT_LIST_LIMIT),
      truncated: rows.length > EMAIL_IMPORT_LIST_LIMIT,
    };
  });
