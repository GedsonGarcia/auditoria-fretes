import { z } from "zod";

/** Maior intervalo de emissão consultado de uma vez (os CT-es ficam guardados 6 meses). */
export const CTE_LIST_MAX_DAYS = 186;

/** Maior lista de chaves enviada para filtrar por fatura (com ou sem fatura). */
export const CTE_LIST_MAX_KEYS = 20_000;

const accessKey = z.string().regex(/^\d{44}$/, "Chave de acesso inválida.");
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida.")
  .refine((value) => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)), "Data inválida.");
const cnpj = z
  .string()
  .transform((value) => value.replace(/\D/g, ""))
  .refine((value) => value === "" || value.length === 14 || value.length === 11, "CNPJ inválido.")
  .optional();

export const cteListSchema = z
  .object({
    from: isoDate,
    to: isoDate,
    search: z.string().trim().max(80).optional(),
    carrierCnpj: cnpj,
    branchCnpj: cnpj,
    limit: z.number().int().min(1).max(500).optional(),
    /** Só estes CT-es (chave de 44 dígitos): filtro "com fatura" ou de uma fatura específica. */
    onlyKeys: z.array(accessKey).max(CTE_LIST_MAX_KEYS).optional(),
    /** Fora estes CT-es: filtro "sem fatura". */
    excludeKeys: z.array(accessKey).max(CTE_LIST_MAX_KEYS).optional(),
  })
  .refine((v) => v.from <= v.to, { message: "A emissão inicial deve ser anterior à final." })
  .refine(
    (v) =>
      (Date.parse(`${v.to}T00:00:00Z`) - Date.parse(`${v.from}T00:00:00Z`)) / 86_400_000 <
      CTE_LIST_MAX_DAYS,
    { message: `Consulte no máximo ${CTE_LIST_MAX_DAYS} dias de emissão por vez.` },
  );

export type CteListInput = z.input<typeof cteListSchema>;

/** Pedido aplicado na tela: filtros guardados (sem as listas de chaves, montadas na consulta). */
export type CteSearchRequest = Omit<CteListInput, "onlyKeys" | "excludeKeys"> & {
  /** Filtro de fatura: "with" (com fatura), "without" (sem fatura) ou "n:<número da fatura>". */
  invoice?: string | undefined;
};

/**
 * Termo da busca de CT-es, normalizado para o banco: números (um ou vários, separados por
 * vírgula ou espaço), chave de 44 dígitos (CT-e ou NF-e), CNPJ/CPF ou parte do nome.
 */
export type CteSearchTerm =
  | { kind: "none" }
  | { kind: "key"; key: string }
  | { kind: "document"; digits: string }
  | { kind: "numbers"; numbers: string[] }
  | { kind: "text"; text: string };

export function parseCteSearch(raw: string | undefined): CteSearchTerm {
  const value = (raw ?? "").trim();
  if (!value) return { kind: "none" };
  if (/^[\d.\-/\s,;]+$/.test(value)) {
    const compact = value.replace(/\D/g, "");
    if (compact.length === 44) return { kind: "key", key: compact };
    // CNPJ/CPF digitado com pontuação ou só os dígitos (CT-e tem no máximo 9 dígitos).
    if (/^[\d.\-/]+$/.test(value) && (compact.length === 14 || compact.length === 11))
      return { kind: "document", digits: compact };
    const numbers = [
      ...new Set(
        value
          .split(/[\s,;]+/)
          .map((part) => part.replace(/\D/g, "").replace(/^0+(?=\d)/, ""))
          .filter((part) => part.length > 0 && part.length <= 9),
      ),
    ];
    if (numbers.length) return { kind: "numbers", numbers: numbers.slice(0, 200) };
  }
  const text = value.replace(/[^\p{L}\p{N} .\-/&]/gu, "").trim();
  return text ? { kind: "text", text } : { kind: "none" };
}
