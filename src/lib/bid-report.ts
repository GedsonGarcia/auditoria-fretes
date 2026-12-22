import type { CteRecord } from "@/components/audit/cte-detail-data";
import { tariffRoute, type AuditContext } from "./cte-audit";
import { leadTimeFor, type LeadTimeEntry } from "./lead-times";
import {
  brl,
  brl2,
  card,
  costClass,
  CURRENT_COLOR,
  dateBr,
  decision,
  esc,
  hbars,
  kpi,
  legend,
  mil,
  monthBr,
  monthLines,
  n0,
  n1,
  n2,
  page,
  pct,
  scenarioTable,
  signed,
  verdict,
} from "./report-html";

/**
 * Análise para aprovação gerada na aba BID: compara o que é pago hoje com cada proposta (ou
 * cada condição de reajuste) e com a decisão de alocação, sobre os mesmos CT-es do cenário.
 * Todos os custos vêm do motor da auditoria; o relatório só organiza e projeta.
 */

/** Prazo de entrega do CT-e pela lista de prazos da tabela (dias úteis). */
export function cteLeadTime(
  record: CteRecord,
  list: LeadTimeEntry[],
  ctx: Pick<AuditContext, "branches">,
): number | null {
  if (!record.source || !list.length) return null;
  const route = tariffRoute(ctx, record.source);
  const cep = route.leg === "saída" ? (record.source.recipientCep ?? null) : null;
  return leadTimeFor(list, { ...route.place, cep })?.days ?? null;
}

export type LeadStats = {
  /** Prazo médio ponderado pelos CT-es com prazo conhecido. */
  avg: number;
  known: number;
  /** CT-es comparáveis com o prazo atual (os dois conhecidos) e o resultado da comparação. */
  compared: number;
  better: number;
  equal: number;
  worse: number;
};

/** Resumo dos prazos de um cenário frente aos prazos atuais, CT-e a CT-e. */
export function leadStats(current: (number | null)[], days: (number | null)[]): LeadStats | null {
  let sum = 0;
  let known = 0;
  let compared = 0;
  let better = 0;
  let equal = 0;
  let worse = 0;
  days.forEach((d, i) => {
    if (d === null) return;
    sum += d;
    known++;
    const c = current[i];
    if (c === null || c === undefined) return;
    compared++;
    if (d < c) better++;
    else if (d > c) worse++;
    else equal++;
  });
  return known ? { avg: sum / known, known, compared, better, equal, worse } : null;
}

export type BidReportScenario = {
  id: string;
  name: string;
  sub: string;
  color: string;
  /** Hachura/tracejado como segunda marca (participantes 4 a 6, que repetem os tons). */
  hatch?: boolean;
  /** Total comparável no período: custo onde a tabela atende + pago hoje onde não atende. */
  cost: number;
  /** CT-es atendidos pela tabela. */
  covered: number;
  current?: boolean;
  /** Cenário escolhido para aprovação. */
  chosen?: boolean;
  lead: LeadStats | null;
  /** Origem do prazo: tabela de prazos (guia 8), atual ou sem tabela. */
  leadSource?: string;
};
export type BidReportLane = {
  label: string;
  ctes: number;
  nf: number;
  cells: Record<string, { cost: number | null; lead: number | null }>;
  /** Nome do cenário que fica com a rota na decisão. */
  chosen: string;
};
export type BidReportInput = {
  kind: "bid" | "reajuste";
  heading: string;
  branch: string;
  from: string;
  to: string;
  months: number;
  generatedAt: Date;
  ctes: number;
  nf: number;
  kg: number;
  laneLabel: string;
  scenarios: BidReportScenario[];
  lanes: BidReportLane[];
  history: { month: string; paid: number }[];
  rounds: { label: string; totals: Record<string, number> }[];
  recommendation: string;
  points: string[];
  notes: string;
  references: string;
  allocation: string;
  options: string[];
  startOn: string;
};

