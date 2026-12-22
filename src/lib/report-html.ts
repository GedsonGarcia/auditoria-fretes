/**
 * Base dos relatórios HTML gerados pelo portal (análise para aprovação do BID e relatório de
 * saving): arquivo único, sem dependências, na identidade visual do portal, que abre no
 * navegador e imprime em PDF. Todo texto vindo de cadastro ou digitado passa por `esc`.
 */

export const esc = (v: unknown) =>
  String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const brl0 = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
  maximumFractionDigits: 0,
});
const brl2f = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const n0f = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 0 });
const n1f = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const n2f = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** −0 e arredondamentos para zero viram 0, sem sinal. */
const clean = (v: number) => (Math.abs(v) < 0.005 ? 0 : v);
export const brl = (v: number) => brl0.format(clean(v)).replace(/\u00a0/g, " ");
export const brl2 = (v: number) => brl2f.format(clean(v)).replace(/\u00a0/g, " ");
export const n0 = (v: number) => n0f.format(clean(v));
export const n1 = (v: number) => n1f.format(clean(v));
export const n2 = (v: number) => n2f.format(clean(v));
export const mil = (v: number) => (Math.abs(v) >= 10_000 ? `R$ ${n1(v / 1000)} mil` : brl(v));
/** Fração (0,0219) em porcentagem ("2,19%"). */
export const pct = (v: number, digits: 0 | 1 | 2 = 1) =>
  `${digits === 2 ? n2(v * 100) : digits === 1 ? n1(v * 100) : n0(v * 100)}%`;
/** Valor com sinal explícito (− para redução). */
export const signed = (v: number, f: (n: number) => string) =>
  (clean(v) > 0 ? "+" : clean(v) < 0 ? "−" : "") + f(Math.abs(v));
/** Custo que sobe é ruim (vermelho); que cai é bom (verde). */
export const costClass = (v: number) => (v > 0.005 ? "ruim" : v < -0.005 ? "bom" : "");
export const dateBr = (iso: string) => (iso ? iso.slice(0, 10).split("-").reverse().join("/") : "");
export const monthBr = (key: string) => {
  const [y, m] = key.split("-");
  const names = [
    "jan",
    "fev",
    "mar",
    "abr",
    "mai",
    "jun",
    "jul",
    "ago",
    "set",
    "out",
    "nov",
    "dez",
  ];
  return `${names[Number(m) - 1] ?? m}/${String(y).slice(2)}`;
};

/** Cores do padrão do portal para séries (na ordem). */
export const SERIES = ["#003A5D", "#3DAE2B", "#668A9E", "#4B4F54", "#99B0BE"];
export const CURRENT_COLOR = "#99B0BE";

