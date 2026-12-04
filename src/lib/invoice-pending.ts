import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { cteNumberFromRef, pendingRefKey, type CteLookup } from "./invoice-sheet";

/**
 * CT-es de fatura ainda não importados: a fatura guarda o número (ou a chave) do CT-e sem
 * filial nem chave. Quando o XML é importado, o CT-e é localizado aqui pelo mesmo critério
 * da importação da fatura (chave de 44 dígitos, ou número + raiz do CNPJ da transportadora)
 * e a fatura passa a mostrar filial, chave e valor vindos do próprio XML.
 */

/** Tamanho dos lotes de consulta (o filtro `in` vai na URL do PostgREST). */
export const INVOICE_LOOKUP_BATCH = 300;

const LOOKUP_COLUMNS =
  "access_key,number,carrier_cnpj,payer_cnpj,sender_cnpj,recipient_cnpj,receivable";

const root = (cnpj: string | null | undefined) => (cnpj ?? "").slice(0, 8);
const chunks = <T>(list: T[]) =>
  Array.from({ length: Math.ceil(list.length / INVOICE_LOOKUP_BATCH) }, (_, i) =>
    list.slice(i * INVOICE_LOOKUP_BATCH, (i + 1) * INVOICE_LOOKUP_BATCH),
  );

/** Referência de CT-e citada numa fatura: CNPJ da transportadora + número ou chave. */
export type CteRef = { cnpj: string; ref: string };

/** Busca nos XMLs importados os CT-es citados (em lotes), por chave ou número + raiz do CNPJ. */
export async function lookupImportedCtes(
  supabase: SupabaseClient<Database>,
  refs: CteRef[],
): Promise<CteLookup[]> {
  const keys = new Set<string>();
  const numbersByRoot = new Map<string, Set<string>>();
  for (const { cnpj, ref } of refs) {
    if (ref.length === 44) keys.add(ref);
    else {
      const r = root(cnpj);
      numbersByRoot.set(r, (numbersByRoot.get(r) ?? new Set()).add(cteNumberFromRef(ref)));
    }
  }
  const queries = [
    ...chunks([...keys]).map((part) =>
      supabase.from("imported_ctes").select(LOOKUP_COLUMNS).in("access_key", part),
    ),
    ...[...numbersByRoot].flatMap(([r, numbers]) =>
      chunks([...numbers]).map((part) =>
        supabase
          .from("imported_ctes")
          .select(LOOKUP_COLUMNS)
          .like("carrier_cnpj", `${r}%`)
          .in("number", part),
      ),
    ),
  ];
  const found = await Promise.all(queries);
  if (found.some((r) => r.error)) throw new Error("Não foi possível buscar os CT-es importados.");
  const byKey = new Map<string, CteLookup>();
  for (const r of found)
    for (const row of r.data ?? [])
      byKey.set(row.access_key, {
        ...row,
        receivable: row.receivable === null ? null : Number(row.receivable),
      });
  return [...byKey.values()];
}

/** CT-es importados que atendem à referência da fatura (pode haver mais de um pelo número). */
export function matchCtes(ctes: CteLookup[], { cnpj, ref }: CteRef): CteLookup[] {
  return ctes.filter((c) =>
    ref.length === 44
      ? c.access_key === ref
      : c.number.replace(/^0+(?=\d)/, "") === cteNumberFromRef(ref) &&
        root(c.carrier_cnpj) === root(cnpj),
  );
}

/** Filial Rede ANCORA do CT-e: tomadora, remetente ou destinatária cadastrada. */
export function branchOfCte(cte: CteLookup, branches: { id: string; cnpj: string }[]) {
  return [cte.payer_cnpj, cte.sender_cnpj, cte.recipient_cnpj]
    .map((cnpj) => branches.find((b) => cnpj && b.cnpj === cnpj))
    .find(Boolean);
}

/**
 * Situação do CT-e na fatura: importado (ligado ao XML), não importado (aguardando o XML) ou
 * ambíguo (mais de um CT-e importado com o mesmo número; a planilha precisa da chave).
 */
export type InvoiceCteSituation = "importado" | "nao_importado" | "ambiguo";

type ItemLike = {
  invoice_id: string;
  branch_id: string | null;
  cte_key: string | null;
  cte_number: string;
  charged_total: number | null;
  source_row: unknown;
};

