import { z } from "zod";
import { normalizeLocality } from "./square-localities";
import { normalizeCep, pastedPlaceRows, splitLocality, type TdaRow } from "./fee-lists";

/**
 * Prazos de entrega da tabela de frete (guia 8), em dias úteis, por localidade (cidade,
 * cidade/UF ou a UF inteira), CEP ou faixa de CEP do destino. Ficam em
 * `configuration.prazo_list` da versão, então acompanham a transportadora, a filial, a
 * vigência e as novas versões. Servem para comparar transportadoras no BID e na troca.
 */
export type LeadTimeEntry = { locality: string; cep_from: string; cep_to: string; days: number };
/** Linha do formulário (texto, como digitado); `value` = dias úteis. */
export type LeadTimeRow = TdaRow;

export const MAX_LEAD_DAYS = 90;

const cepText = z.string().regex(/^(\d{8})?$/);
export const leadTimeEntrySchema = z.object({
  locality: z.string().max(200),
  cep_from: cepText,
  cep_to: cepText,
  days: z.number().int().min(0).max(MAX_LEAD_DAYS),
});

const UF = /^(AC|AL|AM|AP|BA|CE|DF|ES|GO|MA|MG|MS|MT|PA|PB|PE|PI|PR|RJ|RN|RO|RR|RS|SC|SE|SP|TO)$/;
/** A localidade é uma UF inteira ("ES")? */
const wholeState = (locality: string) => {
  const t = locality.trim().toUpperCase();
  return UF.test(t) ? t : null;
};

/** Dias úteis: "3", "3 dias", "D+3", "3 DU". Null se não for inteiro de 0 a 90. */
export function parseDays(value: string): number | null {
  const m = /^(?:d\s*\+\s*)?(\d{1,2})(?:[.,]0+)?\s*(?:dias?(?:\s*[uú]teis)?|du|d)?$/i.exec(
    value.trim(),
  );
  if (!m) return null;
  const n = Number(m[1]);
  return n <= MAX_LEAD_DAYS ? n : null;
}

const placeKey = (locality: string) => {
  const uf = wholeState(locality);
  if (uf) return `|${uf}|uf`;
  const { city, state } = splitLocality(locality);
  return `${city}|${state}`;
};

/** Valida as linhas da guia de prazos (prazo obrigatório). Devolve as entradas ou os erros. */
export function validateLeadTimes(rows: LeadTimeRow[]): {
  entries: LeadTimeEntry[];
  errors: string[];
} {
  const entries: LeadTimeEntry[] = [];
  const errors: string[] = [];
  rows.forEach((row, i) => {
    const line = `Linha ${i + 1}`;
    if (!row.locality.trim() && !row.cepFrom.trim() && !row.cepTo.trim() && !row.value.trim())
      return;
    const days = parseDays(row.value);
    if (days === null) {
      errors.push(`${line}: prazo inválido (dias úteis, de 0 a ${MAX_LEAD_DAYS}).`);
      return;
    }
    if (!row.cepFrom.trim() && !row.cepTo.trim()) {
      if (!row.locality.trim()) {
        errors.push(`${line}: informe a localidade, a UF ou o CEP.`);
        return;
      }
      entries.push({ locality: row.locality.trim(), cep_from: "", cep_to: "", days });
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
    entries.push({ locality: row.locality.trim(), cep_from: from, cep_to: to, days });
  });
  const ceps = entries
    .filter((e) => e.cep_from)
    .sort((a, b) => a.cep_from.localeCompare(b.cep_from));
  for (let i = 0; i < ceps.length; i++)
    for (let j = i + 1; j < ceps.length && ceps[j]!.cep_from <= ceps[i]!.cep_to; j++)
      if (ceps[j]!.days !== ceps[i]!.days)
        errors.push(
          `CEP ${ceps[i]!.cep_from}–${ceps[i]!.cep_to} e ${ceps[j]!.cep_from}–${ceps[j]!.cep_to} se sobrepõem com prazos diferentes.`,
        );
  const byPlace = new Map<string, number>();
  for (const e of entries.filter((x) => !x.cep_from)) {
    const key = placeKey(e.locality);
    if (byPlace.has(key) && byPlace.get(key) !== e.days)
      errors.push(`Localidade "${e.locality}" aparece com prazos diferentes.`);
    byPlace.set(key, e.days);
  }
  return { entries, errors };
}

/**
 * Prazos colados do Excel: LOCALIDADE | PRAZO, CEP INICIAL | CEP FINAL | PRAZO ou
 * LOCALIDADE | CEP INICIAL | CEP FINAL | PRAZO. Cabeçalho detectado. Tudo ou nada.
 */
export function parseLeadTimePaste(text: string): { rows: LeadTimeRow[]; error?: string } {
  const format =
    "Formato esperado: LOCALIDADE | PRAZO, CEP INICIAL | CEP FINAL | PRAZO ou LOCALIDADE | CEP INICIAL | CEP FINAL | PRAZO. A localidade pode ser a cidade, cidade/UF ou só a UF (vale para o estado inteiro). Prazo em dias úteis.";
  const parsed = pastedPlaceRows(text, /localidade|cidade|municipio|cep|prazo|dias|uf/, format);
  if (parsed.error) return parsed;
  const { errors } = validateLeadTimes(parsed.rows);
  if (errors.length) return { rows: [], error: `${errors.slice(0, 5).join(" ")} ${format}` };
  return parsed;
}

/** Prazos gravados na versão (entradas inválidas são ignoradas). */
export function leadTimesFromConfig(configuration: unknown): LeadTimeEntry[] {
  const c =
    typeof configuration === "object" && configuration !== null && !Array.isArray(configuration)
      ? (configuration as Record<string, unknown>)
      : {};
  const list = c["prazo_list"];
  return Array.isArray(list)
    ? list.flatMap((item) => {
        const r = leadTimeEntrySchema.safeParse(item);
        return r.success ? [r.data] : [];
      })
    : [];
}

export const leadTimesToRows = (list: LeadTimeEntry[]): LeadTimeRow[] =>
  list.map((e) => ({
    locality: e.locality,
    cepFrom: e.cep_from,
    cepTo: e.cep_to,
    value: String(e.days),
  }));

/**
 * Prazo do destino: a cidade (com a UF, quando a linha traz) vale primeiro, depois o CEP ou a
 * faixa de CEP, e por fim a linha da UF inteira. Null quando a tabela não informa o prazo.
 */
export function leadTimeFor(
  list: LeadTimeEntry[],
  place: { city: string; state: string; cep: string | null },
): { days: number; detail: string } | null {
  const city = normalizeLocality(place.city);
  const state = place.state.trim().toUpperCase();
  const byCity = list.find((e) => {
    if (e.cep_from || wholeState(e.locality)) return false;
    const p = splitLocality(e.locality);
    return p.city === city && (!p.state || p.state === state);
  });
  if (byCity) return { days: byCity.days, detail: `localidade ${byCity.locality}` };
  const cep = place.cep ? normalizeCep(place.cep) : null;
  const byCep = cep ? list.find((e) => e.cep_from && e.cep_from <= cep && cep <= e.cep_to) : null;
  if (byCep) return { days: byCep.days, detail: `CEP ${cep}` };
  const byState = state ? list.find((e) => !e.cep_from && wholeState(e.locality) === state) : null;
  if (byState) return { days: byState.days, detail: `UF ${state}` };
  return null;
}
