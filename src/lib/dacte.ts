import { recipientCep, type ImportedCteRow } from "./cte-imported";

/**
 * Dados do DACTE remontado a partir do que o portal guarda do XML do CT-e (imported_ctes).
 * Campo que o portal não guarda (endereços, IE, protocolo, modal, veículo…) fica nulo e sai
 * em branco no PDF: nada é estimado nem completado por dedução.
 */

export type DacteRow = ImportedCteRow & {
  series: string | null;
  cte_type: string | null;
  protocol_status: string | null;
  receivable: number | null;
};

export type DacteParty = {
  name: string | null;
  doc: string | null;
  city: string | null;
  state: string | null;
  cep: string | null;
};

export type DacteData = {
  key: string;
  model: string;
  series: string;
  number: string;
  issuedAt: string;
  type: string | null;
  cfop: string | null;
  /** Aviso no topo quando o CT-e não consta como autorizado. */
  warning: string | null;
  carrier: DacteParty;
  sender: DacteParty;
  recipient: DacteParty;
  payer: DacteParty;
  start: string | null;
  end: string | null;
  cargoValue: number | null;
  quantities: { type: string; unit: string; value: number }[];
  components: { name: string; value: number }[];
  total: number | null;
  receivable: number | null;
  icms: { cst: string | null; base: number | null; rate: number | null; value: number | null };
  invoices: { key: string; number: string; series: string }[];
  /** Conferências que não bateram, em linguagem do usuário. Vazio = tudo certo. */
  problems: string[];
};

const CTE_TYPES: Record<string, string> = {
  "0": "Normal",
  "1": "Complemento de valores",
  "2": "Anulação",
  "3": "Substituição",
};
const UNITS: Record<string, string> = {
  "00": "M3",
  "01": "KG",
  "02": "TON",
  "03": "UN",
  "04": "L",
  "05": "MMBTU",
};

const digits = (v: string | null | undefined) => (v ?? "").replace(/\D/g, "");
const noZeros = (v: string) => v.replace(/^0+(?=\d)/, "");
const place = (city: string | null, state: string | null) =>
  [city, state].filter(Boolean).join(" - ") || null;
const brl = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const objects = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.filter((v) => typeof v === "object" && v !== null) : [];
const text = (value: unknown) => (typeof value === "string" && value ? value : null);
/** Número do banco: `numeric` pode chegar como texto; ausente continua nulo. */
const number = (value: unknown): number | null => {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

/** Confere os dados contra a chave de acesso e a soma da composição do frete. */
function check(row: DacteRow, components: DacteData["components"]): string[] {
  const key = row.access_key;
  const problems: string[] = [];
  if (digits(row.carrier_cnpj).padStart(14, "0") !== key.slice(6, 20))
    problems.push("O CNPJ da transportadora é diferente do que está na chave de acesso.");
  if (key.slice(20, 22) !== "57") problems.push("O modelo na chave de acesso não é 57 (CT-e).");
  if (row.series !== null && noZeros(row.series) !== noZeros(key.slice(22, 25)))
    problems.push("A série é diferente da que está na chave de acesso.");
  if (noZeros(row.number) !== noZeros(key.slice(25, 34)))
    problems.push("O número do CT-e é diferente do que está na chave de acesso.");
  const total = number(row.total_freight);
  if (components.length && total !== null) {
    const sum = Math.round(components.reduce((t, c) => t + c.value, 0) * 100) / 100;
    const difference = Math.round((sum - total) * 100) / 100;
    if (difference !== 0)
      problems.push(
        `A soma da composição do frete (${brl(sum)}) não fecha com o valor total (${brl(total)}): diferença de ${brl(difference)}.`,
      );
  }
  return problems;
}

export function buildDacte(row: DacteRow): DacteData {
  const key = row.access_key;
  if (!/^\d{44}$/.test(key)) throw new Error("A chave de acesso deste CT-e não tem 44 dígitos.");
  const icms =
    typeof row.icms === "object" && row.icms !== null ? (row.icms as Record<string, unknown>) : {};
  const components = objects(row.components).flatMap((c) => {
    const value = number(c["value"]);
    const name = text(c["name"]);
    return value === null || !name ? [] : [{ name, value }];
  });
  const status = row.protocol_status;
  return {
    key,
    model: key.slice(20, 22),
    series: row.series ?? noZeros(key.slice(22, 25)),
    number: row.number,
    issuedAt: new Date(row.issued_at).toLocaleString("pt-BR", {
      timeZone: "America/Sao_Paulo",
      dateStyle: "short",
      timeStyle: "medium",
    }),
    type: row.cte_type === null ? null : (CTE_TYPES[row.cte_type] ?? row.cte_type),
    cfop: row.cfop,
    warning:
      status === "100"
        ? null
        : status
          ? `CT-e NÃO AUTORIZADO - SITUAÇÃO ${status}`
          : "SITUAÇÃO DO CT-e NÃO INFORMADA",
    carrier: { name: row.carrier_name, doc: row.carrier_cnpj, city: null, state: null, cep: null },
    sender: {
      name: row.sender_name,
      doc: row.sender_cnpj,
      city: row.sender_city,
      state: row.sender_state,
      cep: null,
    },
    recipient: {
      name: row.recipient_name,
      doc: row.recipient_cnpj,
      city: row.recipient_city,
      state: row.recipient_state,
      cep: recipientCep(row) || null,
    },
    payer: { name: row.payer_name, doc: row.payer_cnpj, city: null, state: null, cep: null },
    start: place(row.start_city, row.start_state),
    end: place(row.end_city, row.end_state),
    cargoValue: number(row.cargo_value),
    quantities: objects(row.quantities).flatMap((q) => {
      const value = number(q["value"]);
      const unit = text(q["unit"]) ?? "";
      return value === null
        ? []
        : [{ type: text(q["type"]) ?? "", unit: UNITS[unit] ?? unit, value }];
    }),
    components,
    total: number(row.total_freight),
    receivable: number(row.receivable),
    icms: {
      cst: text(icms["cst"]),
      base: number(icms["base"]),
      rate: number(icms["rate"]),
      value: number(icms["value"]),
    },
    invoices: (row.invoice_keys ?? []).map((k) => ({
      key: k,
      number: noZeros(k.slice(25, 34)),
      series: noZeros(k.slice(22, 25)),
    })),
    problems: check(row, components),
  };
}

// CODE-128: larguras (barra, espaço, barra…) dos valores 0 a 105.
const CODE128 =
  "212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232".split(
    " ",
  );
const CODE128_STOP = "2331112";

/** Larguras das barras e espaços (alternados, começando por barra) em CODE-128C. */
export function code128c(value: string): number[] {
  if (!/^(\d\d)+$/.test(value)) throw new Error("CODE-128C exige quantidade par de dígitos.");
  const pairs = value.match(/\d\d/g)!.map(Number);
  const checksum = pairs.reduce((sum, v, i) => sum + v * (i + 1), 105) % 103;
  return [105, ...pairs, checksum]
    .map((v) => CODE128[v]!)
    .concat(CODE128_STOP)
    .join("")
    .split("")
    .map(Number);
}
