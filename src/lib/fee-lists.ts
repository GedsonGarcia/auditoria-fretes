import { z } from "zod";
import { normalizeLocality } from "./square-localities";

/**
 * Listas específicas de TDA (por localidade, CEP ou faixa de CEP) e TDE (por destinatário)
 * de uma versão da tabela de frete. Ficam em `configuration.tda_list` / `tde_list` da
 * versão, então acompanham a transportadora, a filial, a vigência e as novas versões.
 * Quando existe lista, ela substitui a regra genérica da Tabela Comercial (nunca somam).
 * Linha sem valor = cobra pela regra da Tabela Comercial (valor fixo, % e mínimo).
 */

export type TdaEntry = { locality: string; cep_from: string; cep_to: string; value: number | null };
export type TdeEntry = { name: string; cnpj: string; value: number | null };
/**
 * Lista TRT: onde a restrição de trânsito vale (localidade ou faixa de CEP). Valor null =
 * cobra pelo TRT percentual e TRT mínimo da Tabela Comercial; com valor, cobra esse valor.
 */
export type TrtEntry = { locality: string; cep_from: string; cep_to: string; value: number | null };

/** Linhas do formulário (texto, como digitado). */
export type TdaRow = { locality: string; cepFrom: string; cepTo: string; value: string };
export type TdeRow = { name: string; cnpj: string; value: string };
export type TrtRow = TdaRow;

export const MAX_FEE_LIST = 20_000;

const cepText = z.string().regex(/^(\d{8})?$/);
export const tdaEntrySchema = z.object({
  locality: z.string().max(200),
  cep_from: cepText,
  cep_to: cepText,
  value: z.number().nonnegative().max(1_000_000).nullable(),
});
export const trtEntrySchema = z.object({
  locality: z.string().max(200),
  cep_from: cepText,
  cep_to: cepText,
  value: z.number().nonnegative().max(1_000_000).nullable(),
});
export const tdeEntrySchema = z.object({
  name: z.string().max(200),
  /** CNPJ (14 dígitos) ou CPF (11 dígitos) do destinatário. */
  cnpj: z.string().regex(/^(\d{11}|\d{14})$/),
  value: z.number().nonnegative().max(1_000_000).nullable(),
});

const norm = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

/** CEP só com dígitos, completando zeros à esquerda (Excel grava 01310100 como 1310100). */
export function normalizeCep(value: string): string | null {
  const digits = value.replace(/\.0+$/, "").replace(/\D/g, "");
  if (!digits) return null;
  if (digits.length > 8 || digits.length < 5) return null;
  return digits.padStart(8, "0");
}

export function parseMoneyBr(value: string): number | null {
  const v = value.trim().replace(/^R\$\s*/i, "");
  if (!v) return null;
  const n = Number(v.includes(",") ? v.replace(/\./g, "").replace(",", ".") : v);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
}

