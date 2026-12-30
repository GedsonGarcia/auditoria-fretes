import { DOMParser as XmldomParser } from "@xmldom/xmldom";

/**
 * O leitor de XML do portal usa o DOMParser do navegador, que o Node não tem. Qualquer erro de
 * formação interrompe a leitura (o portal trata como "arquivo não é um XML válido").
 */
export class NodeDomParser {
  parseFromString(source: string, type: string): Document {
    const dom = new XmldomParser({
      onError: (level, message) => {
        if (level !== "warning") throw new Error(message);
      },
    }).parseFromString(source, type) as unknown as Document;
    if (!dom.documentElement) throw new Error("XML vazio");
    return dom;
  }
}

export function installDomParser() {
  (globalThis as { DOMParser?: unknown }).DOMParser ??= NodeDomParser;
}