const CSS = `
:root{--azul:#003A5D;--verde:#3DAE2B;--vermelho:#CE0E2D;--cinza:#4B4F54;--cinza-claro:#9AA2A5;--q1:#CCD8DF;--q2:#99B0BE;--q3:#668A9E;--q4:#335F7D;--fundo:#F5F5F5;--fundo-2:#EEF1F2;--borda:rgba(154,162,165,.4);--texto:#4B4F54;--sec:#6E767B;--titulo:#003A5D;--bom:#2A7A1E;--ruim:#CE0E2D;--grid:rgba(154,162,165,.32)}
*{box-sizing:border-box}
body{margin:0;background:var(--fundo);color:var(--texto);font-family:"Roboto Condensed","Arial Narrow",Arial,sans-serif;font-size:14px}
td,.kv{font-variant-numeric:tabular-nums}
.pagina{max-width:1180px;margin:0 auto;padding:0 20px 40px}
.topo{background:var(--azul);border-bottom:3px solid var(--verde);color:#fff}
.topo-in{max-width:1180px;margin:0 auto;padding:14px 20px;display:flex;align-items:center;gap:18px}
.topo img{width:120px;height:auto}
.topo .marca{display:grid;gap:2px;padding-left:18px;border-left:1px solid rgba(255,255,255,.22)}
.topo .marca b{font-size:17px;letter-spacing:.02em;text-transform:uppercase}
.topo .marca span{font-size:12px;color:rgba(255,255,255,.78);letter-spacing:.08em;text-transform:uppercase}
.topo .meta{margin-left:auto;text-align:right;font-size:12px;color:rgba(255,255,255,.82);line-height:1.55}
.topo .meta b{color:#fff}
.cabeca{display:flex;justify-content:space-between;align-items:flex-end;gap:20px;flex-wrap:wrap;margin:20px 0 14px}
.cabeca .tipo{font-size:12px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:var(--sec)}
.cabeca h1{margin:4px 0;font-size:26px;color:var(--verde);text-transform:uppercase}
.cabeca p{margin:0;color:var(--sec);font-size:13.5px}
.cabeca p b{color:var(--titulo)}
.acoes{display:flex;gap:8px;align-items:center}
.selo{display:inline-flex;align-items:center;gap:7px;padding:6px 12px;border-radius:999px;background:rgba(0,58,93,.08);color:var(--titulo);font-weight:700;font-size:12.5px}
.selo i{width:8px;height:8px;border-radius:50%;background:#E0A100}
.btn{display:inline-flex;align-items:center;gap:7px;padding:8px 14px;border:1px solid var(--azul);border-radius:11px;background:var(--azul);color:#fff;font:inherit;font-weight:700;font-size:13px;cursor:pointer}
.card{position:relative;background:#fff;border:1px solid var(--borda);border-radius:12px;box-shadow:0 1px 0 rgba(0,58,93,.04),0 6px 18px -10px rgba(0,58,93,.22);overflow:hidden;margin-bottom:16px}
.card.lado:before{content:"";position:absolute;inset:0 auto 0 0;width:4px;background:var(--cor,var(--azul))}
.card-head{padding:14px 18px 4px}
.card-title{font-size:12px;font-weight:700;letter-spacing:1.5px;text-transform:uppercase;color:var(--sec)}
.card-sub{font-size:12.5px;color:var(--sec);margin-top:3px}
.card-body{padding:10px 18px 16px}
.grade{display:grid;gap:16px;margin-bottom:16px}
.grade>.card{margin-bottom:0}
.g2{grid-template-columns:repeat(2,minmax(0,1fr))}
.g4{grid-template-columns:repeat(4,minmax(0,1fr))}
.g5{grid-template-columns:repeat(5,minmax(0,1fr))}
.veredito{display:grid;grid-template-columns:auto 1fr;gap:18px;padding:16px 20px 16px 24px;--cor:var(--verde)}
.veredito .ic{width:48px;height:48px;border-radius:14px;display:grid;place-items:center;background:rgba(61,174,43,.15);color:var(--verde)}
.veredito h2{margin:0 0 6px;font-size:18px;color:var(--titulo)}
.veredito ul{margin:0;padding-left:18px;display:grid;gap:3px;font-size:13.5px}
.veredito b{color:var(--titulo)}
.kpi{padding:13px 14px 13px 18px}
.kpi-rot{font-size:11px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:var(--sec);min-height:28px}
.kpi .kv{font-size:24px;font-weight:700;color:var(--titulo);margin:4px 0 2px;white-space:nowrap}
.kpi-sub{font-size:12px;color:var(--sec)}
.ruim{color:var(--ruim)!important}.bom{color:var(--bom)!important}
table{width:100%;border-collapse:collapse;font-size:13px}
th{text-align:left;padding:8px 10px;font-size:11px;letter-spacing:.05em;text-transform:uppercase;color:var(--sec);border-bottom:2px solid var(--borda);vertical-align:bottom}
td{padding:7px 10px;border-bottom:1px solid var(--borda)}
th.r,td.r{text-align:right;white-space:nowrap}
th.c,td.c{text-align:center;white-space:nowrap}
td b{color:var(--titulo)}
tfoot td{font-weight:700;color:var(--titulo);background:var(--fundo-2);border-bottom:0}
.cen th.dest,.cen td.dest{background:rgba(61,174,43,.08)}
.sw{display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:6px;vertical-align:-1px}
.cen td:first-child{color:var(--sec)}
.cen tr.forte td{font-weight:700;color:var(--titulo)}
.cen tr.grupo td{background:var(--fundo-2);font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--sec);padding:5px 10px}
.tag{display:inline-block;padding:1px 7px;border-radius:999px;font-size:11px;font-weight:700;background:var(--fundo-2);color:var(--sec);white-space:nowrap}
.tag.bom{background:rgba(61,174,43,.15)}.tag.ruim{background:rgba(206,14,45,.1)}.tag.azul{background:rgba(0,58,93,.09);color:var(--titulo)}
.sub{display:block;font-size:11px;color:var(--sec);font-weight:400;text-transform:none;letter-spacing:0}
.chart{width:100%;height:auto;display:block}
.chart text{font-family:inherit;font-size:11px;fill:var(--sec)}
.chart .rot{fill:var(--titulo);font-weight:700;font-size:11.5px}
.legenda{display:flex;flex-wrap:wrap;gap:6px 16px;font-size:12.5px;color:var(--sec);margin-bottom:6px}
.legenda span{display:inline-flex;align-items:center;gap:6px}
.legenda i{width:14px;height:10px;border-radius:3px;display:inline-block}
.legenda i.l{height:3px}
.legenda i.h{background:repeating-linear-gradient(135deg,var(--cinza-claro) 0 2px,transparent 2px 5px)!important;box-shadow:inset 0 0 0 1px var(--cinza-claro)}
.ref{display:grid;grid-template-columns:repeat(2,1fr);gap:10px}
.ref div{padding:9px 12px;border-radius:10px;background:var(--fundo-2);font-size:11px;letter-spacing:.05em;text-transform:uppercase;color:var(--sec)}
.ref b{display:block;margin-top:2px;font-size:17px;letter-spacing:0;text-transform:none;color:var(--titulo)}
.ref small{display:block;font-size:11.5px;letter-spacing:0;text-transform:none}
.barra100{display:flex;height:22px;border-radius:6px;overflow:hidden;background:var(--fundo-2)}
.barra100 i{display:block;height:100%}
.dist{display:grid;gap:12px}
.dist-l{display:grid;grid-template-columns:170px 1fr;gap:12px;align-items:center;font-size:13px}
.dist-l b{color:var(--titulo)}
.texto{white-space:pre-wrap;font-size:13px;margin:0}
.premissas{margin:0;padding-left:18px;display:grid;gap:4px;font-size:13px}
.aprov{--cor:var(--azul)}
.opcoes{display:flex;flex-wrap:wrap;gap:10px;margin-bottom:14px}
.opcoes label{display:flex;align-items:center;gap:8px;padding:9px 14px;border:1px solid var(--borda);border-radius:10px;font-weight:700;color:var(--titulo);cursor:pointer}
.opcoes input{width:17px;height:17px;accent-color:var(--verde)}
.campos{display:grid;grid-template-columns:2fr 1fr 1fr;gap:14px}
.campos label{display:grid;gap:4px;font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--sec)}
.campos input,textarea{height:34px;border:1px solid var(--borda);border-radius:9px;padding:0 10px;font:inherit;font-size:14px;color:var(--texto)}
textarea{height:60px;padding:8px 10px;width:100%;resize:vertical}
.assin{display:grid;grid-template-columns:1fr 1fr;gap:30px;margin-top:24px}
.assin div{border-top:1px solid var(--cinza);padding-top:6px;font-size:12px;color:var(--sec);text-align:center}
.rodape{margin-top:6px;font-size:11.5px;color:var(--sec);display:flex;justify-content:space-between;gap:14px;flex-wrap:wrap}
.vazio{color:var(--sec);font-size:13px}
@media (max-width:980px){.g5,.g4{grid-template-columns:repeat(2,1fr)}.g2{grid-template-columns:1fr}.campos{grid-template-columns:1fr}.tw{overflow-x:auto}}
@media print{@page{size:A4 landscape;margin:10mm}body{background:#fff;font-size:11.5px}.topo,.card,.barra100 i,.tag,.sw,.legenda i{-webkit-print-color-adjust:exact;print-color-adjust:exact}.card{box-shadow:none;break-inside:avoid}.acoes .btn{display:none}.pagina{padding:0;max-width:none}}
`;

