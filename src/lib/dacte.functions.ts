import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { buildDacte, type DacteData, type DacteRow } from "./dacte";

/**
 * Dados do DACTE de um CT-e importado, pela chave de acesso. Só leitura, com a permissão do
 * próprio usuário (política do banco).
 */
export const getDacte = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((value: unknown) =>
    z.object({ key: z.string().regex(/^\d{44}$/, "Chave de acesso inválida.") }).parse(value),
  )
  .handler(async ({ context, data }): Promise<DacteData> => {
    const { data: row, error } = await context.supabase
      .from("imported_ctes")
      .select("*")
      .eq("access_key", data.key)
      .maybeSingle();
    if (error)
      throw new Error(
        error.code === "42501"
          ? "Acesso pendente de autorização do administrador."
          : "Não foi possível consultar os dados do CT-e.",
      );
    if (!row)
      throw new Error("Este CT-e não está mais entre os importados. Importe o XML de novo.");
    return buildDacte(row as DacteRow);
  });
