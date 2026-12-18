import { DOMParser } from "@xmldom/xmldom";
import type { XmlParser } from "./cte-xml";

/**
 * Leitor de XML para o servidor (o Worker não tem DOMParser). Qualquer erro de formação do XML
 * interrompe a leitura, como o DOMParser do navegador faz ao gerar `parsererror`.
 */
export const serverXmlParser: XmlParser = {
  parseFromString(source, type) {
    const parser = new DOMParser({
      onError: (level, message) => {
        if (level !== "warning") throw new Error(message);
      },
    });
    return parser.parseFromString(source, type) as unknown as Document;
  },
};
