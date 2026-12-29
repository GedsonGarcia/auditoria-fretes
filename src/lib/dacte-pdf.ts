import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { formatCnpj } from "./cte-mapping";
import { code128c, type DacteData, type DacteParty } from "./dacte";

export const DACTE_FOOTER = "Montado com os dados do XML. Não substitui o DACTE oficial.";

const PAGE = { width: 595.28, height: 841.89 };
const MARGIN = 24;
const WIDTH = PAGE.width - MARGIN * 2;
const BOTTOM = MARGIN + 16;
const ROW = 24;

const BLUE = rgb(0, 58 / 255, 93 / 255);
const RED = rgb(206 / 255, 14 / 255, 45 / 255);
const TEXT = rgb(0.1, 0.1, 0.1);
const LABEL = rgb(75 / 255, 79 / 255, 84 / 255);
const LINE = rgb(154 / 255, 162 / 255, 165 / 255);
const BAND = rgb(0.93, 0.94, 0.95);

/** As fontes padrão do PDF só têm caracteres latinos; os demais não podem derrubar o PDF. */
const latin = (value: string) =>
  value
    .normalize("NFC")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/\s+/g, " ")
    .replace(/[^\x20-\x7e\xa0-\xff]/g, "?");

const decimal = (n: number | null, digits = 2) =>
  n === null
    ? ""
    : n.toLocaleString("pt-BR", { minimumFractionDigits: digits, maximumFractionDigits: 4 });
const money = (n: number | null) => (n === null ? "" : `R$ ${decimal(n)}`);
const cpfCnpj = (doc: string | null) =>
  doc?.length === 11
    ? doc.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4")
    : formatCnpj(doc ?? "");
const spacedKey = (key: string) => key.replace(/(\d{4})(?=\d)/g, "$1 ");

type Cell = { label: string; value?: string | null | undefined; width: number; bold?: boolean };

class Sheet {
  page!: PDFPage;
  y = 0;
  constructor(
    readonly doc: PDFDocument,
    readonly regular: PDFFont,
    readonly bold: PDFFont,
    readonly data: DacteData,
  ) {
    this.add();
  }

  private add() {
    this.page = this.doc.addPage([PAGE.width, PAGE.height]);
    this.y = PAGE.height - MARGIN;
    if (this.data.warning) {
      this.page.drawRectangle({ x: MARGIN, y: this.y - 34, width: WIDTH, height: 34, color: RED });
      this.fit(this.data.warning, MARGIN + 8, this.y - 23, WIDTH - 16, {
        size: 18,
        font: this.bold,
        color: rgb(1, 1, 1),
        center: true,
      });
      this.y -= 40;
    }
  }

  /** Garante a altura na folha; se não couber, continua em outra, com a identificação do CT-e. */
  ensure(height: number): boolean {
    if (this.y - height >= BOTTOM) return false;
    this.add();
    this.cells([
      { label: "TRANSPORTADORA", value: this.data.carrier.name, width: 0.36, bold: true },
      { label: "CT-e / SÉRIE", value: `${this.data.number} / ${this.data.series}`, width: 0.16 },
      { label: "CHAVE DE ACESSO", value: spacedKey(this.data.key), width: 0.48 },
    ]);
    return true;
  }

  /** Texto numa linha: reduz a letra até caber e só então abrevia com reticências. */
  fit(
    raw: string,
    x: number,
    y: number,
    width: number,
    opts: {
      size?: number;
      font?: PDFFont;
      color?: ReturnType<typeof rgb>;
      center?: boolean;
      right?: boolean;
    } = {},
  ) {
    const font = opts.font ?? this.regular;
    let value = latin(raw);
    let size = opts.size ?? 8;
    while (size > 5 && font.widthOfTextAtSize(value, size) > width) size -= 0.25;
    if (font.widthOfTextAtSize(value, size) > width) {
      while (value.length > 1 && font.widthOfTextAtSize(`${value}...`, size) > width)
        value = value.slice(0, -1);
      value += "...";
    }
    const free = width - font.widthOfTextAtSize(value, size);
    this.page.drawText(value, {
      x: x + (opts.center ? free / 2 : opts.right ? free : 0),
      y,
      size,
      font,
      color: opts.color ?? TEXT,
    });
  }

  box(x: number, top: number, width: number, height: number) {
    this.page.drawRectangle({
      x,
      y: top - height,
      width,
      height,
      borderColor: LINE,
      borderWidth: 0.6,
    });
  }

