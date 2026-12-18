import Papa from "papaparse";

/**
 * Leitura e geração de planilhas sem dependências: um .xlsx é um ZIP com XMLs dentro.
 * A leitura usa o DecompressionStream nativo (navegador e Node 18+); a geração grava o ZIP
 * sem compressão. As células são lidas como texto.
 */

type ZipEntry = { name: string; method: number; size: number; offset: number };

function zipEntries(bytes: Uint8Array): ZipEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65_557); i--)
    if (view.getUint32(i, true) === 0x06054b50) {
      end = i;
      break;
    }
  if (end < 0) throw new Error("Arquivo não é uma planilha Excel (.xlsx) válida.");
  const count = view.getUint16(end + 10, true);
  let p = view.getUint32(end + 16, true);
  const entries: ZipEntry[] = [];
  for (let i = 0; i < count; i++) {
    if (view.getUint32(p, true) !== 0x02014b50) throw new Error("Planilha Excel corrompida.");
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    entries.push({
      name: new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nameLen)),
      method: view.getUint16(p + 10, true),
      size: view.getUint32(p + 20, true),
      offset: view.getUint32(p + 42, true),
    });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

async function readEntry(bytes: Uint8Array, entry: ZipEntry): Promise<string> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const start =
    entry.offset +
    30 +
    view.getUint16(entry.offset + 26, true) +
    view.getUint16(entry.offset + 28, true);
  const data = bytes.slice(start, start + entry.size);
  if (entry.method === 0) return new TextDecoder().decode(data);
  if (entry.method !== 8) throw new Error("Planilha Excel com compressão não suportada.");
  const stream = new ReadableStream<BufferSource>({
    start(controller) {
      controller.enqueue(data);
      controller.close();
    },
  }).pipeThrough(new DecompressionStream("deflate-raw"));
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

const decode = (s: string) =>
  s.replace(/&(lt|gt|quot|apos|amp|#x[0-9a-f]+|#\d+);/gi, (_, e: string) => {
    const k = e.toLowerCase();
    if (k === "lt") return "<";
    if (k === "gt") return ">";
    if (k === "quot") return '"';
    if (k === "apos") return "'";
    if (k === "amp") return "&";
    return String.fromCodePoint(k[1] === "x" ? parseInt(k.slice(2), 16) : Number(k.slice(1)));
  });
const textOf = (xml: string) =>
  [...xml.matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g)]
    .map((m) => decode(m[1] ?? ""))
    .join("");
const attr = (tag: string, name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];

/** Índice da coluna a partir da referência da célula ("C12" -> 2). */
const columnIndex = (ref: string) =>
  [...(ref.match(/^[A-Z]+/)?.[0] ?? "A")].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

/** Formatos de número embutidos do Excel que mostram percentual (0%, 0.00%). */
const PERCENT_FORMATS = new Set([9, 10]);

export type XlsxSheet = { name: string; rows: string[][] };

/**
 * Abas de um .xlsx, como texto (células vazias = ""). Com `percent`, células formatadas
 * como percentual voltam como no Excel ("0,3%" e não "0.003").
 */
