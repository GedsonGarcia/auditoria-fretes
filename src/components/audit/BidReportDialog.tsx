import { useState } from "react";
import { createPortal } from "react-dom";
import { FileText, X } from "lucide-react";
import {
  buildBidReport,
  suggestRecommendation,
  type BidReportInput,
  type BidReportScenario,
} from "@/lib/bid-report";
import { downloadHtml, fileSlug } from "@/lib/report-html";

export type BidReportBase = Omit<
  BidReportInput,
  "recommendation" | "points" | "notes" | "references" | "options" | "startOn" | "kind" | "heading"
> & { suggestedKind: BidReportInput["kind"]; suggestedHeading: string };

const OPTIONS: Record<BidReportInput["kind"], (chosen: string) => string[]> = {
  bid: (c) => [`Aprovar ${c}`, "Manter a transportadora atual e renegociar", "Reprovar"],
  reajuste: (c) => [`Aprovar ${c}`, "Aprovar só até a contraproposta", "Reprovar e abrir BID"],
};

/**
 * Janela da aba BID que monta a análise para aprovação: o analista revisa os nomes dos
 * cenários, a escolha e o texto da recomendação, e baixa o HTML para enviar ao gestor.
 */
export function BidReportDialog({ base, onClose }: { base: BidReportBase; onClose: () => void }) {
  const [kind, setKind] = useState(base.suggestedKind);
  const [heading, setHeading] = useState(base.suggestedHeading);
  const offers = base.scenarios.filter((s) => !s.current);
  const [names, setNames] = useState<Record<string, string>>(() =>
    Object.fromEntries(base.scenarios.map((s) => [s.id, s.name])),
  );
  const [chosenId, setChosenId] = useState(
    () => (base.scenarios.find((s) => s.chosen) ?? offers[0])?.id ?? "",
  );
  const [startOn, setStartOn] = useState("");
  const [notes, setNotes] = useState("");
  const [references, setReferences] = useState("");

  const scenarios: BidReportScenario[] = base.scenarios.map((s) => ({
    ...s,
    name: names[s.id]?.trim() || s.name,
    chosen: s.id === chosenId,
  }));
  const chosenName = scenarios.find((s) => s.chosen)?.name ?? "";
  const partial = { ...base, kind, heading, scenarios, notes, references, startOn, options: [] };
  const suggestion = suggestRecommendation(partial);
  const [title, setTitle] = useState<string | null>(null);
  const [points, setPoints] = useState<string | null>(null);

  const generate = () => {
    const html = buildBidReport({
      ...partial,
      heading: heading.trim() || base.suggestedHeading,
      recommendation: (title ?? suggestion.title).trim() || suggestion.title,
      points: (points ?? suggestion.points.join("\n")).split("\n"),
      options: OPTIONS[kind](chosenName),
    });
    downloadHtml(
      `analise-${kind === "reajuste" ? "reajuste" : "bid"}-${fileSlug(heading || base.branch)}-${base.generatedAt.toISOString().slice(0, 10)}.html`,
      html,
    );
    onClose();
  };

  return createPortal(
    <div className="sav-modal" role="dialog" aria-modal="true" aria-labelledby="bid-report-title">
      <div className="panel sav-modal-box">
        <div className="panel-head">
          <div>
            <div className="panel-title" id="bid-report-title">
              Análise para aprovação
            </div>
            <div className="panel-sub">
              Gera um arquivo HTML com o comparativo deste BID para o gestor aprovar. Os valores vêm
              do cálculo da tela; aqui você só revisa os nomes e o texto.
            </div>
          </div>
          <button className="btn btn-sm" type="button" onClick={onClose} aria-label="Fechar">
            <X size={15} />
          </button>
        </div>
        <div className="panel-body">
          <div className="sav-form">
            <label className="bid-field">
              <span>Tipo de análise</span>
              <select
                value={kind}
                onChange={(e) => setKind(e.target.value as BidReportInput["kind"])}
              >
                <option value="bid">BID / troca de transportadora</option>
                <option value="reajuste">Negociação de reajuste</option>
              </select>
            </label>
            <label className="bid-field">
              <span>Início proposto (opcional)</span>
              <input type="date" value={startOn} onChange={(e) => setStartOn(e.target.value)} />
            </label>
            <label className="bid-field full">
              <span>Título</span>
              <input
                className="bid-text"
                value={heading}
                maxLength={120}
                onChange={(e) => setHeading(e.target.value)}
              />
            </label>
            {offers.map((s) => (
              <label key={s.id} className="bid-field">
                <span>Nome no relatório · {s.sub}</span>
                <input
                  className="bid-text"
                  value={names[s.id] ?? ""}
                  maxLength={40}
                  placeholder={kind === "reajuste" ? "ex.: Pedido +9%, Acordo +5%" : ""}
                  onChange={(e) => setNames((n) => ({ ...n, [s.id]: e.target.value }))}
                />
              </label>
            ))}
            <label className="bid-field full">
              <span>Cenário para aprovar</span>
              <select value={chosenId} onChange={(e) => setChosenId(e.target.value)}>
                {offers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {names[s.id]?.trim() || s.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="bid-field full">
              <span>Recomendação</span>
              <input
                className="bid-text"
                value={title ?? suggestion.title}
                maxLength={160}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
            <label className="bid-field full">
              <span>Pontos da recomendação (um por linha)</span>
              <textarea
                className="bid-text"
                rows={5}
                value={points ?? suggestion.points.join("\n")}
                onChange={(e) => setPoints(e.target.value)}
              />
            </label>
            <label className="bid-field">
              <span>Observações da negociação (opcional)</span>
              <textarea
                className="bid-text"
                rows={4}
                maxLength={2000}
                placeholder="Datas do pedido, da contraproposta e do acordo; condições combinadas"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </label>
            <label className="bid-field">
              <span>Referências de mercado (opcional)</span>
              <textarea
                className="bid-text"
                rows={4}
                maxLength={2000}
                placeholder="Ex.: último reajuste, IPCA, diesel, índice de custo do setor (com a fonte)"
                value={references}
                onChange={(e) => setReferences(e.target.value)}
              />
            </label>
          </div>
          {(title !== null || points !== null) && (
            <p className="bid-note">
              Você editou o texto da recomendação: ele não acompanha mais a troca de cenário.{" "}
              <button
                type="button"
                className="link"
                onClick={() => {
                  setTitle(null);
                  setPoints(null);
                }}
              >
                Voltar ao texto sugerido
              </button>
            </p>
          )}
        </div>
        <div className="sav-modal-foot">
          <button className="btn" type="button" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn btn-primary" type="button" onClick={generate}>
            <FileText size={15} /> Gerar análise (.html)
          </button>
        </div>
      </div>
    </div>,
    document.querySelector(".app.dash") ?? document.body,
  );
}
