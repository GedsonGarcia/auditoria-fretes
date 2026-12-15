import { createFileRoute } from "@tanstack/react-router";
import { ApprovedAudit } from "@/components/audit/ApprovedAudit";

export const Route = createFileRoute("/bid")({
  head: () => ({
    meta: [
      { title: "BID de Frete | Auditoria Inteligente de Fretes · Rede ANCORA" },
      {
        name: "description",
        content:
          "BID de frete da Logística Nacional Rede ANCORA: comparativo de tabelas e propostas de transportadoras.",
      },
      { property: "og:title", content: "BID de Frete | Rede ANCORA" },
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
  return <ApprovedAudit view="bid" />;
}