export async function readXlsxSheets(
  input: ArrayBuffer | Uint8Array,
  options: { percent?: boolean; all?: boolean } = {},
): Promise<XlsxSheet[]> {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const entries = zipEntries(bytes);
  const find = (name: string) => entries.find((e) => e.name.toLowerCase() === name.toLowerCase());
  const workbook = find("xl/workbook.xml");
  const rels = find("xl/_rels/workbook.xml.rels");
  let sheets: { name: string; path: string }[] = [
    { name: "Planilha", path: "xl/worksheets/sheet1.xml" },
  ];
  if (workbook && rels) {
    const relTags = [...(await readEntry(bytes, rels)).matchAll(/<Relationship\s[^>]*>/g)].map(
      (m) => m[0],
    );
    const listed = [...(await readEntry(bytes, workbook)).matchAll(/<(?:\w+:)?sheet\s[^>]*>/g)]
      .map((m) => m[0])
      .flatMap((tag) => {
        const rid = attr(tag, "r:id");
        const target = attr(relTags.find((r) => attr(r, "Id") === rid) ?? "", "Target");
        if (!target) return [];
        const path = target.startsWith("/") ? target.slice(1) : `xl/${target}`;
        return [{ name: decode(attr(tag, "name") ?? ""), path }];
      });
    if (listed.length) sheets = listed;
  }
  if (!options.all) sheets = sheets.slice(0, 1);
  const sharedEntry = find("xl/sharedStrings.xml");
  const shared = sharedEntry
    ? [
        ...(await readEntry(bytes, sharedEntry)).matchAll(
          /<(?:\w+:)?si>([\s\S]*?)<\/(?:\w+:)?si>/g,
        ),
      ].map((m) => textOf(m[1] ?? ""))
    : [];
  // Estilos com formato percentual (embutido ou personalizado com "%").
  const percentStyles = new Set<number>();
  const stylesEntry = options.percent ? find("xl/styles.xml") : undefined;
  if (stylesEntry) {
    const styles = await readEntry(bytes, stylesEntry);
    const percentFormats = new Set(PERCENT_FORMATS);
    for (const m of styles.matchAll(/<(?:\w+:)?numFmt\s[^>]*>/g))
      if (
        decode(attr(m[0], "formatCode") ?? "")
          .replace(/"[^"]*"/g, "")
          .includes("%")
      )
        percentFormats.add(Number(attr(m[0], "numFmtId")));
    const xfs = /<(?:\w+:)?cellXfs\b[^>]*>([\s\S]*?)<\/(?:\w+:)?cellXfs>/.exec(styles)?.[1] ?? "";
    [...xfs.matchAll(/<(?:\w+:)?xf\s[^>]*>/g)].forEach((m, i) => {
      if (percentFormats.has(Number(attr(m[0], "numFmtId")))) percentStyles.add(i);
    });
  }
  const result: XlsxSheet[] = [];
  for (const { name, path } of sheets) {
    const sheet = find(path);
    if (!sheet) continue;
    const rows: string[][] = [];
    const xml = await readEntry(bytes, sheet);
    for (const rowMatch of xml.matchAll(
      /<(?:\w+:)?row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?row>)/g,
    )) {
      const rowNumber = Number(attr(rowMatch[1] ?? "", "r") ?? rows.length + 1);
      const row: string[] = [];
      let next = 0;
      for (const cell of (rowMatch[2] ?? "").matchAll(
        /<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g,
      )) {
        const tag = cell[1] ?? "";
        const ref = attr(tag, "r");
        const index = ref ? columnIndex(ref) : next;
        next = index + 1;
        const body = cell[2] ?? "";
        const type = attr(tag, "t");
        const raw = /<(?:\w+:)?v>([\s\S]*?)<\/(?:\w+:)?v>/.exec(body)?.[1];
        let value =
          type === "s"
            ? (shared[Number(raw)] ?? "")
            : type === "inlineStr"
              ? textOf(body)
              : raw === undefined
                ? ""
                : decode(raw);
        const style = Number(attr(tag, "s") ?? -1);
        if (
          percentStyles.has(style) &&
          (type === undefined || type === "n") &&
          value !== "" &&
          Number.isFinite(Number(value))
        )
          value = `${String(Math.round(Number(value) * 1e10) / 1e8).replace(".", ",")}%`;
        row[index] = value.trim();
      }
      while (rows.length < rowNumber - 1) rows.push([]);
      rows.push(Array.from(row, (v) => v ?? ""));
    }
    result.push({ name, rows });
  }
  if (!result.length) throw new Error("A planilha não tem nenhuma aba com dados.");
  return result;
}

/** Linhas da primeira aba de um .xlsx, como texto (células vazias = ""). */
export async function readXlsxRows(input: ArrayBuffer | Uint8Array): Promise<string[][]> {
  return (await readXlsxSheets(input))[0]?.rows ?? [];
}

/** Linhas de um .xlsx ou .csv (separador detectado automaticamente). */
export async function readSpreadsheetRows(file: File): Promise<string[][]> {
  if (/\.xlsx$/i.test(file.name)) return readXlsxRows(await file.arrayBuffer());
  if (/\.xls$/i.test(file.name)) throw new Error(XLS_NOT_SUPPORTED);
  return csvRows(await file.text());
}

const XLS_NOT_SUPPORTED = "Salve a planilha no formato .xlsx (Excel atual) e importe de novo.";

