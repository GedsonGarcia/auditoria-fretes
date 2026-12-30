import type { Cell, CellStyle, Range, StyledSheet } from "./xlsx-styled";
import {
  alertCell,
  INVOICE_CTE_COLUMNS,
  invoiceCteTotals,
  type InvoiceCteRow,
} from "./invoice-cte-sheet";

/**
 * Relatório em Excel do botão Ver CT-es, com o mesmo visual da janela: título da fatura,
 * cartões de totais (fatura, auditado, diferença e % de frete geral), aviso de PPV e a tabela
 * dos CT-es (alertas em vermelho primeiro e linha de total).
 */

const AZUL = "003A5D";
const VERDE = "3DAE2B";
const VERDE_TEXTO = "2B7A1F";
const VERMELHO = "CE0E2D";
const CINZA = "4B4F54";
const CINZA_CLARO = "6B7378";
const LINHA = "D5DDE2";
const FUNDO_AUDITORIA = "F1F6F4";
const FUNDO_CABECALHO = "F3F6F8";

export type InvoiceCteReportInput = {
  invoiceNumber: string;
  carrier: string;
  /** Linha abaixo do título, ex.: "8 de 8 CT-e(s) importado(s) · 2 CT-es com alerta". */
  description: string;
  rows: InvoiceCteRow[];
  /** Aviso de PPV da fatura, quando houver (texto e se está acima do limite). */
  ppv?: { text: string; over: boolean } | null;
  generatedAt?: Date;
};

const COLS = INVOICE_CTE_COLUMNS.length;
const WIDTHS = [11, 17, 44, 22, 9, 22, 18, 14, 15, 15, 10, 27, 46];
/** Colunas da tabela (índices em INVOICE_CTE_COLUMNS). */
const C = {
  number: 0,
  issued: 1,
  recipient: 2,
  invoices: 3,
  uf: 4,
  city: 5,
  merchandise: 6,
  weight: 7,
  freight: 8,
  audited: 9,
  pct: 10,
  ppv: 11,
  alert: 12,
};

const brlOrDash = (v: number | null, s: CellStyle): Cell =>
  v === null ? { v: "—", s: { ...s, align: "right" } } : { v, s: { ...s, format: "brl" } };