/** Indicadores de um cenário frente ao que é pago hoje. */
export function scenarioIndicators(
  s: Pick<BidReportScenario, "cost">,
  base: { paid: number; nf: number; kg: number; ctes: number; months: number },
) {
  const delta = s.cost - base.paid;
  return {
    delta,
    deltaPct: base.paid ? delta / base.paid : 0,
    pctFrete: base.nf ? s.cost / base.nf : 0,
    perKg: base.kg ? s.cost / base.kg : 0,
    perCte: base.ctes ? s.cost / base.ctes : 0,
    monthly: delta / base.months,
    year: (delta * 12) / base.months,
    yearCost: (s.cost * 12) / base.months,
  };
}

const fmtDays = (v: number) => n1(v).replace(/,0$/, "");

/** Texto sugerido para a recomendação (editável antes de gerar). */
export function suggestRecommendation(input: Omit<BidReportInput, "recommendation" | "points">) {
  const current = input.scenarios.find((s) => s.current)!;
  const chosen = input.scenarios.find((s) => s.chosen) ?? input.scenarios[1]!;
  const base = {
    paid: current.cost,
    nf: input.nf,
    kg: input.kg,
    ctes: input.ctes,
    months: input.months,
  };
  const ic = scenarioIndicators(current, base);
  const i = scenarioIndicators(chosen, base);
  const up = i.delta > 0;
  const others = input.scenarios.filter((s) => !s.current && s !== chosen);
  const worst = others.reduce<BidReportScenario | null>(
    (w, s) => (!w || s.cost > w.cost ? s : w),
    null,
  );
  const title =
    input.kind === "reajuste"
      ? `Recomendação: aprovar ${chosen.name}`
      : `Recomendação: aprovar ${chosen.name}`;
  const points = [
    `${up ? "Aumento" : "Redução"} de ${pct(Math.abs(i.deltaPct))} no custo de frete: ${brl(Math.abs(i.monthly))} por mês e ${brl(Math.abs(i.year))} em 12 meses.`,
    `O frete sobre o valor das notas ${up ? "sobe" : "cai"} de ${pct(ic.pctFrete, 2)} para ${pct(i.pctFrete, 2)}.`,
  ];
  if (worst && worst.cost > chosen.cost)
    points.push(
      `Frente a ${worst.name}, a escolha evita ${brl(((worst.cost - chosen.cost) * 12) / input.months)} em 12 meses.`,
    );
  if (chosen.lead && current.lead)
    points.push(
      `Prazo médio de ${fmtDays(current.lead.avg)} para ${fmtDays(chosen.lead.avg)} dias úteis; ${pct(chosen.lead.compared ? chosen.lead.worse / chosen.lead.compared : 0, 0)} dos CT-es com prazo maior.`,
    );
  return { title, points };
}