const LOGO =
  "https://cdn.redeancora.com.br/Manual_da_Marca/Logotipo_Oficial/Logotipo_Oficial_Rede_ANCORA.png";

/** Página completa: topo do portal, cabeçalho e corpo (HTML já montado e escapado). */
export function page(opts: {
  title: string;
  subtitle: string;
  kind: string;
  heading: string;
  meta: string;
  lead: string;
  status?: string;
  body: string;
  footer: string;
}) {
  return `<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(opts.title)} | Rede ANCORA</title>
<link href="https://fonts.googleapis.com/css2?family=Roboto+Condensed:wght@400;700&display=swap" rel="stylesheet">
<style>${CSS}</style></head><body>
<header class="topo"><div class="topo-in"><img src="${LOGO}" alt="Rede ANCORA">
<div class="marca"><b>Auditoria Inteligente de Fretes</b><span>${esc(opts.subtitle)}</span></div>
<div class="meta">${opts.meta}</div></div></header>
<div class="pagina">
<div class="cabeca"><div><div class="tipo">${esc(opts.kind)}</div><h1>${esc(opts.heading)}</h1><p>${opts.lead}</p></div>
<div class="acoes">${opts.status ? `<span class="selo"><i></i>${esc(opts.status)}</span>` : ""}<button class="btn" type="button" onclick="window.print()">Imprimir / salvar PDF</button></div></div>
${opts.body}
<div class="rodape">${opts.footer}</div>
</div></body></html>`;
}

