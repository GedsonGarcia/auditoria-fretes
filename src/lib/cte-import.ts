import { parseCteXml, type ImportedCte, type XmlParser } from "./cte-xml";
import { readZip } from "./zip-reader";

export type XmlFile = { name: string; text: string };
export type RejectedXml = { name: string; error: string };
export type CollectedCtes = { ctes: ImportedCte[]; rejected: RejectedXml[]; duplicates: number };

/** Decodifica o XML respeitando a codificação declarada (UTF-8 por padrão). */
export function decodeXml(data: Uint8Array): string {
  const head = new TextDecoder("latin1").decode(data.subarray(0, 200));
  const declared = /encoding=["']([\w-]+)["']/i.exec(head)?.[1]?.toLowerCase();
  const latin = declared === "iso-8859-1" || declared === "windows-1252" || declared === "latin1";
  return new TextDecoder(latin ? "latin1" : "utf-8").decode(data);
}

/** Abre os arquivos escolhidos: cada .xml, e os .xml de dentro de cada .zip. */
export async function readXmlFiles(
  files: File[],
): Promise<{ xmls: XmlFile[]; rejected: RejectedXml[] }> {
  const xmls: XmlFile[] = [];
  const rejected: RejectedXml[] = [];
  for (const file of files) {
    try {
      const buffer = await file.arrayBuffer();
      if (/\.zip$/i.test(file.name)) {
        const entries = await readZip(buffer);
        if (!entries.length) rejected.push({ name: file.name, error: "ZIP sem arquivos XML" });
        for (const e of entries)
          xmls.push({ name: `${file.name} › ${e.name}`, text: decodeXml(e.data) });
      } else if (/\.xml$/i.test(file.name)) {
        xmls.push({ name: file.name, text: decodeXml(new Uint8Array(buffer)) });
      } else rejected.push({ name: file.name, error: "envie arquivos .xml ou .zip" });
    } catch (error) {
      rejected.push({
        name: file.name,
        error: error instanceof Error ? error.message : "não foi possível abrir o arquivo",
      });
    }
  }
  return { xmls, rejected };
}

/** Lê os XMLs e separa os CT-es válidos (um por chave) dos arquivos recusados, com o motivo. */
export function collectCtes(xmls: XmlFile[], parser?: XmlParser): CollectedCtes {
  const byKey = new Map<string, ImportedCte>();
  const rejected: RejectedXml[] = [];
  let duplicates = 0;
  for (const file of xmls) {
    const result = parseCteXml(file.text, parser);
    if (!result.ok) {
      rejected.push({ name: file.name, error: result.error });
      continue;
    }
    if (byKey.has(result.cte.access_key)) duplicates++;
    byKey.set(result.cte.access_key, result.cte);
  }
  return { ctes: [...byKey.values()], rejected, duplicates };
}

/** Agrupa os motivos de recusa para o resumo da importação ("motivo: N arquivo(s)"). */
export function summarizeRejections(
  rejected: RejectedXml[],
): { error: string; count: number; examples: string[] }[] {
  const groups = new Map<string, string[]>();
  for (const r of rejected) {
    const key = r.error.replace(/\s*\(.*\)$/, "");
    groups.set(key, [...(groups.get(key) ?? []), r.name]);
  }
  return [...groups.entries()]
    .map(([error, names]) => ({ error, count: names.length, examples: names.slice(0, 3) }))
    .sort((a, b) => b.count - a.count);
}
