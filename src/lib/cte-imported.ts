import type { CteRecord } from "@/components/audit/cte-detail-data";
import { mapSilverCte, type SilverCteRow } from "./cte-mapping";
import type { ImportedCte } from "./cte-xml";

/** Linha da tabela imported_ctes (CT-es importados por XML), como o banco devolve. */
export type ImportedCteRow = {
  access_key: string;
  number: string;
  issued_at: string;
  cfop: string | null;
  carrier_name: string | null;
  carrier_cnpj: string | null;
  sender_name: string | null;
  sender_cnpj: string | null;
  sender_email: string | null;
  sender_city: string | null;
  sender_state: string | null;
  recipient_name: string | null;
  recipient_cnpj: string | null;
  recipient_city: string | null;
  recipient_state: string | null;
  /** Presente quando o banco guarda o CEP do destinatário (coluna recipient_cep). */
  recipient_cep?: string | null;
  payer_name: string | null;
  payer_cnpj: string | null;
  start_city: string | null;
  start_state: string | null;
  end_city: string | null;
  end_state: string | null;
  cargo_value: number | null;
  total_freight: number | null;
  quantities: unknown;
  components: unknown;
  invoice_keys: string[] | null;
  /** ICMS do CT-e: { cst, base, rate, value }. */
  icms?: unknown;
};

const asList = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value)
    ? value.filter((v): v is Record<string, unknown> => typeof v === "object" && v !== null)
    : [];
const decimal = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) ? String(value) : "";

/**
 * CEP do destinatário: da coluna recipient_cep, quando o banco a tiver, ou do campo
 * `dest_cep` guardado junto do ICMS (o banco ainda não tem coluna própria para o CEP).
 */
export function recipientCep(row: Pick<ImportedCteRow, "recipient_cep" | "icms">): string {
  if (row.recipient_cep && /^\d{8}$/.test(row.recipient_cep)) return row.recipient_cep;
  const stored =
    typeof row.icms === "object" && row.icms !== null
      ? (row.icms as Record<string, unknown>)[CEP_IN_ICMS]
      : null;
  return typeof stored === "string" && /^\d{8}$/.test(stored) ? stored : "";
}

/** Chave do CEP do destinatário dentro do JSON de ICMS gravado no banco. */
export const CEP_IN_ICMS = "dest_cep";

/** Chave das datas de embarque das NF-es (chave da NF-e → AAAA-MM-DD) no JSON de ICMS. */
export const PICKUPS_IN_ICMS = "nf_embarques";

/** Datas de embarque guardadas junto do ICMS pela rotina diária; ignora valor fora do padrão. */
export function storedPickups(icms: unknown): Record<string, string> {
  const raw =
    typeof icms === "object" && icms !== null
      ? (icms as Record<string, unknown>)[PICKUPS_IN_ICMS]
      : null;
  if (typeof raw !== "object" || raw === null) return {};
  return Object.fromEntries(
    Object.entries(raw).filter(
      (e): e is [string, string] =>
        /^\d{44}$/.test(e[0]) && typeof e[1] === "string" && /^\d{4}-\d{2}-\d{2}$/.test(e[1]),
    ),
  );
}

/** Junta as datas de embarque ao JSON de ICMS, sem mexer nos outros dados. */
export function withPickups(
  icms: Record<string, unknown> | null,
  pickups: Record<string, string>,
): Record<string, unknown> | null {
  if (!Object.keys(pickups).length) return icms;
  const base = icms ?? { cst: null, base: null, rate: null, value: null };
  return { ...base, [PICKUPS_IN_ICMS]: { ...storedPickups(icms), ...pickups } };
}

/**
 * O banco grava o objeto de ICMS do CT-e como veio e ainda não tem coluna para o CEP do
 * destinatário: o CEP vai junto do ICMS para a auditoria por faixa de CEP (TDA e TRT).
 */
export function withCepInIcms(
  cte: ImportedCte,
): Omit<ImportedCte, "icms"> & { icms: Record<string, string | number | null> | null } {
  if (!cte.recipient_cep) return cte;
  const icms = cte.icms ?? { cst: null, base: null, rate: null, value: null };
  return { ...cte, icms: { ...icms, [CEP_IN_ICMS]: cte.recipient_cep } };
}

/**
 * Converte o CT-e importado para o mesmo formato de linha usado pela auditoria
 * (o da fato silver), para reaproveitar o mapeamento e as regras sem duplicá-los.
 */
export function importedToSilverRow(row: ImportedCteRow): SilverCteRow {
  const named = (items: Record<string, unknown>[], nameKey: string) =>
    items
      .filter((i) => typeof i[nameKey] === "string" && decimal(i["value"]) !== "")
      .map((i) => `${String(i[nameKey])} - ${decimal(i["value"])}`)
      .join(" | ");
  const keys = row.invoice_keys ?? [];
  return {
    id_cte: row.access_key,
    nr_cte: row.number,
    nr_chave_acesso_cte: row.access_key,
    dt_emissao: row.issued_at,
    cd_cfop: row.cfop,
    nm_emitente: row.carrier_name,
    nr_cnpj_cpf_emitente: row.carrier_cnpj,
    nm_envolvido: row.payer_name,
    nm_tomador: row.payer_name,
    nr_cnpj_cpf_tomador: row.payer_cnpj,
    nm_remetente: row.sender_name,
    nr_cnpj_cpf_remetente: row.sender_cnpj,
    remetente_email: row.sender_email,
    remetente_municipio: row.sender_city,
    remetente_uf: row.sender_state,
    nm_destinatario: row.recipient_name,
    nr_cnpj_cpf_destinatario: row.recipient_cnpj,
    destinatario_municipio: row.recipient_city,
    destinatario_uf: row.recipient_state,
    destinatario_cep: recipientCep(row),
    nm_municipio_inicio: row.start_city,
    sg_uf_inicio: row.start_state,
    nm_municipio_termino: row.end_city,
    sg_uf_termino: row.end_state,
    vl_total_carga: decimal(row.cargo_value),
    vl_total_prestacao_servico: decimal(row.total_freight),
    ds_quantidades_carga: named(asList(row.quantities), "type"),
    ds_componentes_valor_prestacao: named(asList(row.components), "name"),
    // Número da NF-e: posições 26 a 34 da chave de acesso.
    nr_notas_fiscais: keys.map((k) => k.slice(25, 34)).join(" | "),
    nr_chaves_acesso_notas: keys.join(" | "),
    icms_aliquota:
      typeof row.icms === "object" && row.icms !== null
        ? decimal((row.icms as Record<string, unknown>)["rate"])
        : "",
  };
}

export function mapImportedCte(row: ImportedCteRow): CteRecord {
  const record = mapSilverCte(importedToSilverRow(row));
  const pickupDates = storedPickups(row.icms);
  if (!record.source || !Object.keys(pickupDates).length) return record;
  return { ...record, source: { ...record.source, pickupDates } };
}