  cell(x: number, top: number, width: number, height: number, c: Omit<Cell, "width">) {
    this.box(x, top, width, height);
    this.fit(c.label, x + 3, top - 7.5, width - 6, { size: 5.5, color: LABEL });
    if (c.value)
      this.fit(c.value, x + 3, top - 18.5, width - 6, {
        size: 8.5,
        font: c.bold ? this.bold : this.regular,
      });
  }

  /** Linha de campos; `width` é a fração da largura útil. */
  cells(list: Cell[]) {
    this.ensure(ROW);
    let x = MARGIN;
    for (const c of list) {
      this.cell(x, this.y, c.width * WIDTH, ROW, c);
      x += c.width * WIDTH;
    }
    this.y -= ROW;
  }

  title(label: string, following = ROW) {
    this.ensure(13 + following);
    this.page.drawRectangle({
      x: MARGIN,
      y: this.y - 13,
      width: WIDTH,
      height: 13,
      color: BAND,
      borderColor: LINE,
      borderWidth: 0.6,
    });
    this.fit(label, MARGIN + 3, this.y - 9.5, WIDTH - 6, { size: 7, font: this.bold, color: BLUE });
    this.y -= 13;
  }

  party(label: string, p: DacteParty) {
    this.title(label, ROW * 2);
    this.cells([
      { label: "NOME", value: p.name, width: 0.55, bold: true },
      { label: "CNPJ / CPF", value: cpfCnpj(p.doc), width: 0.25 },
      { label: "INSCRIÇÃO ESTADUAL", width: 0.2 },
    ]);
    this.cells([
      { label: "ENDEREÇO", width: 0.4 },
      { label: "MUNICÍPIO", value: p.city, width: 0.3 },
      { label: "UF", value: p.state, width: 0.08 },
      { label: "CEP", value: p.cep?.replace(/^(\d{5})(\d{3})$/, "$1-$2"), width: 0.22 },
    ]);
  }

  /** Lista em colunas que continua em outra folha sem cortar linha; repete o título. */
  list(label: string, columns: number, items: ((x: number, y: number, width: number) => void)[]) {
    const height = 12;
    const width = WIDTH / columns;
    this.title(label, height);
    if (!items.length) {
      this.box(MARGIN, this.y, WIDTH, height);
      this.y -= height;
    }
    for (let i = 0; i < items.length; i += columns) {
      if (this.y - height < BOTTOM) {
        this.ensure(height);
        this.title(`${label} (continuação)`, height);
      }
      for (let c = 0; c < columns; c++) {
        const x = MARGIN + c * width;
        this.box(x, this.y, width, height);
        items[i + c]?.(x + 3, this.y - 8.5, width - 6);
      }
      this.y -= height;
    }
  }

  barcode(x: number, y: number, width: number, height: number) {
    const bars = code128c(this.data.key);
    const unit = width / bars.reduce((a, b) => a + b, 0);
    let at = x;
    bars.forEach((w, i) => {
      if (i % 2 === 0)
        this.page.drawRectangle({ x: at, y, width: w * unit, height, color: rgb(0, 0, 0) });
      at += w * unit;
    });
  }
}

