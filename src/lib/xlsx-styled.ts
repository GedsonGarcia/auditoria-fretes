import { zipStore } from "./xlsx";

/**
 * Planilha .xlsx com formatação (cores, bordas, mesclagens e números em R$ / %), usada nos
 * relatórios que precisam sair com o mesmo visual da tela. Os estilos são descritos por célula
 * e deduplicados em fontes, preenchimentos, bordas e formatos do styles.xml.
 */

export type CellStyle = {
  bold?: boolean;
  italic?: boolean;
  size?: number;
  /** Cor do texto em hexadecimal, ex.: "003A5D". */
  color?: string;
  /** Cor de fundo em hexadecimal. */
  fill?: string;
  /** Bordas dos lados indicados (finas; médias com `medium`). */
  border?: { top?: boolean; bottom?: boolean; left?: boolean; right?: boolean };
  borderColor?: string;
  medium?: boolean;
  /** Formato numérico: moeda, percentual (valor em fração: 0,025 = 2,5%), peso ou texto. */
  format?: "brl" | "pct" | "kg" | "text";
  align?: "left" | "center" | "right";
  vertical?: "top" | "center" | "bottom";
  wrap?: boolean;
  /** Recuo do texto (em níveis do Excel). */
  indent?: number;
};

export type Cell = { v: string | number | null; s?: CellStyle };
export type Range = { r1: number; c1: number; r2: number; c2: number };

export type StyledSheet = {
  name: string;
  rows: (Cell | null)[][];
  widths?: number[];
  /** Altura de linhas específicas (índice 0 = primeira linha). */
  heights?: Record<number, number>;
  merges?: Range[];
  /** Congela as linhas acima desta (ex.: até o cabeçalho da tabela). */
  freezeRow?: number;
  /** Filtro automático no intervalo da tabela. */
  autoFilter?: Range;
};

const FORMATS: Record<NonNullable<CellStyle["format"]>, { id: number; code?: string }> = {
  text: { id: 49 },
  brl: { id: 164, code: '"R$" #,##0.00;[Red]-"R$" #,##0.00' },
  pct: { id: 165, code: "0.00%" },
  kg: { id: 166, code: '#,##0.00 "kg"' },
};

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const colName = (i: number): string =>
  (i >= 26 ? colName(Math.floor(i / 26) - 1) : "") + String.fromCharCode(65 + (i % 26));
const ref = (r: number, c: number) => `${colName(c)}${r + 1}`;

/** Lista de trechos XML sem repetição; o índice é o id usado no styles.xml. */
class Registry {
  private items: string[];
  constructor(defaults: string[]) {
    this.items = [...defaults];
  }
  id(xml: string) {
    const i = this.items.indexOf(xml);
    if (i >= 0) return i;
    this.items.push(xml);
    return this.items.length - 1;
  }
  get xml() {
    return this.items.join("");
  }
  get count() {
    return this.items.length;
  }
}

