import { createFileRoute } from "@tanstack/react-router";
import { ApprovedAudit } from "@/components/audit/ApprovedAudit";

export const Route = createFileRoute("/saving")({
  head: () => ({
    meta: [
      { title: "Saving de Frete | Auditoria Inteligente de Fretes · Rede ANCORA" },
      {
        name: "description",
        content:
          "Saving de frete da Logística Nacional Rede ANCORA: economia realizada e projetada por auditoria, troca de transportadora, BID e negociação de reajuste.",
      },
      { property: "og:title", content: "Saving de Frete | Rede ANCORA" },
      {
        property: "og:description",
        content: "Auditoria Inteligente de Fretes da Logística Nacional Rede ANCORA.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Page,
});
function Page() {
  return <ApprovedAudit view="saving" />;
}
