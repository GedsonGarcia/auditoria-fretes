import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import type { Cell, TableSource } from "./table-import";

/** Trecho de texto de uma página do PDF, com posição (origem no canto inferior esquerdo). */
export type PdfItem = { str: string; x: number; y: number; w: number; h: number };

/**
 * Remonta as linhas da página: agrupa os trechos pela altura (y) e junta, numa mesma
 * célula, os trechos separados por um espaço pequeno. Espaços maiores separam colunas.
 */
export function itemsToRows(items: PdfItem[]): Cell[][] {
  const visible = items.filter((i) => i.str.trim());
  const lines: { y: number; h: number; items: PdfItem[] }[] = [];
  for (const item of [...visible].sort((a, b) => b.y - a.y || a.x - b.x)) {
    const tolerance = Math.max(2, (item.h || 8) * 0.45);
    const line = lines.find((l) => Math.abs(l.y - item.y) <= tolerance);
    if (line) line.items.push(item);
    else lines.push({ y: item.y, h: item.h, items: [item] });
  }
  return lines.map((line) => {
    const sorted = line.items.sort((a, b) => a.x - b.x);
    const cells: Cell[] = [];
    for (const item of sorted) {
      const last = cells.at(-1);
      const gap = last ? item.x - last.x1 : Infinity;
      // Até ~1 espaço entre palavras = mesma célula; mais que isso = outra coluna.
      const space = Math.max(1.5, (item.h || line.h || 8) * 0.35);
      if (last && gap <= space) {
        last.text = `${last.text}${gap > 0.8 && !last.text.endsWith(" ") ? " " : ""}${item.str}`;
        last.x1 = Math.max(last.x1, item.x + item.w);
      } else cells.push({ text: item.str, x0: item.x, x1: item.x + item.w });
    }
    return cells.map((c) => ({ ...c, text: c.text.replace(/\s+/g, " ").trim() }));
  });
}

/** Lê o texto de um PDF no navegador (PDF digitalizado, só imagem, não tem texto). */
export async function readPdfTable(file: File): Promise<TableSource[]> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  const doc = await task.promise;
  const pages: TableSource[] = [];
  try {
    for (let p = 1; p <= Math.min(doc.numPages, 30); p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      const items: PdfItem[] = [];
      for (const it of content.items) {
        if (!("str" in it)) continue;
        const [, , , d = 0, e = 0, f = 0] = it.transform as number[];
        items.push({ str: it.str, x: e, y: f, w: it.width, h: Math.abs(d) || it.height });
      }
      pages.push({ name: `Página ${p}`, rows: itemsToRows(items) });
    }
  } finally {
    await task.destroy();
  }
  if (!pages.some((p) => p.rows.length))
    throw new Error(
      "O PDF não tem texto (provavelmente é digitalizado). Peça a tabela em Excel ou em PDF gerado pelo sistema.",
    );
  return pages;
}
