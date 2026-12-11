import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";

/**
 * Peças visuais do padrão dos dashboards da Logística Nacional: números que contam do valor
 * anterior ao novo, anel do card de destaque, rosca com rótulos externos, barras de ranking,
 * colunas e minigráfico. Tudo respeita `prefers-reduced-motion`.
 */

const reducedMotion = () =>
  typeof window !== "undefined" &&
  window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;

/** Valor que anda do anterior até o novo em `ms`, desacelerando no fim. */
export function useCountUp(value: number, ms = 900): number {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    const start = from.current;
    if (start === value || reducedMotion()) {
      from.current = value;
      setShown(value);
      return;
    }
    let frame = 0;
    const t0 = performance.now();
    const step = (now: number) => {
      const p = Math.min(1, (now - t0) / ms);
      const eased = 1 - Math.pow(1 - p, 3);
      const current = start + (value - start) * eased;
      from.current = current;
      setShown(current);
      if (p < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [value, ms]);
  return shown;
}

export const fmtInt = (v: number) => Math.round(v).toLocaleString("pt-BR");
export const fmtBrl = (v: number) =>
  v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
/** R$ compacto: R$ 41,4 mil · R$ 1,2 mi. */
export function fmtBrlShort(v: number): string {
  const abs = Math.abs(v);
  if (abs >= 1e6) return `R$ ${(v / 1e6).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mi`;
  if (abs >= 1e4)
    return `R$ ${(v / 1e3).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mil`;
  return fmtBrl(v);
}

/** Número animado com o formato pedido. */
export function Num({
  value,
  format = fmtInt,
  ms,
}: {
  value: number;
  format?: (v: number) => string;
  ms?: number;
}) {
  const shown = useCountUp(value, ms);
  return <span className="num">{format(shown)}</span>;
}

/** Anel do card de destaque: trilho claro e arco Verde que anda até o %. */
export function Ring({ pct, label }: { pct: number; label: string }) {
  const r = 67;
  const c = 2 * Math.PI * r;
  const shown = useCountUp(pct, 1000);
  const safe = Math.max(0, Math.min(100, shown));
  return (
    <div className="hero-ring" role="img" aria-label={`${Math.round(pct)}% ${label}`}>
      <svg viewBox="0 0 150 150" aria-hidden="true">
        <circle cx="75" cy="75" r={r} className="ring-track" />
        <circle
          cx="75"
          cy="75"
          r={r}
          className="ring-arc"
          strokeDasharray={`${(safe / 100) * c} ${c}`}
          transform="rotate(-90 75 75)"
        />
      </svg>
      <div className="ring-center">
        <b>{safe.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%</b>
        <span>{label}</span>
      </div>
    </div>
  );
}

export type Slice = { key: string; label: string; value: number; color: string };

const polar = (cx: number, cy: number, r: number, a: number) =>
  [cx + r * Math.cos(a), cy + r * Math.sin(a)] as const;
function arcPath(cx: number, cy: number, ro: number, ri: number, a0: number, a1: number) {
  const large = a1 - a0 > Math.PI ? 1 : 0;
  const [x0, y0] = polar(cx, cy, ro, a0);
  const [x1, y1] = polar(cx, cy, ro, a1);
  const [x2, y2] = polar(cx, cy, ri, a1);
  const [x3, y3] = polar(cx, cy, ri, a0);
  return `M${x0} ${y0}A${ro} ${ro} 0 ${large} 1 ${x1} ${y1}L${x2} ${y2}A${ri} ${ri} 0 ${large} 0 ${x3} ${y3}Z`;
}

/**
 * Rosca com rótulos externos (ponto na borda, cotovelo e linha horizontal), fatias que entram
 * girando, legenda ligada à fatia e total no centro.
 */
export function Donut({
  slices,
  centerLabel,
  format = fmtInt,
}: {
  slices: Slice[];
  centerLabel: string;
  format?: (v: number) => string;
}) {
  const [hover, setHover] = useState<string | null>(null);
  const total = slices.reduce((t, s) => t + s.value, 0);
  const totalShown = useCountUp(total);
  const W = 460;
  const H = 300;
  const cx = W / 2;
  const cy = H / 2;
  const RO = 112;
  const RI = 70;
  const parts = useMemo(() => {
    let a = -Math.PI / 2;
    return slices.map((s) => {
      const sweep = total ? (s.value / total) * Math.PI * 2 : 0;
      const a0 = a;
      const a1 = a + sweep;
      a = a1;
      // Fatia única: fecha o círculo sem sumir.
      const end = sweep >= Math.PI * 2 ? a1 - 0.0001 : a1;
      return { ...s, a0, a1: end, mid: (a0 + a1) / 2 };
    });
  }, [slices, total]);
  // Rótulos de cada lado, afastados para não se sobrepor.
  const labels = useMemo(() => {
    const items = parts.map((p) => {
      const right = Math.cos(p.mid) >= 0;
      const [px, py] = polar(cx, cy, RO, p.mid);
      const [ex, ey] = polar(cx, cy, RO + 16, p.mid);
      return { ...p, right, px, py, ex, ey, ly: ey };
    });
    for (const side of [true, false]) {
      const list = items.filter((i) => i.right === side).sort((a, b) => a.ey - b.ey);
      for (let i = 1; i < list.length; i++)
        if (list[i]!.ly - list[i - 1]!.ly < 30) list[i]!.ly = list[i - 1]!.ly + 30;
    }
    return items;
  }, [parts, cx, cy]);
  if (!total) return <div className="empty">Sem CT-es no filtro.</div>;
  return (
    <div className="donut">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${centerLabel}: ${fmtInt(total)}`}>
        {parts.map((p, i) => {
          const off = hover === p.key ? 6 : 0;
          return (
            <path
              key={p.key}
              d={arcPath(cx, cy, RO, RI, p.a0, p.a1)}
              fill={p.color}
              className="donut-slice"
              style={{
                animationDelay: `${i * 60}ms`,
                transform: `translate(${Math.cos(p.mid) * off}px, ${Math.sin(p.mid) * off}px)`,
              }}
              onMouseEnter={() => setHover(p.key)}
              onMouseLeave={() => setHover(null)}
            >
              <title>{`${p.label}: ${format(p.value)} (${((p.value / total) * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%)`}</title>
            </path>
          );
        })}
        {labels.map((l) => {
          const x2 = l.right ? cx + RO + 44 : cx - RO - 44;
          const anchor = l.right ? "start" : "end";
          const tx = l.right ? x2 + 6 : x2 - 6;
          return (
            <g
              key={l.key}
              className={`donut-label ${hover === l.key ? "on" : ""}`}
              aria-hidden="true"
            >
              <circle cx={l.px} cy={l.py} r="2.6" />
              <polyline points={`${l.px},${l.py} ${l.ex},${l.ly} ${x2},${l.ly}`} />
              <text x={tx} y={l.ly - 2} textAnchor={anchor} className="donut-val">
                {format(l.value)}
              </text>
              <text x={tx} y={l.ly + 12} textAnchor={anchor} className="donut-pct">
                {((l.value / total) * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%
              </text>
            </g>
          );
        })}
        <text x={cx} y={cy + 4} textAnchor="middle" className="donut-total">
          {format(totalShown)}
        </text>
        <text x={cx} y={cy + 24} textAnchor="middle" className="donut-cap">
          {centerLabel.toUpperCase()}
        </text>
      </svg>
      <ul className="donut-legend">
        {slices.map((s) => (
          <li
            key={s.key}
            className={hover === s.key ? "on" : ""}
            onMouseEnter={() => setHover(s.key)}
            onMouseLeave={() => setHover(null)}
          >
            <i style={{ background: s.color }} aria-hidden="true" />
            <span>{s.label}</span>
            <b>{format(s.value)}</b>
          </li>
        ))}
      </ul>
    </div>
  );
}

export type BarRow = {
  key: string;
  label: string;
  value: number;
  title: string;
  selected?: boolean;
};

/**
 * Barras horizontais de ranking: a maior em Verde, as demais em Azul. Com `onPick`, clique
 * seleciona e Ctrl/⌘+clique soma ou tira (mesma regra da linha das filiais).
 */
export function RankBars({
  rows,
  empty,
  label,
  onPick,
}: {
  rows: BarRow[];
  empty: string;
  label: string;
  onPick?: (key: string, additive: boolean) => void;
}) {
  if (!rows.length) return <div className="empty">{empty}</div>;
  const peak = Math.max(1, ...rows.map((r) => r.value));
  const pick = (key: string) => (e: MouseEvent) => onPick?.(key, e.ctrlKey || e.metaKey);
  return (
    <ol className={`rank-bars ${onPick ? "pickable" : ""}`} aria-label={label}>
      {rows.map((r, i) => (
        <li key={r.key} title={r.title} className={r.selected ? "selected" : ""}>
          {onPick ? (
            <button type="button" className="rank-label" onClick={pick(r.key)}>
              {r.label}
            </button>
          ) : (
            <span className="rank-label">{r.label}</span>
          )}
          <span className="rank-track" onClick={onPick ? pick(r.key) : undefined}>
            <span
              className={`rank-fill ${i === 0 ? "top" : ""}`}
              style={{ width: `${(r.value / peak) * 100}%` }}
            />
          </span>
          <b className="rank-value">
            <Num value={r.value} />
          </b>
        </li>
      ))}
    </ol>
  );
}

/** Colunas por mês (CT-es e alertas), crescendo de baixo para cima. */
export function MonthColumns({
  months,
}: {
  months: { key: string; label: string; ctes: number; alerts: number }[];
}) {
  const peak = Math.max(1, ...months.map((m) => m.ctes));
  return (
    <div className="cols">
      <div className="cols-plot">
        {months.map((m, i) => (
          <div
            key={m.key}
            className="cols-group"
            title={`${m.label}: ${fmtInt(m.ctes)} CT-e(s), ${fmtInt(m.alerts)} alerta(s)`}
          >
            <div className="cols-bars">
              <span
                className="col azul"
                style={{ height: `${(m.ctes / peak) * 100}%`, animationDelay: `${i * 50}ms` }}
              />
              <span
                className="col vermelho"
                style={{ height: `${(m.alerts / peak) * 100}%`, animationDelay: `${i * 50}ms` }}
              />
            </div>
            <span className="cols-label">
              {m.label}
              <b>{fmtInt(m.ctes)}</b>
            </span>
          </div>
        ))}
      </div>
      <div className="chart-key">
        <span>
          <i className="azul" /> CT-es recebidos
        </span>
        <span>
          <i className="vermelho" /> Alertas identificados
        </span>
      </div>
    </div>
  );
}

/** Minigráfico de área que se desenha da esquerda para a direita e termina num ponto. */
export function Sparkline({ values }: { values: number[] }) {
  const W = 180;
  const H = 40;
  if (values.length < 2) return <svg className="spark" viewBox={`0 0 ${W} ${H}`} />;
  const peak = Math.max(1, ...values);
  const pts = values.map(
    (v, i) => [(i / (values.length - 1)) * (W - 6) + 3, H - 4 - (v / peak) * (H - 10)] as const,
  );
  const line = pts.map(([x, y]) => `${x},${y}`).join(" ");
  const last = pts[pts.length - 1]!;
  return (
    <svg className="spark" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
      <polygon className="spark-area" points={`3,${H} ${line} ${W - 3},${H}`} />
      <polyline className="spark-line" points={line} pathLength={1} />
      <circle className="spark-dot" cx={last[0]} cy={last[1]} r="3" />
    </svg>
  );
}