export function validCnpj(value: string): boolean {
  const d = value.replace(/\D/g, "");
  if (!/^\d{14}$/.test(d) || /^(\d)\1{13}$/.test(d)) return false;
  const calc = (len: number) => {
    const weights =
      len === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const sum = weights.reduce((t, w, i) => t + w * Number(d[i]), 0);
    const r = sum % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return calc(12) === Number(d[12]) && calc(13) === Number(d[13]);
}

export function validCpf(value: string): boolean {
  const d = value.replace(/\D/g, "");
  if (!/^\d{11}$/.test(d) || /^(\d)\1{10}$/.test(d)) return false;
  const calc = (len: number) => {
    let sum = 0;
    for (let i = 0; i < len; i++) sum += Number(d[i]) * (len + 1 - i);
    const r = (sum * 10) % 11;
    return r === 10 ? 0 : r;
  };
  return calc(9) === Number(d[9]) && calc(10) === Number(d[10]);
}

/**
 * Documento do destinatário da lista TDE: CNPJ com 14 dígitos ou CPF com 11. Aceita o CPF
 * completado com zeros no formato de CNPJ (00.020.771/7976-72 = CPF 207.717.976-72), como
 * alguns sistemas exportam, e zeros à esquerda cortados pelo Excel. Null se não for válido.
 */
export function tdeDocument(raw: string): string | null {
  const digits = raw.replace(/\.0+$/, "").replace(/\D/g, "");
  if (digits.length < 9 || digits.length > 14) return null;
  const cnpj = digits.padStart(14, "0");
  if (digits.length > 11 && validCnpj(cnpj)) return cnpj;
  if (cnpj.startsWith("000") && validCpf(cnpj.slice(3))) return cnpj.slice(3);
  if (validCnpj(cnpj)) return cnpj;
  return null;
}

/** Formas do mesmo documento: CPF também aparece completado com zeros como CNPJ. */
function documentKeys(digits: string): string[] {
  if (digits.length === 11) return [digits, `000${digits}`];
  if (digits.length === 14 && digits.startsWith("000")) return [digits, digits.slice(3)];
  return [digits];
}

const UFS = new Set(
  "AC AL AM AP BA CE DF ES GO MA MG MS MT PA PB PE PI PR RJ RN RO RR RS SC SE SP TO".split(" "),
);

/** Cidade e UF opcional de uma localidade ("Curitiba", "Curitiba/PR", "Curitiba - PR"). */
export function splitLocality(text: string): { city: string; state: string } {
  const m = /^(.*?)(?:\s*[/\-–]\s*|\s+)([A-Za-z]{2})$/.exec(text.trim());
  if (m && m[1] && m[1].trim().length > 1 && UFS.has(m[2]!.toUpperCase()))
    return { city: normalizeLocality(m[1]), state: m[2]!.toUpperCase() };
  return { city: normalizeLocality(text), state: "" };
}

type PlaceEntry<V> = { locality: string; cep_from: string; cep_to: string; value: V };

/**
 * Valida linhas por localidade, CEP ou faixa de CEP (guias TDA e TRT). Com `optionalValue`,
 * a linha sem valor é aceita (null).
 */
function validatePlaces<V extends number | null>(
  rows: TdaRow[],
  optionalValue: boolean,
  localityFirst = false,
): { entries: PlaceEntry<V>[]; errors: string[] } {
  const entries: PlaceEntry<V>[] = [];
  const errors: string[] = [];
  rows.forEach((row, i) => {
    const line = `Linha ${i + 1}`;
    const blank =
      !row.locality.trim() && !row.cepFrom.trim() && !row.cepTo.trim() && !row.value.trim();
    if (blank) return;
    const parsed = parseMoneyBr(row.value);
    if (parsed === null && (!optionalValue || row.value.trim())) {
      errors.push(`${line}: valor inválido.`);
      return;
    }
    const value = parsed as V;
    const hasCep = Boolean(row.cepFrom.trim() || row.cepTo.trim());
    if (!hasCep) {
      if (!row.locality.trim()) {
        errors.push(`${line}: informe a localidade ou o CEP.`);
        return;
      }
      entries.push({ locality: row.locality.trim(), cep_from: "", cep_to: "", value });
      return;
    }
    const from = normalizeCep(row.cepFrom || row.cepTo);
    const to = normalizeCep(row.cepTo || row.cepFrom);
    if (!from || !to) {
      errors.push(`${line}: CEP inválido (use 8 dígitos).`);
      return;
    }
    if (from > to) {
      errors.push(`${line}: o CEP inicial é maior que o final.`);
      return;
    }
    entries.push({ locality: row.locality.trim(), cep_from: from, cep_to: to, value });
  });
  // Faixas sobrepostas com valores diferentes deixariam o CEP com duas cobranças possíveis.
  const ceps = entries
    .filter((e) => e.cep_from && !(localityFirst && e.locality))
    .sort((a, b) => a.cep_from.localeCompare(b.cep_from));
  for (let i = 0; i < ceps.length; i++)
    for (let j = i + 1; j < ceps.length && ceps[j]!.cep_from <= ceps[i]!.cep_to; j++)
      if (ceps[j]!.value !== ceps[i]!.value)
        errors.push(
          `CEP ${ceps[i]!.cep_from}–${ceps[i]!.cep_to} e ${ceps[j]!.cep_from}–${ceps[j]!.cep_to} se sobrepõem com valores diferentes.`,
        );
  const byPlace = new Map<string, V>();
  for (const e of entries.filter((x) => x.locality && (localityFirst || !x.cep_from))) {
    const { city, state } = splitLocality(e.locality);
    const key = `${city}|${state}`;
    const seen = byPlace.get(key);
    if (byPlace.has(key) && seen !== e.value)
      errors.push(`Localidade "${e.locality}" aparece com valores diferentes.`);
    byPlace.set(key, e.value);
  }
  return { entries, errors };
}

/**
 * Valida as linhas da guia TDA (valor opcional: vazio usa a TDA da Tabela Comercial).
 * Devolve as entradas gravadas ou a lista de erros.
 */
export const validateTda = (rows: TdaRow[]): { entries: TdaEntry[]; errors: string[] } =>
  validatePlaces<number | null>(rows, true);

/** Valida as linhas da guia TRT (valor opcional: vazio usa o TRT da Tabela Comercial). */
export const validateTrt = (rows: TrtRow[]): { entries: TrtEntry[]; errors: string[] } =>
  validatePlaces<number | null>(rows, true, true);

/**
 * Por que o CNPJ da lista TDE foi recusado, com o valor como veio da planilha, para o usuário
 * saber o que corrigir (notação científica do Excel, CPF, letras, dígitos a mais ou dígito
 * verificador que não confere).
 */
export function cnpjProblem(raw: string): string {
  const value = raw.trim();
  const digits = value.replace(/\.0+$/, "").replace(/\D/g, "");
  if (!value) return "CNPJ vazio.";
  if (/^\d+([.,]\d+)?E\+?\d+$/i.test(value))
    return `CNPJ "${value}" veio em notação científica do Excel e perdeu dígitos. Formate a coluna CNPJ como Texto (ou Número sem casas decimais) e copie de novo.`;
  if (/[a-z]/i.test(value))
    return `CNPJ "${value}" tem letras. Informe só os dígitos do CNPJ (14) ou do CPF (11).`;
  if (digits.length > 14) return `CNPJ "${value}" tem ${digits.length} dígitos (o CNPJ tem 14).`;
  if (digits.length < 9)
    return `CNPJ "${value}" tem só ${digits.length} dígitos (o CNPJ tem 14 e o CPF, 11).`;
  if (digits.length <= 11)
    return `CPF "${value}" não existe: os dígitos verificadores não conferem. Confira se algum número foi digitado errado.`;
  return `CNPJ "${value}" não existe: os dígitos verificadores não conferem (nem como CNPJ, nem como CPF). Confira se algum número foi digitado errado.`;
}

/** Valida as linhas da guia TDE (CNPJ ou CPF obrigatório e válido, sem repetição com outro valor). */
export function validateTde(rows: TdeRow[]): { entries: TdeEntry[]; errors: string[] } {
  const entries: TdeEntry[] = [];
  const errors: string[] = [];
  const byCnpj = new Map<string, number | null>();
  rows.forEach((row, i) => {
    const line = `Linha ${i + 1}`;
    if (!row.name.trim() && !row.cnpj.trim() && !row.value.trim()) return;
    const cnpj = tdeDocument(row.cnpj);
    if (!cnpj) {
      errors.push(`${line}: ${cnpjProblem(row.cnpj)}`);
      return;
    }
    // Valor vazio: cobra pela regra da Tabela Comercial (valor fixo, % e mínimo).
    const value = row.value.trim() ? parseMoneyBr(row.value) : null;
    if (row.value.trim() && value === null) {
      errors.push(`${line}: valor inválido.`);
      return;
    }
    const seen = byCnpj.get(cnpj);
    if (byCnpj.has(cnpj)) {
      if (seen !== value)
        errors.push(
          `${line}: ${cnpj.length === 11 ? "CPF" : "CNPJ"} ${cnpj} repetido com outro valor.`,
        );
      return;
    }
    byCnpj.set(cnpj, value);
    entries.push({ name: row.name.trim(), cnpj, value });
  });
  return { entries, errors };
}

/** Separa o texto colado do Excel em linhas e colunas (tabulação, ou ; como alternativa). */
function pastedRows(text: string): string[][] {
  return text
    .replace(/\r/g, "")
    .split("\n")
    .map((line) => (line.includes("\t") ? line.split("\t") : line.split(";")).map((c) => c.trim()))
    .filter((cells) => cells.some(Boolean));
}

const looksHeader = (cells: string[], words: RegExp) => cells.some((c) => words.test(norm(c)));

/**
 * Lista TDA colada do Excel: 2 colunas (LOCALIDADE | VALOR) ou 3 colunas
 * (CEP INICIAL | CEP FINAL | VALOR). Cabeçalho detectado. Tudo ou nada.
 */
export function parseTdaPaste(text: string): { rows: TdaRow[]; error?: string } {
  const lines = pastedRows(text);
  const format =
    "Formato esperado: LOCALIDADE | VALOR (2 colunas) ou CEP INICIAL | CEP FINAL | VALOR (3 colunas). O valor pode ficar vazio: aí vale a TDA da Tabela Comercial (valor, % e mínimo).";
  if (!lines.length) return { rows: [], error: `Nada para importar. ${format}` };
  const body = looksHeader(lines[0]!, /localidade|cidade|municipio|cep|valor/)
    ? lines.slice(1)
    : lines;
  if (!body.length) return { rows: [], error: `Só há cabeçalho. ${format}` };
  // Localidade sozinha = valor vazio.
  const padded = body.map((r) => (r.length === 1 ? [r[0]!, ""] : r));
  const width = padded[0]!.length;
  if ((width !== 2 && width !== 3) || padded.some((r) => r.length !== width))
    return { rows: [], error: `Todas as linhas devem ter 2 ou 3 colunas. ${format}` };
  const rows: TdaRow[] =
    width === 2
      ? padded.map(([locality = "", value = ""]) => ({ locality, cepFrom: "", cepTo: "", value }))
      : padded.map(([cepFrom = "", cepTo = "", value = ""]) => ({
          locality: "",
          cepFrom,
          cepTo,
          value,
        }));
  const { errors } = validateTda(rows);
  if (errors.length) return { rows: [], error: `${errors.slice(0, 5).join(" ")} ${format}` };
  return { rows };
}

const cepLike = (cell: string) => {
  const d = cell.replace(/\.0+$/, "").replace(/\D/g, "");
  return /^[\d.\-\s]+$/.test(cell) && d.length >= 5 && d.length <= 8;
};

/**
 * Lista TRT colada do Excel. Cada linha pode ser: LOCALIDADE | VALOR, só LOCALIDADE,
 * CEP INICIAL | CEP FINAL | VALOR, CEP | VALOR ou LOCALIDADE | CEP INICIAL | CEP FINAL | VALOR.
 * O valor pode ficar vazio (usa o TRT da Tabela Comercial). Cabeçalho detectado. Tudo ou nada.
 */
export function parseTrtPaste(text: string): { rows: TrtRow[]; error?: string } {
  const format =
    "Formato esperado: LOCALIDADE | VALOR, CEP INICIAL | CEP FINAL | VALOR ou LOCALIDADE | CEP INICIAL | CEP FINAL | VALOR. O valor pode ficar vazio: aí vale o TRT percentual e o TRT mínimo da Tabela Comercial.";
  const parsed = pastedPlaceRows(text, /localidade|cidade|municipio|cep|valor|trt/, format);
  if (parsed.error) return parsed;
  const { errors } = validateTrt(parsed.rows);
  if (errors.length) return { rows: [], error: `${errors.slice(0, 5).join(" ")} ${format}` };
  return parsed;
}

/**
 * Linhas por localidade ou CEP coladas do Excel. Cada linha pode ser: LOCALIDADE | VALOR,
 * só LOCALIDADE, CEP INICIAL | CEP FINAL | VALOR, CEP | VALOR ou
 * LOCALIDADE | CEP INICIAL | CEP FINAL | VALOR. Cabeçalho detectado. Não valida os valores.
 */
export function pastedPlaceRows(
  text: string,
  header: RegExp,
  format: string,
): { rows: TdaRow[]; error?: string } {
  const lines = pastedRows(text);
  if (!lines.length) return { rows: [], error: `Nada para importar. ${format}` };
  const body = looksHeader(lines[0]!, header) ? lines.slice(1) : lines;
  if (!body.length) return { rows: [], error: `Só há cabeçalho. ${format}` };
  const rows: TdaRow[] = [];
  for (const [i, cells] of body.entries()) {
    // Colunas vazias no fim (valor em branco) não mudam o formato da linha.
    const c = [...cells];
    while (c.length > 1 && !c[c.length - 1]) c.pop();
    const [a = "", b = "", d = "", e = ""] = c;
    if (c.length === 1)
      rows.push(
        cepLike(a)
          ? { locality: "", cepFrom: a, cepTo: a, value: "" }
          : { locality: a, cepFrom: "", cepTo: "", value: "" },
      );
    else if (c.length === 2)
      rows.push(
        cepLike(a) && cepLike(b)
          ? { locality: "", cepFrom: a, cepTo: b, value: "" }
          : cepLike(a)
            ? { locality: "", cepFrom: a, cepTo: a, value: b }
            : { locality: a, cepFrom: "", cepTo: "", value: b },
      );
    else if (c.length === 3)
      rows.push(
        cepLike(a)
          ? { locality: "", cepFrom: a, cepTo: b, value: d }
          : { locality: a, cepFrom: b, cepTo: d, value: "" },
      );
    else if (c.length === 4) rows.push({ locality: a, cepFrom: b, cepTo: d, value: e });
    else return { rows: [], error: `Linha ${i + 1}: ${c.length} colunas é demais. ${format}` };
  }
  return { rows };
}

/** Lista TDE colada do Excel: NOME DO DESTINATÁRIO | CNPJ | VALOR. Tudo ou nada. */
export function parseTdePaste(text: string): { rows: TdeRow[]; error?: string } {
  const lines = pastedRows(text);
  const format =
    "Formato esperado: NOME DO DESTINATÁRIO | CNPJ ou CPF | VALOR (3 colunas). O valor pode ficar vazio: aí vale a TDE da Tabela Comercial (valor, % e mínimo).";
  if (!lines.length) return { rows: [], error: `Nada para importar. ${format}` };
  const body =
    looksHeader(lines[0]!, /nome|destinatario|cnpj|valor/) && !/\d{11,}/.test(lines[0]!.join(""))
      ? lines.slice(1)
      : lines;
  if (!body.length) return { rows: [], error: `Só há cabeçalho. ${format}` };
  if (body.some((r) => r.length !== 3 && r.length !== 2))
    return { rows: [], error: `Todas as linhas devem ter 3 colunas. ${format}` };
  const rows = body.map(([name = "", cnpj = "", value = ""]) => ({ name, cnpj, value }));
  const { errors } = validateTde(rows);
  if (errors.length)
    return {
      rows: [],
      error: [
        `${errors.length} linha(s) com problema:`,
        ...errors.slice(0, 10),
        ...(errors.length > 10 ? [`… e mais ${errors.length - 10}.`] : []),
        `Formato do documento: CNPJ com 14 dígitos ou CPF com 11, com ou sem pontuação (12.345.678/0001-95, 12345678000195 ou 123.456.789-09; CPF completado com zeros, como 00.012.345/6789-09, também vale). ${format}`,
      ].join("\n"),
    };
  return { rows };
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Listas gravadas na versão (entradas inválidas são ignoradas). */
export function feeListsFromConfig(configuration: unknown): {
  tda: TdaEntry[];
  tde: TdeEntry[];
  trt: TrtEntry[];
} {
  const c = isObject(configuration) ? configuration : {};
  const pick = <T>(list: unknown, schema: z.ZodType<T>) =>
    Array.isArray(list)
      ? list.flatMap((item) => {
          const r = schema.safeParse(item);
          return r.success ? [r.data] : [];
        })
      : [];
  return {
    tda: pick(c["tda_list"], tdaEntrySchema),
    tde: pick(c["tde_list"], tdeEntrySchema),
    trt: pick(c["trt_list"], trtEntrySchema),
  };
}

export const tdaToRows = (list: TdaEntry[]): TdaRow[] =>
  list.map((e) => ({
    locality: e.locality,
    cepFrom: e.cep_from,
    cepTo: e.cep_to,
    value: e.value === null ? "" : String(e.value),
  }));
export const trtToRows = (list: TrtEntry[]): TrtRow[] =>
  list.map((e) => ({
    locality: e.locality,
    cepFrom: e.cep_from,
    cepTo: e.cep_to,
    value: e.value === null ? "" : String(e.value),
  }));
export const tdeToRows = (list: TdeEntry[]): TdeRow[] =>
  list.map((e) => ({ name: e.name, cnpj: e.cnpj, value: e.value === null ? "" : String(e.value) }));

export type FeeMatch =
  | { kind: "charge"; value: number; detail: string }
  | { kind: "none"; detail: string }
  | { kind: "pending"; reason: string };

/**
 * TDA do CT-e pela lista: localidade (cidade, e UF quando a linha traz), CEP exato ou faixa.
 * CEP só é exigido se a cidade não estiver na lista e houver linhas por CEP. Linha sem
 * valor: "rule" (TDA da Tabela Comercial: valor fixo, % e mínimo).
 */
export function matchTda(
  list: TdaEntry[],
  place: { city: string; state: string; cep: string | null },
): FeeMatch | "rule" {
  return matchPlace(list, place, "TDA", false);
}

/**
 * TRT do CT-e pela lista: localidade (quando a linha traz) ou faixa de CEP. Na lista com
 * valor, cobra o valor; na lista sem valor, "rule" (TRT percentual e mínimo da Tabela
 * Comercial); fora da lista, não cobra.
 */
export function matchTrt(
  list: TrtEntry[],
  place: { city: string; state: string; cep: string | null },
): FeeMatch | "rule" {
  return matchPlace(list, place, "TRT", true);
}

type ParsedPlace<V> = { entry: PlaceEntry<V>; city: string; state: string };
/** Localidades da lista já normalizadas (uma vez por lista, não a cada CT-e). */
const parsedPlaces = new WeakMap<object, ParsedPlace<unknown>[]>();
function parsePlaces<V>(list: PlaceEntry<V>[]): ParsedPlace<V>[] {
  let parsed = parsedPlaces.get(list) as ParsedPlace<V>[] | undefined;
  if (!parsed) {
    parsed = list.map((entry) => ({ entry, ...splitLocality(entry.locality) }));
    parsedPlaces.set(list, parsed as ParsedPlace<unknown>[]);
  }
  return parsed;
}

function matchPlace<V extends number | null>(
  list: PlaceEntry<V>[],
  place: { city: string; state: string; cep: string | null },
  fee: string,
  localityFirst: boolean,
): FeeMatch | (V extends number ? never : "rule") {
  type Out = FeeMatch | (V extends number ? never : "rule");
  const found = (value: V, detail: string): Out =>
    (value === null
      ? "rule"
      : {
          kind: "charge",
          value: value as number,
          detail: `lista ${fee} da tabela (${detail})`,
        }) as Out;
  const city = normalizeLocality(place.city);
  const state = place.state.trim().toUpperCase();
  // TRT: linha com localidade casa pela localidade; sem localidade, pela faixa de CEP.
  // TDA: linha com CEP casa pelo CEP (a localidade é só o nome da faixa).
  const byLocality = (e: PlaceEntry<V>) => Boolean(e.locality) && (localityFirst || !e.cep_from);
  const byCity = parsePlaces(list)
    .filter((p) => byLocality(p.entry) && p.city === city && (!p.state || p.state === state))
    .map((p) => p.entry);
  if (byCity.length) {
    const values = new Set(byCity.map((e) => e.value));
    if (values.size > 1)
      return { kind: "pending", reason: `lista ${fee} com valores diferentes para ${place.city}` };
    return found(byCity[0]!.value, `localidade ${byCity[0]!.locality}`);
  }
  const cepRows = list.filter((e) => e.cep_from && !byLocality(e));
  if (cepRows.length) {
    const cep = place.cep ? normalizeCep(place.cep) : null;
    if (!cep)
      return {
        kind: "pending",
        reason: `lista ${fee} por CEP e o CT-e não traz o CEP do destinatário`,
      };
    const hit = cepRows.find((e) => e.cep_from <= cep && cep <= e.cep_to);
    if (hit)
      return found(
        hit.value,
        `CEP ${cep}${hit.cep_from === hit.cep_to ? "" : ` na faixa ${hit.cep_from}–${hit.cep_to}`}`,
      );
  }
  return { kind: "none", detail: `${place.city || "destino"} não está na lista ${fee} da tabela` };
}

/**
 * TDE do CT-e pela lista de destinatários: o CNPJ exato decide. Pelo nome só quando o CT-e
 * não traz o CNPJ do destinatário. Nome igual com CNPJ diferente não cobra e fica anotado.
 */
type TdeIndex = {
  byCnpj: Map<string, { entry: TdeEntry; at: number }>;
  byName: Map<string, TdeEntry[]>;
};
/** Índice da lista TDE por documento e por nome (uma vez por lista, não a cada CT-e). */
const tdeIndexes = new WeakMap<TdeEntry[], TdeIndex>();
function tdeIndex(list: TdeEntry[]): TdeIndex {
  let index = tdeIndexes.get(list);
  if (!index) {
    index = { byCnpj: new Map(), byName: new Map() };
    for (const [at, e] of list.entries()) {
      if (!index.byCnpj.has(e.cnpj)) index.byCnpj.set(e.cnpj, { entry: e, at });
      const key = norm(e.name);
      if (key) index.byName.set(key, [...(index.byName.get(key) ?? []), e]);
    }
    tdeIndexes.set(list, index);
  }
  return index;
}

export function matchTde(
  list: TdeEntry[],
  recipient: { cnpj: string; name: string },
): FeeMatch | "rule" {
  const cnpj = recipient.cnpj.replace(/\D/g, "");
  const name = norm(recipient.name);
  const index = tdeIndex(list);
  if (cnpj.length === 14 || cnpj.length === 11) {
    const keys = documentKeys(cnpj);
    // Mesma escolha da busca linear: a primeira linha da lista que casa com o documento.
    const hit = keys
      .map((k) => index.byCnpj.get(k))
      .filter((h) => h !== undefined)
      .sort((a, b) => a.at - b.at)[0]?.entry;
    if (hit && hit.value === null) return "rule";
    if (hit && hit.value !== null)
      return {
        kind: "charge",
        value: hit.value,
        detail: `lista TDE da tabela (destinatário ${hit.name || hit.cnpj})`,
      };
    const sameName = name ? index.byName.get(name)?.[0] : undefined;
    return {
      kind: "none",
      detail: sameName
        ? `destinatário com o mesmo nome de ${sameName.name} na lista TDE, mas CNPJ diferente (${cnpj} × ${sameName.cnpj}): TDE não cobrada; revise o cadastro`
        : "destinatário não está na lista TDE da tabela",
    };
  }
  const byName = name ? (index.byName.get(name) ?? []) : [];
  if (byName.length === 1 && byName[0]!.value === null) return "rule";
  if (byName.length === 1)
    return {
      kind: "charge",
      value: byName[0]!.value ?? 0,
      detail: `lista TDE da tabela (pelo nome ${byName[0]!.name}; CT-e sem CNPJ do destinatário)`,
    };
  if (byName.length > 1)
    return { kind: "pending", reason: "mais de um destinatário com o mesmo nome na lista TDE" };
  return { kind: "none", detail: "destinatário não está na lista TDE da tabela" };
}
