import type { CteRecord } from "@/components/audit/cte-detail-data";
import { mapSilverCte, type SilverCteRow } from "./cte-mapping";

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
    destinatario_cep: row.recipient_cep ?? "",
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

export const mapImportedCte = (row: ImportedCteRow): CteRecord =>
  mapSilverCte(importedToSilverRow(row));