/** HTML completo da análise para aprovação. */
export function buildBidReport(input: BidReportInput): string {
  const current = input.scenarios.find((s) => s.current)!;
  const offers = input.scenarios.filter((s) => !s.current);
  const chosen = input.scenarios.find((s) => s.chosen) ?? offers[0] ?? current;
  const base = {
    paid: current.cost,
    nf: input.nf,
    kg: input.kg,
    ctes: input.ctes,
    months: input.months,
  };
  const ind = new Map(input.scenarios.map((s) => [s, scenarioIndicators(s, base)]));
  const ic = ind.get(current)!;
  const io = ind.get(chosen)!;
  const up = io.delta > 0.005;
  const word = up ? "Aumento" : "Economia";
  const anyLead = input.scenarios.some((s) => s.lead);
  const worst = offers.reduce<BidReportScenario | null>(
    (w, s) => (s !== chosen && (!w || s.cost > w.cost) ? s : w),
    null,
  );
  const periodText = `${dateBr(input.from)} a ${dateBr(input.to)}`;
  const deltaCell = (v: number, f: (n: number) => string) =>
    `<span class="${costClass(v)}">${signed(v, f)}</span>`;
  // Nos indicadores com rótulo "Economia"/"Redução", o valor aparece sem sinal.
  const kpiCell = (v: number, f: (n: number) => string) =>
    up ? deltaCell(v, f) : `<span class="bom">${f(Math.abs(v))}</span>`;

  const kpis = [
    kpi(
      `${up ? "Aumento" : "Redução"} no período analisado`,
      kpiCell(io.delta, mil),
      `se ${esc(chosen.name)} valesse em ${periodText} · ${signed(io.deltaPct, (v) => pct(v))}`,
      up ? "#668A9E" : "#3DAE2B",
    ),
    kpi(
      `${word} prevista por mês`,
      kpiCell(io.monthly, brl),
      offers
        .filter((s) => s !== chosen)
        .map(
          (s) =>
            `${esc(s.name)} ${up ? signed(ind.get(s)!.monthly, brl) : brl(-ind.get(s)!.monthly)}`,
        )
        .join(" · ") || "frente ao pago hoje",
      up ? "#668A9E" : "#3DAE2B",
    ),
    kpi(
      `${word} em 12 meses`,
      kpiCell(io.year, mil),
      `custo anual ${mil(ic.yearCost)} → ${mil(io.yearCost)}`,
      "#003A5D",
    ),
    kpi(
      "% de frete sobre as notas",
      pct(io.pctFrete, 2),
      `hoje ${pct(ic.pctFrete, 2)}${offers
        .filter((s) => s !== chosen)
        .map((s) => ` · ${esc(s.name)} ${pct(ind.get(s)!.pctFrete, 2)}`)
        .join("")}`,
      "#003A5D",
    ),
    anyLead && chosen.lead
      ? kpi(
          "Prazo médio de entrega",
          `${fmtDays(chosen.lead.avg)} dias`,
          `${current.lead ? `hoje ${fmtDays(current.lead.avg)} · ` : ""}${chosen.lead.compared ? `${pct(chosen.lead.worse / chosen.lead.compared, 0)} dos CT-es com prazo maior` : "dias úteis"}`,
          "#003A5D",
        )
      : worst && worst.cost > chosen.cost
        ? kpi(
            "Evitado frente à maior proposta",
            `<span class="bom">${mil(((worst.cost - chosen.cost) * 12) / input.months)}</span>`,
            `12 meses · ${esc(worst.name)}`,
            "#3DAE2B",
          )
        : kpi(
            "CT-es atendidos",
            pct(input.ctes ? chosen.covered / input.ctes : 0, 0),
            `${n0(chosen.covered)} de ${n0(input.ctes)} pela tabela`,
            "#003A5D",
          ),
  ].join("");

  const rows: Parameters<typeof scenarioTable<BidReportScenario>>[1] = [
    { group: `Período analisado (${periodText})` },
    { label: "Custo de frete no período", cell: (s) => brl(s.cost) },
    {
      label: "Variação no período (− redução, + aumento)",
      strong: true,
      cell: (s) => (s.current ? "—" : deltaCell(ind.get(s)!.delta, brl)),
    },
    {
      label: "Variação sobre o pago hoje",
      cell: (s) => (s.current ? "—" : deltaCell(ind.get(s)!.deltaPct, (v) => pct(v))),
    },
    { group: "Indicadores de frete" },
    {
      label: "% de frete sobre o valor das notas",
      strong: true,
      cell: (s) => pct(ind.get(s)!.pctFrete, 2),
    },
    { label: "Custo por kg", cell: (s) => brl2(ind.get(s)!.perKg) },
    { label: "Frete médio por CT-e", cell: (s) => brl2(ind.get(s)!.perCte) },
    {
      label: "CT-es atendidos pela tabela",
      cell: (s) =>
        s.current ? n0(input.ctes) : `${pct(input.ctes ? s.covered / input.ctes : 0, 0)}`,
    },
    { group: "Projeção" },
    {
      label: "Variação por mês",
      strong: true,
      cell: (s) => (s.current ? "—" : deltaCell(ind.get(s)!.monthly, brl)),
    },
    {
      label: "Variação em 12 meses",
      strong: true,
      cell: (s) => (s.current ? "—" : deltaCell(ind.get(s)!.year, brl)),
    },
    { label: "Custo anual projetado", cell: (s) => brl(ind.get(s)!.yearCost) },
  ];
  if (anyLead)
    rows.push(
      { group: "Prazo de entrega (dias úteis)" },
      {
        label: "Prazo médio ponderado",
        strong: true,
        cell: (s) => (s.lead ? fmtDays(s.lead.avg) : "não informado"),
      },
      {
        label: "CT-es com prazo menor / igual / maior",
        cell: (s) =>
          s.current || !s.lead?.compared
            ? "—"
            : `${pct(s.lead.better / s.lead.compared, 0)} / ${pct(s.lead.equal / s.lead.compared, 0)} / <span class="${s.lead.worse ? "ruim" : ""}">${pct(s.lead.worse / s.lead.compared, 0)}</span>`,
      },
      { label: "Origem do prazo", cell: (s) => esc(s.leadSource ?? "—") },
    );

  const lastMonth = input.history.at(-1)?.month ?? input.to.slice(0, 7);
  const future = Array.from({ length: 12 }, (_, k) => {
    const [y, m] = lastMonth.split("-").map(Number) as [number, number];
    const d = new Date(Date.UTC(y, m + k, 1));
    return monthBr(d.toISOString().slice(0, 7));
  });

  const laneCols = offers;
  const laneTable = `<div class="tw"><table><thead><tr><th rowspan="2">${esc(input.laneLabel)}</th><th class="r" rowspan="2">CT-es</th><th class="c" colspan="${laneCols.length + 1}" style="border-bottom:1px solid var(--borda)">% de frete sobre as notas</th>${anyLead ? `<th class="c" colspan="${laneCols.length + 1}" style="border-bottom:1px solid var(--borda)">Prazo (dias úteis)</th>` : ""}<th class="r" rowspan="2">${esc(chosen.name)} × hoje<span class="sub">12 meses</span></th><th rowspan="2">Decisão</th></tr>
<tr><th class="r">Hoje</th>${laneCols.map((s) => `<th class="r">${esc(s.name)}</th>`).join("")}${anyLead ? `<th class="c">Hoje</th>${laneCols.map((s) => `<th class="c">${esc(s.name)}</th>`).join("")}` : ""}</tr></thead>
<tbody>${input.lanes
    .map((l) => {
      const cur = l.cells[current.id]!;
      const p = (s: BidReportScenario) => {
        const c = l.cells[s.id]?.cost;
        return c === null || c === undefined || !l.nf ? "sem cobertura" : pct(c / l.nf, 2);
      };
      const lead = (s: BidReportScenario) => {
        const d = l.cells[s.id]?.lead;
        if (d === null || d === undefined) return "—";
        const diff = cur.lead === null ? 0 : Math.round((d - cur.lead) * 10) / 10;
        return `${fmtDays(d)}${diff ? ` <span class="tag ${diff > 0 ? "ruim" : "bom"}">${signed(diff, fmtDays)}</span>` : ""}`;
      };
      const cc = l.cells[chosen.id]?.cost;
      const diff =
        cc === null || cc === undefined ? null : ((cc - (cur.cost ?? 0)) * 12) / input.months;
      return `<tr><td><b>${esc(l.label)}</b></td><td class="r">${n0(l.ctes)}</td><td class="r">${p(current)}</td>${laneCols.map((s) => `<td class="r">${s === chosen ? `<b>${p(s)}</b>` : p(s)}</td>`).join("")}${anyLead ? `<td class="c">${cur.lead === null ? "—" : fmtDays(cur.lead)}</td>${laneCols.map((s) => `<td class="c">${lead(s)}</td>`).join("")}` : ""}<td class="r">${diff === null ? "—" : `<span class="${costClass(diff)}">${signed(diff, brl)}</span>`}</td><td>${esc(l.chosen)}</td></tr>`;
    })
    .join("")}</tbody>
<tfoot><tr><td>Total</td><td class="r">${n0(input.ctes)}</td><td class="r">${pct(ic.pctFrete, 2)}</td>${laneCols.map((s) => `<td class="r">${pct(ind.get(s)!.pctFrete, 2)}</td>`).join("")}${anyLead ? `<td class="c">${current.lead ? fmtDays(current.lead.avg) : "—"}</td>${laneCols.map((s) => `<td class="c">${s.lead ? fmtDays(s.lead.avg) : "—"}</td>`).join("")}` : ""}<td class="r ${costClass(io.year)}">${signed(io.year, brl)}</td><td></td></tr></tfoot></table></div>`;

  const leadCard = anyLead
    ? card(
        "Prazo de entrega × hoje",
        "Fatia dos CT-es com prazo menor, igual ou maior que o atual (onde os dois prazos são conhecidos)",
        `${legend([
          { name: "Prazo menor", color: "#3DAE2B" },
          { name: "Igual", color: "#CCD8DF" },
          { name: "Prazo maior", color: "#CE0E2D" },
        ])}<div class="dist">${
          offers
            .filter((s) => s.lead?.compared)
            .map((s) => {
              const l = s.lead!;
              const f = (v: number) => (v / l.compared) * 100;
              return `<div class="dist-l"><span><b>${esc(s.name)}</b><span class="sub">média ${fmtDays(l.avg)} dias · ${n0(l.compared)} CT-es comparados</span></span><div class="barra100"><i style="width:${f(l.better)}%;background:#3DAE2B" title="menor"></i><i style="width:${f(l.equal)}%;background:#CCD8DF" title="igual"></i><i style="width:${f(l.worse)}%;background:#CE0E2D" title="maior"></i></div></div>`;
            })
            .join("") || `<p class="vazio">Sem prazos para comparar com os atuais.</p>`
        }</div>`,
      )
    : "";

  const roundsCard = input.rounds.length
    ? card(
        "Rodadas de negociação",
        "Custo mensal de cada proposta em cada rodada registrada no BID",
        `<table><thead><tr><th>Proposta</th>${input.rounds.map((r) => `<th class="r">${esc(r.label)}</th>`).join("")}<th class="r">Redução obtida</th></tr></thead><tbody>${offers
          .filter((s) => input.rounds.some((r) => r.totals[s.id] !== undefined))
          .map((s) => {
            const vals = input.rounds.map((r) => r.totals[s.id]);
            const known = vals.filter((v): v is number => v !== undefined);
            const gain = known.length > 1 ? (known[0]! - known.at(-1)!) / known[0]! : null;
            return `<tr><td><b>${esc(s.name)}</b></td>${vals.map((v) => `<td class="r">${v === undefined ? "—" : brl(v / input.months)}</td>`).join("")}<td class="r ${gain && gain > 0 ? "bom" : ""}">${gain === null ? "—" : pct(gain)}</td></tr>`;
          })
          .join("")}</tbody></table>`,
      )
    : "";

  const textCard = (title: string, text: string) =>
    text.trim()
      ? card(title, "Informado pelo analista", `<p class="texto">${esc(text.trim())}</p>`)
      : "";

  const premissas = card(
    "Premissas",
    "",
    `<ul class="premissas">
<li>Custos recalculados pelo motor da auditoria (praças, mínimos, listas de TDA/TDE/TRT, ICMS e TAC por último) nos ${n0(input.ctes)} CT-es da filial de ${periodText}.</li>
<li>CT-e que a tabela não atende entra pelo valor pago hoje, para a comparação ficar sobre a mesma base.</li>
<li>Volume, mix de ${esc(input.laneLabel.toLowerCase())} e valor das notas iguais aos do período; mês = período ÷ ${n1(input.months)} e 12 meses = mês × 12.</li>
<li>% de frete = custo de frete ÷ valor das notas. Prazos em dias úteis${anyLead ? ", ponderados pelos CT-es (tabela de prazos, guia 8)" : ""}.</li>
<li>Decisão de alocação: ${esc(input.allocation)}.</li></ul>`,
  );

  const generated = input.generatedAt.toLocaleString("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
  });
  const body = [
    verdict(
      esc(input.recommendation),
      input.points.filter((p) => p.trim()).map((p) => esc(p)),
    ),
    `<section class="grade g5">${kpis}</section>`,
    card(
      "Cenários comparados",
      "Mesmos CT-es recalculados pelo motor da auditoria com cada tabela. Variações sobre o que é pago hoje.",
      scenarioTable(input.scenarios, rows, chosen),
    ),
    `<section class="grade g2">${card(
      "% de frete sobre o valor das notas",
      "Quanto o frete pesa no valor transportado, por cenário",
      hbars(
        input.scenarios,
        (s) => ind.get(s)!.pctFrete,
        (v) => pct(v, 2),
        (s) =>
          s.current ? "hoje" : `${signed((ind.get(s)!.pctFrete - ic.pctFrete) * 100, n2)} p.p.`,
      ),
    )}${card(
      "Custo mensal · realizado e projeção",
      "Pago por mês no cenário e média mensal de cada cenário a partir do início",
      legend([
        { name: "Realizado", color: "#003A5D", line: true },
        ...input.scenarios.map((s) => ({
          name: s.name,
          color: s.color,
          line: true,
          dashed: Boolean(s.hatch),
        })),
      ]) +
        monthLines(
          input.history.map((h) => ({ label: monthBr(h.month), value: h.paid })),
          input.scenarios.map((s) => ({
            color: s.color,
            value: s.cost / input.months,
            dashed: Boolean(s.current || s.hatch),
          })),
          future,
          input.startOn ? dateBr(input.startOn) : future[0]!,
        ),
    )}</section>`,
    card(
      `Comparativo por ${input.laneLabel.toLowerCase()}`,
      `% de frete sobre as notas${anyLead ? " e prazo de entrega (a etiqueta mostra a diferença para hoje)" : ""} em cada cenário`,
      laneTable,
    ),
    leadCard || roundsCard
      ? `<section class="grade ${leadCard && roundsCard ? "g2" : ""}">${leadCard}${roundsCard}</section>`
      : "",
    input.notes.trim() || input.references.trim()
      ? `<section class="grade ${input.notes.trim() && input.references.trim() ? "g2" : ""}">${textCard("Observações da negociação", input.notes)}${textCard("Referências de mercado", input.references)}</section>`
      : "",
    premissas,
    decision(input.options, "Logística Nacional"),
  ].join("\n");

  return page({
    title: `${input.kind === "reajuste" ? "Reajuste" : "BID"} · ${input.heading}`,
    subtitle: "Logística Nacional · Análise para aprovação",
    kind:
      input.kind === "reajuste"
        ? "Negociação de reajuste de tabela"
        : "BID · troca de transportadora",
    heading: input.heading,
    meta: `Gerado em <b>${esc(generated)}</b><br>Filial <b>${esc(input.branch)}</b>`,
    lead: `Base: <b>${n0(input.ctes)} CT-es</b> de ${periodText}, <b>${mil(input.nf)}</b> em notas, <b>${n0(input.kg / 1000)} t</b> · ${offers.length} cenário(s) comparado(s)${input.startOn ? ` · início proposto <b>${dateBr(input.startOn)}</b>` : ""}`,
    status: "Aguardando aprovação",
    body,
    footer: `<span>Rede ANCORA · Auditoria Inteligente de Fretes · gerado pela aba BID a partir dos CT-es importados por XML.</span><span>Valores calculados pelo motor da auditoria</span>`,
  });
}

export { CURRENT_COLOR };