export const kpi = (label: string, value: string, sub: string, color: string) =>
  `<article class="card lado kpi" style="--cor:${color}"><div class="kpi-rot">${esc(label)}</div><div class="kv">${value}</div><div class="kpi-sub">${sub}</div></article>`;

export const card = (title: string, sub: string, body: string, cls = "") =>
  `<section class="card ${cls}"><div class="card-head"><div class="card-title">${esc(title)}</div>${sub ? `<div class="card-sub">${sub}</div>` : ""}</div><div class="card-body">${body}</div></section>`;

export const verdict = (title: string, items: string[]) =>
  `<section class="card lado veredito"><div class="ic"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M20 6 9 17l-5-5"/></svg></div><div><h2>${title}</h2><ul>${items.map((i) => `<li>${i}</li>`).join("")}</ul></div></section>`;

export type Series = { name: string; sub?: string; color: string; hatch?: boolean | undefined };

/** Fundo da amostra/barra: cor sólida ou, com hachura, listras da cor (segunda marca). */
const swatch = (color: string, hatch?: boolean) =>
  hatch
    ? `background:repeating-linear-gradient(135deg,${color} 0 3px,transparent 3px 6px);box-shadow:inset 0 0 0 1.5px ${color}`
    : `background:${color}`;

/** Tabela com indicadores nas linhas e cenários nas colunas. */
export function scenarioTable<T extends Series>(
  cols: T[],
  rows: ({ group: string } | { label: string; strong?: boolean; cell: (c: T) => string })[],
  highlight?: T,
) {
  const head = `<tr><th>Indicador</th>${cols.map((c) => `<th class="r ${c === highlight ? "dest" : ""}"><span class="sw" style="${swatch(c.color, c.hatch)}"></span>${esc(c.name)}${c.sub ? `<span class="sub">${esc(c.sub)}</span>` : ""}</th>`).join("")}</tr>`;
  const body = rows
    .map((l) =>
      "group" in l
        ? `<tr class="grupo"><td colspan="${cols.length + 1}">${esc(l.group)}</td></tr>`
        : `<tr class="${l.strong ? "forte" : ""}"><td>${esc(l.label)}</td>${cols.map((c) => `<td class="r ${c === highlight ? "dest" : ""}">${l.cell(c)}</td>`).join("")}</tr>`,
    )
    .join("");
  return `<div class="tw"><table class="cen"><thead>${head}</thead><tbody>${body}</tbody></table></div>`;
}

