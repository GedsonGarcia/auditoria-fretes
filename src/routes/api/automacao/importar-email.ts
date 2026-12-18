import { createFileRoute } from "@tanstack/react-router";

/**
 * Entrada da rotina diária que lê a pasta "Faturas" do Outlook: um e-mail por chamada, com os
 * XMLs de CT-e, as planilhas e as faturas lidas dos PDFs. Protegida pelo secret
 * EMAIL_IMPORT_TOKEN (Authorization: Bearer). Contrato em docs/importacao-email.md.
 */
export const Route = createFileRoute("/api/automacao/importar-email")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const [{ handleEmailImportRequest }, { serverXmlParser }, { supabaseAdmin }] =
          await Promise.all([
            import("@/lib/email-import.server"),
            import("@/lib/cte-xml.server"),
            import("@/integrations/supabase/client.server"),
          ]);
        return handleEmailImportRequest(request, {
          secret: process.env["EMAIL_IMPORT_TOKEN"],
          supabase: () => supabaseAdmin,
          parser: serverXmlParser,
        });
      },
    },
  },
});