/** Referência guardada no item pendente (planilha original) ou, na falta, o número. */
export function itemRef(
  item: Pick<ItemLike, "cte_number" | "source_row">,
  carrierCnpj: string,
): CteRef {
  const row =
    typeof item.source_row === "object" && item.source_row !== null
      ? (item.source_row as Record<string, unknown>)
      : {};
  const sheetCnpj =
    typeof row["cnpj_transportadora"] === "string" ? row["cnpj_transportadora"] : "";
  const ref = typeof row["numero_cte"] === "string" ? row["numero_cte"] : "";
  return { cnpj: sheetCnpj || carrierCnpj, ref: ref || item.cte_number };
}

/** Referências dos itens ainda sem CT-e ligado, com o CNPJ da transportadora da fatura. */
export function pendingItemRefs<T extends ItemLike>(
  items: T[],
  invoices: { id: string; carrier_id: string; number: string }[],
  carriers: { id: string; cnpj: string }[],
): { item: T; ref: CteRef; invoice: string }[] {
  const invoiceById = new Map(invoices.map((i) => [i.id, i]));
  const cnpjById = new Map(carriers.map((c) => [c.id, c.cnpj]));
  return items.flatMap((item) => {
    if (item.cte_key) return [];
    const invoice = invoiceById.get(item.invoice_id);
    if (!invoice) return [];
    return [
      {
        item,
        ref: itemRef(item, cnpjById.get(invoice.carrier_id) ?? ""),
        invoice: invoice.number,
      },
    ];
  });
}

/** Pendências por referência (pendingRefKey) -> número da fatura que aguarda o CT-e. */
export function pendingRefIndex(refs: { ref: CteRef; invoice: string }[]): Map<string, string> {
  return new Map(refs.map(({ ref, invoice }) => [pendingRefKey(ref.cnpj, ref.ref), invoice]));
}

/**
 * Liga os itens pendentes aos CT-es já importados (sem gravar: o vínculo é refeito a cada
 * leitura a partir dos XMLs). Cada item ganha `cte_situation`.
 */
export function resolveInvoiceItems<T extends ItemLike>(
  items: T[],
  invoices: { id: string; carrier_id: string; number: string }[],
  carriers: { id: string; cnpj: string }[],
  branches: { id: string; cnpj: string }[],
  ctes: CteLookup[],
): (T & { cte_situation: InvoiceCteSituation })[] {
  const refs = new Map(pendingItemRefs(items, invoices, carriers).map((p) => [p.item, p.ref]));
  return items.map((item) => {
    const ref = refs.get(item);
    if (!ref) return { ...item, cte_situation: "importado" as const };
    const matches = matchCtes(ctes, ref);
    if (matches.length !== 1)
      return {
        ...item,
        cte_situation: matches.length ? ("ambiguo" as const) : ("nao_importado" as const),
      };
    const cte = matches[0]!;
    return {
      ...item,
      cte_key: cte.access_key,
      cte_number: cte.number,
      branch_id: branchOfCte(cte, branches)?.id ?? null,
      charged_total: cte.receivable,
      cte_situation: "importado" as const,
    };
  });
}

/** Resumo dos CT-es de uma fatura para a tela. */
export type InvoiceCteSummary = {
  total: number;
  imported: number;
  /** Números dos CT-es ainda não importados (ou ambíguos), na ordem da planilha. */
  missing: string[];
  ambiguous: string[];
  /** Nenhum CT-e importado: a fatura aguarda a importação dos XMLs. */
  waiting: boolean;
};

export function summarizeInvoiceCtes(
  items: { cte_number: string; cte_situation?: InvoiceCteSituation; cte_key: string | null }[],
): InvoiceCteSummary {
  const situation = (i: (typeof items)[number]) =>
    i.cte_situation ?? (i.cte_key ? "importado" : "nao_importado");
  const missing = items.filter((i) => situation(i) === "nao_importado").map((i) => i.cte_number);
  const ambiguous = items.filter((i) => situation(i) === "ambiguo").map((i) => i.cte_number);
  const imported = items.length - missing.length - ambiguous.length;
  return {
    total: items.length,
    imported,
    missing,
    ambiguous,
    waiting: items.length > 0 && imported === 0,
  };
}