export function buildInvoiceCteReport(input: InvoiceCteReportInput): StyledSheet {
  const t = invoiceCteTotals(input.rows);
  const rows: (Cell | null)[][] = [];
  const merges: Range[] = [];
  const heights: Record<number, number> = {};
  const full = (r: number) => merges.push({ r1: r, c1: 0, r2: r, c2: COLS - 1 });
  const line = (cells: (Cell | null)[]) => {
    rows.push(cells);
    return rows.length - 1;
  };
  const blank = (h?: number) => {
    const r = line([]);
    if (h) heights[r] = h;
  };

  // Cabeçalho do relatório.
  full(line([{ v: "CT-ES DA FATURA", s: { bold: true, size: 9, color: VERDE } }]));
  const title = line([
    { v: `Fatura ${input.invoiceNumber}`, s: { bold: true, size: 18, color: AZUL } },
  ]);
  heights[title] = 28;
  full(title);
  full(
    line([
      {
        v: [input.carrier, input.description].filter(Boolean).join(" · "),
        s: { size: 11, color: CINZA },
      },
    ]),
  );
  const when = input.generatedAt ?? new Date();
  full(
    line([
      {
        v: `Gerado em ${when.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })} · Auditoria Inteligente de Fretes · Rede ANCORA`,
        s: { italic: true, size: 9, color: CINZA_CLARO },
      },
    ]),
  );
  blank(8);

  // Cartões de totais: 4 cartões de 3 colunas cada.
  const diffOk = Math.abs(t.difference) <= 0.01;
  const partial = t.auditedCount < t.total;
  const cards: {
    label: string;
    value: Cell["v"];
    format?: CellStyle["format"];
    color: string;
    sub: string;
  }[] = [
    {
      label: "TOTAL DA FATURA",
      value: t.charged,
      format: "brl",
      color: CINZA,
      sub: `frete cobrado em ${t.total} CT-e${t.total === 1 ? "" : "s"}`,
    },
    {
      label: "TOTAL AUDITADO",
      value: t.audited,
      format: "brl",
      color: CINZA,
      sub: partial
        ? `pela tabela em ${t.auditedCount} de ${t.total} CT-es`
        : "pela tabela comercial",
    },
    {
      label: "DIFERENÇA",
      value: t.difference,
      format: "brl",
      color: diffOk ? VERDE_TEXTO : t.difference > 0 ? VERMELHO : AZUL,
      sub:
        (diffOk
          ? "cobrado confere com a tabela"
          : t.difference > 0
            ? "cobrado acima da tabela"
            : "cobrado abaixo da tabela") +
        (partial && t.auditedCount ? " (só CT-es auditados)" : ""),
    },
    {
      label: "% DE FRETE GERAL",
      value: t.freightPct ?? "—",
      format: t.freightPct === null ? "text" : "pct",
      color: CINZA,
      sub:
        t.freightPct === null
          ? "sem valor da mercadoria nos CT-es"
          : `frete ÷ mercadoria em ${t.pctCount} CT-e${t.pctCount === 1 ? "" : "s"}`,
    },
  ];
  // Divide as colunas entre os cartões; as que sobram vão para os últimos.
  const width = Math.floor(COLS / cards.length);
  const extra = COLS % cards.length;
  const cardRows = [line([]), line([]), line([])];
  heights[cardRows[1]!] = 26;
  cards.forEach((card, i) => {
    const skip = Math.max(0, i - (cards.length - extra));
    const c1 = i * width + skip;
    const c2 = c1 + width - 1 + (i >= cards.length - extra ? 1 : 0);
    for (let k = 0; k < 3; k++) {
      const r = cardRows[k]!;
      for (let c = c1; c <= c2; c++) {
        const border = { left: c === c1, right: c === c2, top: k === 0, bottom: k === 2 };
        const base: CellStyle = { border, borderColor: LINHA, indent: 1 };
        const cell: Cell =
          c !== c1
            ? { v: null, s: base }
            : k === 0
              ? { v: card.label, s: { ...base, bold: true, size: 9, color: CINZA } }
              : k === 1
                ? {
                    v: card.value,
                    s: {
                      ...base,
                      bold: true,
                      size: 16,
                      color: card.color,
                      format: card.format ?? "text",
                      align: "left",
                    },
                  }
                : { v: card.sub, s: { ...base, size: 9, color: CINZA_CLARO } };
        (rows[r] as (Cell | null)[])[c] = cell;
      }
      merges.push({ r1: r, c1, r2: r, c2 });
    }
  });
  blank(8);

  if (input.ppv) {
    const r = line([
      {
        v: input.ppv.text,
        s: {
          size: 10,
          color: CINZA,
          fill: "EEF3F5",
          border: { left: true },
          medium: true,
          borderColor: input.ppv.over ? VERMELHO : VERDE,
          wrap: true,
          indent: 1,
        },
      },
    ]);
    heights[r] = 30;
    full(r);
    blank(6);
  }
  full(
    line([
      {
        v: "CT-es ordenados por destinatário (A–Z); os com alerta ficam em vermelho. A diferença é cobrado − auditado.",
        s: { size: 9, color: CINZA_CLARO },
      },
    ]),
  );

  // Tabela.
  const header = line(
    INVOICE_CTE_COLUMNS.map((name, c) => ({
      v: name.toUpperCase(),
      s: {
        bold: true,
        size: 9,
        color: AZUL,
        fill: c === C.audited ? "E4F2E1" : FUNDO_CABECALHO,
        border: { bottom: true },
        borderColor: AZUL,
        wrap: true,
        align: c >= C.merchandise && c <= C.pct ? "right" : "left",
      },
    })),
  );
  heights[header] = 30;
  const first = rows.length;
  for (const r of input.rows) {
    const color = r.alert ? VERMELHO : CINZA;
    const s: CellStyle = { size: 10, color, border: { bottom: true }, borderColor: "E3E8EB" };
    const audit: CellStyle = { ...s, fill: FUNDO_AUDITORIA };
    line([
      { v: r.number, s: { ...s, bold: true, color: r.alert ? VERMELHO : AZUL } },
      { v: r.issuedAt || "—", s },
      { v: r.recipient || "—", s },
      { v: r.invoices || "—", s: { ...s, wrap: true } },
      { v: r.state || "—", s },
      { v: r.city || "—", s },
      brlOrDash(r.merchandiseValue, s),
      { v: r.weight || "—", s: { ...s, align: "right" } },
      brlOrDash(r.freightValue, s),
      r.auditedValue === null
        ? { v: r.audited || "—", s: { ...audit, align: "right" } }
        : { v: r.auditedValue, s: { ...audit, format: "brl" } },
      r.freightPct === null
        ? { v: "—", s: { ...s, align: "right" } }
        : { v: r.freightPct, s: { ...s, format: "pct" } },
      { v: r.ppvText || "—", s: { ...s, color: r.ppv?.status === "acima" ? VERMELHO : color } },
      { v: alertCell(r) || "—", s: { ...s, wrap: true } },
    ]);
  }
  const last = rows.length - 1;
  const tot: CellStyle = {
    bold: true,
    size: 10,
    color: AZUL,
    border: { top: true },
    medium: true,
    borderColor: AZUL,
  };
  line([
    { v: "Total", s: tot },
    ...Array.from({ length: C.merchandise - 1 }, () => ({ v: null, s: tot })),
    t.pctCount ? { v: t.merchandise, s: { ...tot, format: "brl" as const } } : { v: "—", s: tot },
    { v: null, s: tot },
    { v: t.charged, s: { ...tot, format: "brl" } },
    { v: t.audited, s: { ...tot, format: "brl", fill: FUNDO_AUDITORIA } },
    t.freightPct === null ? { v: "—", s: tot } : { v: t.freightPct, s: { ...tot, format: "pct" } },
    { v: null, s: tot },
    {
      v: partial ? `${t.auditedCount} de ${t.total} CT-es auditados` : "",
      s: tot,
    },
  ]);

  return {
    name: "CT-es da fatura",
    rows,
    widths: WIDTHS,
    heights,
    merges,
    freezeRow: header + 1,
    ...(last >= first ? { autoFilter: { r1: header, c1: 0, r2: last, c2: COLS - 1 } } : {}),
  };
}