/** Gera o DACTE em PDF A4 retrato. */
export async function renderDactePdf(d: DacteData): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(latin(`DACTE CT-e ${d.number}`));
  doc.setLanguage("pt-BR");
  const s = new Sheet(
    doc,
    await doc.embedFont(StandardFonts.Helvetica),
    await doc.embedFont(StandardFonts.HelveticaBold),
    d,
  );

  // Transportadora e quadro DACTE.
  const left = WIDTH * 0.42;
  const right = WIDTH - left;
  const rx = MARGIN + left;
  const top = s.y;
  s.box(MARGIN, top, left, 74);
  s.fit("TRANSPORTADORA", MARGIN + 3, top - 7.5, left - 6, { size: 5.5, color: LABEL });
  s.fit(d.carrier.name ?? "", MARGIN + 6, top - 30, left - 12, { size: 12, font: s.bold });
  s.fit(`CNPJ: ${cpfCnpj(d.carrier.doc)}`, MARGIN + 6, top - 46, left - 12, { size: 9 });
  s.fit("IE:", MARGIN + 6, top - 60, left - 12, { size: 9 });
  s.box(rx, top, right, 50);
  s.fit("DACTE", rx + 6, top - 22, right - 12, {
    size: 18,
    font: s.bold,
    color: BLUE,
    center: true,
  });
  s.fit(
    "Documento Auxiliar do Conhecimento de Transporte Eletrônico",
    rx + 6,
    top - 38,
    right - 12,
    {
      size: 8,
      center: true,
    },
  );
  let x = rx;
  for (const [label, value, share] of [
    ["MODAL", "", 0.2],
    ["MODELO", d.model, 0.13],
    ["SÉRIE", d.series, 0.12],
    ["NÚMERO", d.number, 0.2],
    ["EMISSÃO", d.issuedAt, 0.35],
  ] as const) {
    s.cell(x, top - 50, right * share, ROW, { label, value, bold: label === "NÚMERO" });
    x += right * share;
  }
  s.y = top - 74;

  // Código de barras com margem branca dos dois lados, para o leitor.
  s.box(MARGIN, s.y, WIDTH, 60);
  s.barcode(MARGIN + 90, s.y - 42, WIDTH - 180, 36);
  s.fit(spacedKey(d.key), MARGIN + 6, s.y - 54, WIDTH - 12, {
    size: 9,
    font: s.bold,
    center: true,
  });
  s.y -= 60;

  s.cells([
    { label: "TIPO DO CT-e", value: d.type, width: 0.2 },
    { label: "TIPO DO SERVIÇO", width: 0.2 },
    { label: "TOMADOR DO SERVIÇO", value: d.payer.name, width: 0.35 },
    { label: "PROTOCOLO DE AUTORIZAÇÃO", width: 0.25 },
  ]);
  s.cells([
    { label: "CFOP", value: d.cfop, width: 0.15 },
    { label: "NATUREZA DA OPERAÇÃO", width: 0.85 },
  ]);
  s.cells([
    { label: "INÍCIO DA PRESTAÇÃO", value: d.start, width: 0.5 },
    { label: "TÉRMINO DA PRESTAÇÃO", value: d.end, width: 0.5 },
  ]);
  s.party("REMETENTE", d.sender);
  s.party("DESTINATÁRIO", d.recipient);
  s.party("TOMADOR DO SERVIÇO", d.payer);

  s.title("CARGA");
  s.cells([
    { label: "PRODUTO PREDOMINANTE", width: 0.4 },
    { label: "OUTRAS CARACTERÍSTICAS", width: 0.35 },
    { label: "VALOR TOTAL DA CARGA", value: money(d.cargoValue), width: 0.25 },
  ]);
  s.list(
    "PESO E VOLUMES",
    3,
    d.quantities.map((q) => (cx, cy, w) => {
      s.fit(q.type, cx, cy, w * 0.52, { size: 7 });
      s.fit(`${decimal(q.value, 0)} ${q.unit}`, cx + w * 0.54, cy, w * 0.46, {
        size: 7,
        font: s.bold,
        right: true,
      });
    }),
  );
  s.list(
    "COMPOSIÇÃO DO VALOR DO SERVIÇO",
    3,
    d.components.map((c) => (cx, cy, w) => {
      s.fit(c.name, cx, cy, w * 0.58, { size: 7 });
      s.fit(money(c.value), cx + w * 0.6, cy, w * 0.4, { size: 7, font: s.bold, right: true });
    }),
  );
  s.cells([
    { label: "VALOR TOTAL DO SERVIÇO", value: money(d.total), width: 0.5, bold: true },
    { label: "VALOR A RECEBER", value: money(d.receivable), width: 0.5, bold: true },
  ]);

  s.title("IMPOSTOS");
  s.cells([
    { label: "CST", value: d.icms.cst, width: 0.1 },
    { label: "BASE DE CÁLCULO DO ICMS", value: money(d.icms.base), width: 0.22 },
    {
      label: "ALÍQUOTA DO ICMS",
      value: d.icms.rate === null ? "" : `${decimal(d.icms.rate)}%`,
      width: 0.14,
    },
    { label: "VALOR DO ICMS", value: money(d.icms.value), width: 0.18 },
    { label: "VALOR DO IBS", width: 0.18 },
    { label: "VALOR DA CBS", width: 0.18 },
  ]);

  s.list(
    "DOCUMENTOS ORIGINÁRIOS (NF-e): NÚMERO / SÉRIE E CHAVE DE ACESSO",
    2,
    d.invoices.map((n) => (cx, cy, w) => {
      s.fit(`${n.number} / ${n.series}`, cx, cy, 52, { size: 7, font: s.bold });
      s.fit(n.key, cx + 56, cy, w - 56, { size: 7 });
    }),
  );
  s.title("OBSERVAÇÕES", 30);
  s.box(MARGIN, s.y, WIDTH, 30);

  const pages = doc.getPages();
  pages.forEach((page, i) => {
    s.page = page;
    s.fit(DACTE_FOOTER, MARGIN, MARGIN, WIDTH * 0.75, { size: 7, color: LABEL });
    s.fit(`Folha ${i + 1}/${pages.length}`, MARGIN + WIDTH * 0.75, MARGIN, WIDTH * 0.25, {
      size: 7,
      color: LABEL,
      right: true,
    });
  });
  return doc.save();
}