function csvRows(text: string): string[][] {
  const parsed = Papa.parse<string[]>(text.replace(/^\uFEFF/, ""), { skipEmptyLines: "greedy" });
  return parsed.data.map((r) => r.map((v) => String(v ?? "").trim()));
}

/**
 * Mesma leitura de `readSpreadsheetRows`, a partir do nome e do conteúdo do arquivo (usada no
 * servidor, onde a planilha chega em base64). CSV em UTF-8 ou, se não for, em Windows-1252.
 */
export async function readSpreadsheetBytes(name: string, bytes: Uint8Array): Promise<string[][]> {
  if (/\.xlsx$/i.test(name)) return readXlsxRows(bytes);
  if (/\.xls$/i.test(name)) throw new Error(XLS_NOT_SUPPORTED);
  if (!/\.csv$/i.test(name)) throw new Error("Envie a planilha em .xlsx ou .csv.");
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    text = new TextDecoder("windows-1252").decode(bytes);
  }
  return csvRows(text);
}

// ---- geração (.xlsx sem compressão) ----
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf: Uint8Array) => {
  let c = 0xffffffff;
  for (const b of buf) c = (CRC_TABLE[(c ^ b) & 0xff] ?? 0) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

function zipStore(files: { name: string; text: string }[]): Uint8Array {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name);
    const data = enc.encode(f.text);
    const crc = crc32(data);
    const local = new Uint8Array(30 + name.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, name.length, true);
    local.set(name, 30);
    const head = new Uint8Array(46 + name.length);
    const hv = new DataView(head.buffer);
    hv.setUint32(0, 0x02014b50, true);
    hv.setUint16(4, 20, true);
    hv.setUint16(6, 20, true);
    hv.setUint32(16, crc, true);
    hv.setUint32(20, data.length, true);
    hv.setUint32(24, data.length, true);
    hv.setUint16(28, name.length, true);
    hv.setUint32(42, offset, true);
    head.set(name, 46);
    parts.push(local, data);
    central.push(head);
    offset += local.length + data.length;
  }
  const centralSize = central.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  const out = new Uint8Array(offset + centralSize + 22);
  let p = 0;
  for (const part of [...parts, ...central, end]) {
    out.set(part, p);
    p += part.length;
  }
  return out;
}

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const colName = (i: number): string =>
  (i >= 26 ? colName(Math.floor(i / 26) - 1) : "") + String.fromCharCode(65 + (i % 26));

/**
 * Planilha .xlsx de uma aba, com todas as células como texto (mantém zeros à esquerda).
 * `redRows`: índices das linhas (0 = cabeçalho) escritas em vermelho.
 */
export function buildXlsx(
  sheetName: string,
  rows: string[][],
  widths: number[] = [],
  redRows: ReadonlySet<number> = new Set(),
): Uint8Array {
  const xmlHead = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
  const cols = widths.length
    ? `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" style="2" customWidth="1"/>`).join("")}</cols>`
    : "";
  const body = rows
    .map(
      (row, r) =>
        `<row r="${r + 1}">${row
          .map(
            (v, c) =>
              `<c r="${colName(c)}${r + 1}" t="inlineStr" s="${r === 0 ? 1 : redRows.has(r) ? 3 : 2}"><is><t>${esc(v)}</t></is></c>`,
          )
          .join("")}</row>`,
    )
    .join("");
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
      text: `${xmlHead}<workbook ${ns} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${esc(sheetName)}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      text: `${xmlHead}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    },
    {
      name: "xl/styles.xml",
      text: `${xmlHead}<styleSheet ${ns}><numFmts count="0"/><fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><sz val="11"/><color rgb="FFC00000"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="4"><xf/><xf fontId="1" applyFont="1" numFmtId="49" applyNumberFormat="1"/><xf numFmtId="49" applyNumberFormat="1"/><xf fontId="2" applyFont="1" numFmtId="49" applyNumberFormat="1"/></cellXfs></styleSheet>`,
    },
    {
      name: "xl/worksheets/sheet1.xml",
      text: `${xmlHead}<worksheet ${ns}>${cols}<sheetData>${body}</sheetData></worksheet>`,
    },
  ]);
}
