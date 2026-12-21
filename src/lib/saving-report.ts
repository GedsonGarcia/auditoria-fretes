import {
  axisLabel,
  brl,
  card,
  dateBr,
  esc,
  kpi,
  legend,
  mil,
  monthBr,
  n0,
  page,
  pct,
} from "./report-html";
import { ORIGIN_NAMES, type SavingOrigin } from "./saving";

/**
 * Relatório gerado na aba Saving: o que já foi economizado (realizado, medido pelo motor da
 * auditoria nos CT-es reais) e a economia prevista com BID, troca de transportadora,
 * negociações de reajuste e correções da auditoria. Só organiza os números da tela.
 */

export const ORIGIN_ORDER: SavingOrigin[] = ["auditoria", "troca", "bid", "reajuste"];
export const ORIGIN_COLORS: Record<SavingOrigin, string> = {
  auditoria: "#003A5D",
  troca: "#668A9E",
  bid: "#3DAE2B",
  reajuste: "#CCD8DF",
};

export type SavingReportRow = {
  origin: SavingOrigin;
  name: string;
  carriers: string;
  branch: string;
  start: string;
  /** Economia prevista em 12 meses (auditoria: valor em contestação). */
  projected: number;
  realized: number;
  capture: number | null;
  status: string;
  /** Detalhe da condição (ex.: "pedido 9% → negociado 5% · não linear"). */
  detail: string;
};
export type SavingReportMonth = {
  key: string;
  projected: boolean;
  values: Record<SavingOrigin, number>;
};
export type SavingReportInput = {
  generatedAt: Date;
  from: string;
  to: string;
  filters: string;
  rows: SavingReportRow[];
  months: SavingReportMonth[];
  realized: number;
  projectedActive: number;
  projectedFuture: number;
  contested: number;
  capture: number | null;
  /** A tabela de iniciativas ainda não existe no banco: só a auditoria entra. */
  initiativesAvailable: boolean;
};