export function buildStyledXlsx(sheet: StyledSheet): Uint8Array {
  const fonts = new Registry(['<font><sz val="10"/><name val="Calibri"/></font>']);
  const fills = new Registry([
    '<fill><patternFill patternType="none"/></fill>',
    '<fill><patternFill patternType="gray125"/></fill>',
  ]);
  const borders = new Registry(["<border><left/><right/><top/><bottom/><diagonal/></border>"]);
  const xfs = new Registry(["<xf/>"]);

  const styleId = (s: CellStyle | undefined) => {
    if (!s) return 0;
    const font = fonts.id(
      `<font>${s.bold ? "<b/>" : ""}${s.italic ? "<i/>" : ""}<sz val="${s.size ?? 10}"/>${s.color ? `<color rgb="FF${s.color}"/>` : ""}<name val="Calibri"/></font>`,
    );
    const fill = s.fill
      ? fills.id(
          `<fill><patternFill patternType="solid"><fgColor rgb="FF${s.fill}"/><bgColor indexed="64"/></patternFill></fill>`,
        )
      : 0;
    const b = s.border ?? {};
    const side = (name: string, on?: boolean) =>
      on
        ? `<${name} style="${s.medium ? "medium" : "thin"}"><color rgb="FF${s.borderColor ?? "D5DDE2"}"/></${name}>`
        : `<${name}/>`;
    const border = borders.id(
      `<border>${side("left", b.left)}${side("right", b.right)}${side("top", b.top)}${side("bottom", b.bottom)}<diagonal/></border>`,
    );
    const fmt = FORMATS[s.format ?? "text"].id;
    const align = `<alignment${s.align ? ` horizontal="${s.align}"` : ""} vertical="${s.vertical ?? "center"}"${s.wrap ? ' wrapText="1"' : ""}${s.indent ? ` indent="${s.indent}"` : ""}/>`;
    return xfs.id(
      `<xf numFmtId="${fmt}" fontId="${font}" fillId="${fill}" borderId="${border}" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">${align}</xf>`,
    );
  };

  const body = sheet.rows
    .map((row, r) => {
      const h = sheet.heights?.[r];
      const cells = row
        .map((cell, c) => {
          if (!cell) return "";
          const s = styleId(cell.s);
          if (cell.v === null || cell.v === "") return `<c r="${ref(r, c)}" s="${s}"/>`;
          if (typeof cell.v === "number")
            return Number.isFinite(cell.v)
              ? `<c r="${ref(r, c)}" s="${s}"><v>${cell.v}</v></c>`
              : `<c r="${ref(r, c)}" s="${s}"/>`;
          return `<c r="${ref(r, c)}" t="inlineStr" s="${s}"><is><t xml:space="preserve">${esc(cell.v)}</t></is></c>`;
        })
        .join("");
      return `<row r="${r + 1}"${h ? ` ht="${h}" customHeight="1"` : ""}>${cells}</row>`;
    })
    .join("");

  const xmlHead = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
  const sheetName = esc(sheet.name.slice(0, 31));
  const cols = sheet.widths?.length
    ? `<cols>${sheet.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>`
    : "";
  const view = sheet.freezeRow
    ? `<sheetView workbookViewId="0" showGridLines="0"><pane ySplit="${sheet.freezeRow}" topLeftCell="A${sheet.freezeRow + 1}" activePane="bottomLeft" state="frozen"/></sheetView>`
    : '<sheetView workbookViewId="0" showGridLines="0"/>';
  const merges = sheet.merges?.length
    ? `<mergeCells count="${sheet.merges.length}">${sheet.merges.map((m) => `<mergeCell ref="${ref(m.r1, m.c1)}:${ref(m.r2, m.c2)}"/>`).join("")}</mergeCells>`
    : "";
  const f = sheet.autoFilter;
  const filter = f ? `<autoFilter ref="${ref(f.r1, f.c1)}:${ref(f.r2, f.c2)}"/>` : "";
  const defined = f
    ? `<definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">'${sheetName}'!$${colName(f.c1)}$${f.r1 + 1}:$${colName(f.c2)}$${f.r2 + 1}</definedName></definedNames>`
    : "";
  const numFmts = Object.values(FORMATS).filter((x) => x.code);
  const styles = `${xmlHead}<styleSheet ${ns}><numFmts count="${numFmts.length}">${numFmts.map((x) => `<numFmt numFmtId="${x.id}" formatCode="${esc(x.code ?? "")}"/>`).join("")}</numFmts><fonts count="${fonts.count}">${fonts.xml}</fonts><fills count="${fills.count}">${fills.xml}</fills><borders count="${borders.count}">${borders.xml}</borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="${xfs.count}">${xfs.xml}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  // Ordem exigida pelo esquema: sheetPr, sheetViews, cols, sheetData, autoFilter, mergeCells,
  // pageMargins, pageSetup.
  const worksheet = `${xmlHead}<worksheet ${ns}><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews>${view}</sheetViews>${cols}<sheetData>${body}</sheetData>${filter}${merges}<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/><pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>`;

  return zipStore([
    {
      name: "[Content_Types].xml",
      text: `${xmlHead}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
    },
    {
      name: "_rels/.rels",
      text: `${xmlHead}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    },
    {
      name: "xl/workbook.xml",
      text: `${xmlHead}<workbook ${ns} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${sheetName}" sheetId="1" r:id="rId1"/></sheets>${defined}</workbook>`,
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      text: `${xmlHead}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    },
    { name: "xl/styles.xml", text: styles },
    { name: "xl/worksheets/sheet1.xml", text: worksheet },
  ]);
}
