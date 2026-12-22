import { fmtPct, type CarrierPpv } from "@/lib/ppv";

/**
 * % de frete × PPV por transportadora (gráfico de barra com marcador): a barra é o % de frete
 * sobre a mercadoria e o traço vertical é o PPV ponderado dos CT-es dela. A cor da barra e o
 * selo (com ícone e texto) dizem se ficou acima ou dentro; os números ficam escritos na linha.
 */
export function PpvCarrierChart({
  rows,
  empty,
  selected,
  onPick,
}: {
  rows: CarrierPpv[];
  empty: string;
  selected: Set<string | undefined>;
  onPick: (name: string, additive: boolean) => void;
}) {
  if (!rows.length) return <div className="empty">{empty}</div>;
  // Escala comum: o maior entre % de frete e PPV, com folga para o marcador não colar na borda.
  const max = Math.max(...rows.flatMap((r) => [r.pct ?? 0, r.limit ?? 0])) * 1.12 || 1;
  const at = (v: number | null) => `${Math.min(100, ((v ?? 0) / max) * 100)}%`;
  return (
    <>
      <div className="ppv-legend" aria-hidden="true">
        <span>
          <i className="sw dentro" /> % de frete dentro do PPV
        </span>
        <span>
          <i className="sw acima" /> % de frete acima do PPV
        </span>
        <span>
          <i className="sw marca" /> PPV
        </span>
      </div>
      <ul className="ppv-bullets" aria-label="Percentual de frete e PPV por transportadora">
        {rows.map((r) => {
          const over = r.status === "acima";
          const diff = (r.pct ?? 0) - (r.limit ?? 0);
          const title =
            `${r.name}: frete ${fmtPct(r.pct)} da mercadoria, PPV ${fmtPct(r.limit)} ` +
            `(${diff > 0 ? "+" : ""}${diff.toLocaleString("pt-BR", { maximumFractionDigits: 2 })} p.p.). ` +
            `${r.evaluated} CT-e(s) avaliados, ${r.above} acima do PPV` +
            (r.skipped ? `, ${r.skipped} sem PPV ou sem valor da mercadoria.` : ".");
          const pick = (e: React.MouseEvent) => onPick(r.name, e.ctrlKey || e.metaKey);
          return (
            <li
              key={r.name}
              className={`${over ? "acima" : "dentro"} ${selected.has(r.name) ? "on" : ""}`}
              title={title}
            >
              <button type="button" className="ppv-name" onClick={pick}>
                {r.name}
              </button>
              <span className="ppv-track" onClick={pick}>
                <span className="ppv-fill" style={{ width: at(r.pct) }} />
                <span className="ppv-mark" style={{ left: at(r.limit) }} />
              </span>
              <span className="ppv-nums">
                <b>{fmtPct(r.pct)}</b> <small>PPV {fmtPct(r.limit)}</small>
              </span>
              <span className={`ppv-chip ${over ? "acima" : "dentro"}`}>
                {over ? "▲ acima" : "✓ dentro"}
              </span>
            </li>
          );
        })}
      </ul>
    </>
  );
}