/** Barras horizontais, uma por série. */
export function hbars<T extends Series>(
  cols: T[],
  value: (c: T) => number,
  fmt: (v: number) => string,
  note: (c: T) => string,
) {
  const W = 520;
  const lh = 40;
  const H = cols.length * lh + 6;
  const L = 150;
  const R = 110;
  const max = Math.max(...cols.map(value), 1e-9);
  let s = `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img">`;
  // Hachura (participantes que repetem o tom): listras da cor em 135° com contorno.
  s += `<defs>${cols
    .map((c, i) =>
      c.hatch
        ? `<pattern id="hb${i}" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="3" height="6" style="fill:${c.color}"/></pattern>`
        : "",
    )
    .join("")}</defs>`;
  cols.forEach((c, i) => {
    const y = i * lh + 6;
    const w = Math.max(((W - L - R) * Math.max(value(c), 0)) / max, 1);
    s += `<text x="0" y="${y + 15}" class="rot">${esc(c.name.slice(0, 24))}</text><text x="0" y="${y + 29}">${esc((c.sub ?? "").slice(0, 28))}</text>`;
    s += `<rect x="${L}" y="${y + 4}" width="${w}" height="22" rx="4" style="fill:${c.hatch ? `url(#hb${i})` : c.color}${c.hatch ? `;stroke:${c.color};stroke-width:1.5` : ""}"><title>${esc(c.name)}: ${fmt(value(c))}</title></rect>`;
    s += `<text x="${L + w + 8}" y="${y + 15}" class="rot">${fmt(value(c))}</text><text x="${L + w + 8}" y="${y + 29}">${note(c)}</text>`;
  });
  return `${s}</svg>`;
}

/**
 * Linhas mensais: histórico (valores por mês) e, depois dele, a projeção constante de cada série.
 */
export function monthLines(
  history: { label: string; value: number }[],
  projections: { color: string; value: number; dashed?: boolean | undefined }[],
  futureLabels: string[],
  startLabel: string,
) {
  const W = 620;
  const H = 240;
  const L = 54;
  const R = 70;
  const T = 14;
  const B = 28;
  const h = H - T - B;
  const all = [...history.map((p) => p.value), ...projections.map((p) => p.value)];
  if (!all.length) return `<p class="vazio">Sem dados no período.</p>`;
  const span = Math.max(...all) - Math.min(...all) || Math.max(...all) || 1;
  const step = niceStep(span / 4);
  const lo = Math.floor((Math.min(...all) - span * 0.05) / step) * step;
  const hi = Math.ceil((Math.max(...all) + span * 0.05) / step) * step;
  const n = history.length + futureLabels.length;
  const bw = (W - L - R) / Math.max(n - 1, 1);
  const X = (i: number) => L + i * bw;
  const Y = (v: number) => T + h - ((v - lo) / (hi - lo || 1)) * h;
  let s = `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img">`;
  for (let v = lo; v <= hi + step / 2; v += step)
    s += `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" style="stroke:var(--grid)"/><text x="${L - 6}" y="${Y(v) + 4}" text-anchor="end">${axisLabel(v)}</text>`;
  const last = history.length - 1;
  if (futureLabels.length && last >= 0)
    s += `<rect x="${X(last)}" y="${T}" width="${X(n - 1) - X(last)}" height="${h}" style="fill:var(--fundo-2);opacity:.75"/><text x="${X(last) + 6}" y="${T + 12}">Projeção · a partir de ${esc(startLabel)}</text>`;
  const pl = (pts: [number, number][], c: string, w: number, dash?: boolean) =>
    `<polyline points="${pts.map(([i, v]) => `${X(i)},${Y(v)}`).join(" ")}" style="fill:none;stroke:${c};stroke-width:${w}${dash ? ";stroke-dasharray:5 4" : ""}"/>`;
  s += pl(
    history.map((p, i) => [i, p.value]),
    "var(--azul)",
    2.5,
  );
  history.forEach(
    (p, i) =>
      (s += `<circle cx="${X(i)}" cy="${Y(p.value)}" r="3.5" style="fill:var(--azul)"><title>${esc(p.label)}: ${brl(p.value)}</title></circle>`),
  );
  const ys = projections.map((p, i) => ({ y: Y(p.value), i })).sort((a, b) => a.y - b.y);
  for (let k = 1; k < ys.length; k++)
    if (ys[k]!.y - ys[k - 1]!.y < 13) ys[k]!.y = ys[k - 1]!.y + 13;
  projections.forEach((p, i) => {
    if (last < 0) return;
    s += pl(
      [
        [last, history[last]!.value],
        ...futureLabels.map((_, j) => [history.length + j, p.value] as [number, number]),
      ],
      p.color,
      p.dashed ? 1.5 : 2.5,
      p.dashed,
    );
    s += `<text x="${X(n - 1) + 6}" y="${ys.find((o) => o.i === i)!.y + 4}" class="rot" style="fill:${p.color}">${axisLabel(p.value)}</text>`;
  });
  [...history.map((p) => p.label), ...futureLabels].forEach((m, i) => {
    if (n <= 10 || i % 2 === 0)
      s += `<text x="${X(i)}" y="${H - 8}" text-anchor="middle">${esc(m)}</text>`;
  });
  return `${s}</svg>`;
}

function niceStep(raw: number) {
  const p = 10 ** Math.floor(Math.log10(Math.max(raw, 1e-9)));
  const m = raw / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p;
}
export const axisLabel = (v: number) =>
  Math.abs(v) >= 1000 ? `${n1(v / 1000).replace(/,0$/, "")} mil` : n0(v);

export const legend = (
  items: { name: string; color: string; line?: boolean; hatch?: boolean; dashed?: boolean }[],
) =>
  `<div class="legenda">${items.map((i) => `<span><i class="${i.line ? "l" : ""} ${i.hatch ? "h" : ""}" style="${i.dashed ? `background:repeating-linear-gradient(90deg,${i.color} 0 5px,transparent 5px 9px)` : `background:${i.color}`}"></i>${esc(i.name)}</span>`).join("")}</div>`;

/** Bloco de decisão do gestor (preenchível no navegador e na impressão). */
export const decision = (options: string[], responsible: string) =>
  `<section class="card lado aprov"><div class="card-head"><div class="card-title">Decisão do gestor</div><div class="card-sub">Marque a decisão, preencha os dados e devolva este arquivo (ou o PDF) para ${esc(responsible)}</div></div><div class="card-body">
<div class="opcoes">${options.map((o) => `<label><input type="radio" name="decisao"> ${esc(o)}</label>`).join("")}</div>
<div class="campos"><label>Nome do aprovador<input></label><label>Cargo<input></label><label>Data<input type="date"></label></div>
<div class="campos" style="grid-template-columns:1fr;margin-top:12px"><label>Observações<textarea></textarea></label></div>
<div class="assin"><div>Assinatura do gestor</div><div>${esc(responsible)} · responsável pela análise</div></div></div></section>`;

/** Baixa o HTML como arquivo no navegador. */
export function downloadHtml(name: string, html: string) {
  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Nome de arquivo sem acentos nem caracteres especiais. */
export const fileSlug = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .toLowerCase()
    .slice(0, 60);
