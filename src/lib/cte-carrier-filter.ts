import type { CteRecord } from "@/components/audit/cte-detail-data";
import { formatCnpj } from "./cte-mapping";

type CarrierLike = Pick<CteRecord, "carrier"> & { source?: { carrierCnpj?: string } | undefined };

const normName = (name: string) =>
  name.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().replace(/\s+/g, " ").toUpperCase();

/**
 * Identificação da transportadora do CT-e para o filtro: o CNPJ (só dígitos) quando o XML
 * traz; sem CNPJ, o nome normalizado. Variações de razão social com o mesmo CNPJ ficam juntas.
 */
export function carrierFilterKey(record: CarrierLike): string {
  const cnpj = (record.source?.carrierCnpj ?? "").replace(/\D/g, "");
  if (cnpj.length === 14 || cnpj.length === 11) return `cnpj:${cnpj}`;
  const name = normName(record.carrier || "");
  return name ? `nome:${name}` : "nome:SEM IDENTIFICACAO";
}

/**
 * Transportadoras do filtro, em ordem de nome: as presentes nos CT-es consultados (cadastradas
 * ou não) e as cadastradas, para filtrar o banco inteiro mesmo sem CT-e na tela.
 */
export function carrierFilterOptions(
  records: CarrierLike[],
  registered: { legal_name: string; cnpj: string }[] = [],
): { value: string; label: string }[] {
  const byKey = new Map<string, { name: string; cnpj: string }>();
  for (const record of records) {
    const key = carrierFilterKey(record);
    if (byKey.has(key)) continue;
    byKey.set(key, {
      name: (record.carrier || "").trim() || "Transportadora sem nome no XML",
      cnpj: key.startsWith("cnpj:") ? key.slice(5) : "",
    });
  }
  for (const carrier of registered) {
    const cnpj = carrier.cnpj.replace(/\D/g, "");
    if ((cnpj.length === 14 || cnpj.length === 11) && !byKey.has(`cnpj:${cnpj}`))
      byKey.set(`cnpj:${cnpj}`, { name: carrier.legal_name.trim(), cnpj });
  }
  return [...byKey]
    .map(([value, { name, cnpj }]) => ({
      value,
      label: cnpj ? `${name} · ${formatCnpj(cnpj)}` : name,
    }))
    .sort((a, b) => a.label.localeCompare(b.label, "pt-BR"));
}

/** CNPJ da opção do filtro (consultado no banco); vazio para transportadora sem CNPJ no XML. */
export const carrierFilterCnpj = (value: string | undefined) =>
  value?.startsWith("cnpj:") ? value.slice(5) : undefined;