/** Colunas empilhadas por origem; meses projetados hachurados. */
function stackedMonths(months: SavingReportMonth[]) {
  const W = 1080;
  const H = 260;
  const L = 60;
  const R = 10;
  const T = 16;
  const B = 30;
  const h = H - T - B;
  const totals = months.map((m) => ORIGIN_ORDER.reduce((t, o) => t + Math.max(m.values[o], 0), 0));
  const max = Math.max(...totals, 1);
  const step = (() => {
    const raw = max / 4;
    const p = 10 ** Math.floor(Math.log10(raw));
    const r = raw / p;
    return (r <= 1 ? 1 : r <= 2 ? 2 : r <= 5 ? 5 : 10) * p;
  })();
  const top = Math.ceil(max / step) * step;
  const slot = (W - L - R) / Math.max(months.length, 1);
  const bw = Math.min(46, slot * 0.6);
  const Y = (v: number) => T + h - (v / top) * h;
  let s = `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Saving por mês e origem"><defs>${ORIGIN_ORDER.map(
    (o) =>
      `<pattern id="h-${o}" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill="#fff"/><rect width="3" height="6" fill="${ORIGIN_COLORS[o]}"/></pattern>`,
  ).join("")}</defs>`;
  for (let v = 0; v <= top + step / 2; v += step)
    s += `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" style="stroke:var(--grid)"/><text x="${L - 6}" y="${Y(v) + 4}" text-anchor="end">${axisLabel(v)}</text>`;
  months.forEach((m, i) => {
    const x = L + i * slot + (slot - bw) / 2;
    let acc = 0;
    for (const o of ORIGIN_ORDER) {
      const v = Math.max(m.values[o], 0);
      if (!v) continue;
      const y1 = Y(acc + v);
      const hh = Y(acc) - y1;
      s += `<rect x="${x}" y="${y1}" width="${bw}" height="${Math.max(hh - 1, 0.5)}" style="fill:${m.projected ? `url(#h-${o})` : ORIGIN_COLORS[o]};${o === "reajuste" ? "stroke:#668A9E;stroke-width:.8" : ""}"><title>${monthBr(m.key)} · ${esc(ORIGIN_NAMES[o])}: ${brl(v)}${m.projected ? " (projetado)" : ""}</title></rect>`;
      acc += v;
    }
    if (totals[i])
      s += `<text x="${x + bw / 2}" y="${Y(acc) - 5}" text-anchor="middle" class="rot">${axisLabel(totals[i]!)}</text>`;
    s += `<text x="${x + bw / 2}" y="${H - 10}" text-anchor="middle">${monthBr(m.key)}${m.projected ? "*" : ""}</text>`;
  });
  return `${s}</svg>`;
}

export function buildSavingReport(input: SavingReportInput): string {
  const periodText = `${dateBr(input.from)} a ${dateBr(input.to)}`;
  const byOrigin = ORIGIN_ORDER.map((o) => {
    const list = input.rows.filter((r) => r.origin === o);
    const cap = list.filter((r) => r.capture !== null);
    return {
      origin: o,
      count: list.length,
      realized: list.reduce((t, r) => t + r.realized, 0),
      projected: list.reduce((t, r) => t + r.projected, 0),
      capture: cap.length ? cap.reduce((t, r) => t + (r.capture ?? 0), 0) / cap.length : null,
    };
  });
  const totalProjected = input.projectedActive + input.projectedFuture;
  const nextMonths = input.months.filter((m) => m.projected);
  const nextTotal = nextMonths.reduce(
    (t, m) => t + ORIGIN_ORDER.reduce((s, o) => s + m.values[o], 0),
    0,
  );
  const low = input.rows.filter((r) => r.capture !== null && r.capture < 0.85);
  const reajustes = input.rows.filter((r) => r.origin === "reajuste");
  const dot = (o: SavingOrigin) =>
    `<span class="sw" style="background:${ORIGIN_COLORS[o]};${o === "reajuste" ? "box-shadow:inset 0 0 0 1px #668A9E" : ""}"></span>`;

  const kpis = [
    kpi(
      "Economia realizada",
      `<span class="bom">${mil(input.realized)}</span>`,
      `${periodText} · medida nos CT-es`,
      "#3DAE2B",
    ),
    kpi(
      "Economia prevista em 12 meses",
      `<span class="bom">${mil(totalProjected)}</span>`,
      `${mil(input.projectedActive)} em captura · ${mil(input.projectedFuture)} a começar`,
      "#3DAE2B",
    ),
    kpi(
      `Prevista nos próximos ${nextMonths.length} meses`,
      mil(nextTotal),
      "iniciativas já vigentes e as que começam no período",
      "#003A5D",
    ),
    kpi(
      "Auditoria em contestação",
      mil(input.contested),
      "cobranças acima da tabela ainda não resolvidas",
      "#668A9E",
    ),
    kpi(
      "Captura das iniciativas",
      input.capture === null ? "—" : pct(input.capture, 0),
      input.capture === null
        ? "sem iniciativa vigente no período"
        : "realizado ÷ previsto nos meses vigentes",
      input.capture !== null && input.capture < 0.85 ? "#CE0E2D" : "#003A5D",
    ),
  ].join("");

  const originTable = `<table><thead><tr><th>Origem</th><th class="r">Itens</th><th class="r">Realizado no período</th><th class="r">Previsto em 12 meses</th><th class="r">Captura média</th></tr></thead><tbody>${byOrigin
    .map(
      (o) =>
        `<tr><td>${dot(o.origin)}<b>${esc(ORIGIN_NAMES[o.origin])}</b></td><td class="r">${n0(o.count)}</td><td class="r">${brl(o.realized)}</td><td class="r">${o.origin === "auditoria" ? `${brl(o.projected)}<span class="sub">em contestação</span>` : brl(o.projected)}</td><td class="r">${o.capture === null ? "—" : pct(o.capture, 0)}</td></tr>`,
    )
    .join(
      "",
    )}</tbody><tfoot><tr><td>Total</td><td class="r">${n0(input.rows.length)}</td><td class="r">${brl(input.realized)}</td><td class="r">${brl(totalProjected + input.contested)}</td><td class="r">${input.capture === null ? "—" : pct(input.capture, 0)}</td></tr></tfoot></table>`;

  const rows = [...input.rows].sort(
    (a, b) => b.realized + b.projected - (a.realized + a.projected),
  );
  const initTable = rows.length
    ? `<div class="tw"><table><thead><tr><th>Iniciativa</th><th>Transportadora</th><th>Filial</th><th>Início</th><th class="r">Previsto 12 meses</th><th class="r">Realizado</th><th class="r">Captura</th><th>Situação</th></tr></thead><tbody>${rows
        .map(
          (r) =>
            `<tr><td>${dot(r.origin)}<b>${esc(r.name)}</b><span class="sub">${esc(ORIGIN_NAMES[r.origin])}${r.detail ? ` · ${esc(r.detail)}` : ""}</span></td><td>${esc(r.carriers)}</td><td>${esc(r.branch)}</td><td>${r.start ? dateBr(r.start) : "—"}</td><td class="r">${brl(r.projected)}${r.origin === "auditoria" ? `<span class="sub">em contestação</span>` : ""}</td><td class="r"><b>${brl(r.realized)}</b></td><td class="r ${r.capture !== null && r.capture < 0.85 ? "ruim" : ""}">${r.capture === null ? "—" : pct(r.capture, 0)}</td><td><span class="tag ${r.status === "Em captura" ? "bom" : "azul"}">${esc(r.status)}</span></td></tr>`,
        )
        .join("")}</tbody></table></div>`
    : `<p class="vazio">Nenhuma iniciativa ou correção de auditoria no período e nos filtros escolhidos.</p>`;

  const attention = [
    ...low.map(
      (r) =>
        `<li><b>${esc(r.name)}</b>: captura de ${pct(r.capture ?? 0, 0)} (realizado ${brl(r.realized)}). Confira se a tabela nova está vigente e se a transportadora está faturando por ela.</li>`,
    ),
    ...(input.contested > 0
      ? [
          `<li>${brl(input.contested)} em cobranças acima da tabela ainda em contestação: entram no realizado quando forem resolvidas.</li>`,
        ]
      : []),
    ...(input.projectedFuture > 0
      ? [
          `<li>${brl(input.projectedFuture)} por ano dependem de iniciativas que ainda não começaram: acompanhe a data de início.</li>`,
        ]
      : []),
    ...(!input.initiativesAvailable
      ? [
          "<li>As iniciativas (troca, BID e reajuste) ainda não podem ser registradas: a tabela no banco não foi criada. O relatório mostra só a auditoria.</li>",
        ]
      : []),
  ];

  const body = [
    `<section class="grade g5">${kpis}</section>`,
    card(
      "Saving por mês e origem",
      "Realizado nos meses do período; previsto (hachurado, *) nos próximos meses",
      legend([
        ...ORIGIN_ORDER.map((o) => ({ name: ORIGIN_NAMES[o], color: ORIGIN_COLORS[o] })),
        { name: "Previsto", color: "#fff", hatch: true },
      ]) + stackedMonths(input.months),
    ),
    `<section class="grade g2">${card("Resumo por origem", "Realizado no período e economia prevista em 12 meses", originTable)}${card(
      "Pontos de atenção",
      "",
      attention.length
        ? `<ul class="premissas">${attention.join("")}</ul>`
        : `<p class="vazio">Nenhum ponto de atenção: todas as iniciativas vigentes estão capturando ao menos 85% do previsto.</p>`,
    )}</section>`,
    card(
      "Iniciativas e correções da auditoria",
      "Ordenadas pelo valor (realizado + previsto)",
      initTable,
    ),
    reajustes.length
      ? card(
          "Negociações de reajuste",
          "Aumento evitado = custo com o reajuste pedido − custo com o negociado, nos mesmos CT-es",
          `<table><thead><tr><th>Negociação</th><th>Transportadora</th><th>Condição</th><th class="r">Aumento evitado em 12 meses</th><th class="r">Evitado no período</th></tr></thead><tbody>${reajustes
            .map(
              (r) =>
                `<tr><td><b>${esc(r.name)}</b></td><td>${esc(r.carriers)}</td><td>${esc(r.detail)}</td><td class="r bom">${brl(r.projected)}</td><td class="r">${brl(r.realized)}</td></tr>`,
            )
            .join("")}</tbody></table>`,
        )
      : "",
    card(
      "Como o saving é calculado",
      "",
      `<ul class="premissas">
<li><b>Troca de transportadora e BID</b>: custo dos CT-es pela tabela da transportadora anterior (vigente na véspera do início) − custo pela tabela da nova, nos mesmos CT-es.</li>
<li><b>Negociação de reajuste</b>: custo com o reajuste pedido − custo com o negociado, sobre a tabela da véspera do início, nos mesmos CT-es.</li>
<li><b>Auditoria</b>: cobranças acima da tabela resolvidas, no mês da resolução; as não resolvidas ficam em contestação.</li>
<li><b>Previsto</b>: economia anual estimada no registro de cada iniciativa (12 meses ÷ 12 por mês a partir do início). <b>Captura</b> = realizado ÷ previsto nos meses vigentes.</li>
<li>Custos calculados pelo motor da auditoria sobre os CT-es importados por XML (retenção de 6 meses).</li></ul>`,
    ),
  ].join("\n");

  const generated = input.generatedAt.toLocaleString("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
  });
  return page({
    title: `Relatório de saving · ${periodText}`,
    subtitle: "Logística Nacional · Relatório de saving",
    kind: "Relatório de saving de fretes",
    heading: "Economia realizada e prevista",
    meta: `Gerado em <b>${esc(generated)}</b><br>${esc(input.filters)}`,
    lead: `Período <b>${periodText}</b> · ${esc(input.filters)} · BID, troca de transportadora, negociações de reajuste e auditoria`,
    body,
    footer: `<span>Rede ANCORA · Auditoria Inteligente de Fretes · gerado pela aba Saving a partir dos CT-es importados por XML.</span><span>Valores calculados pelo motor da auditoria</span>`,
  });
}
