import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { buildInvoices, type CteLookup, type SheetInvoice } from "./invoice-sheet";

/** Tamanho dos lotes de consulta (o filtro `in` vai na URL do PostgREST). */
export const INVOICE_LOOKUP_BATCH = 300;

/**
 * Importa as faturas da planilha: confere permissão e cadastros, busca os CT-es citados nos
 * XMLs importados (em lotes), monta as faturas e grava tudo de uma vez pela função
 * `audit_import_invoices` (uma transação: ou grava tudo, ou nada).
 */
export async function importInvoiceSheet(
  supabase: SupabaseClient<Database>,
  data: { file_name: string; invoices: SheetInvoice[] },
  today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" }),
): Promise<{ count: number; ctes: number }> {
  const permission = await supabase.rpc("audit_can_write");
  if (permission.error || !permission.data)
    throw new Error("Seu perfil não possui permissão para importar faturas.");
  const [carriers, branches, invoices] = await Promise.all([
    supabase.from("carriers").select("id,cnpj").eq("active", true),
    supabase.from("branches").select("id,cnpj").eq("active", true),
    supabase.from("invoices").select("id,carrier_id,number"),
  ]);
  if (carriers.error || branches.error || invoices.error)
    throw new Error("Não foi possível conferir os cadastros.");

  // CT-es citados na planilha: por chave de 44 dígitos ou por número + raiz do CNPJ.
  const keys = new Set<string>();
  const numbersByRoot = new Map<string, Set<string>>();
  for (const bill of data.invoices)
    for (const ref of bill.ctes) {
      if (ref.length === 44) keys.add(ref);
      else {
        const root = bill.cnpj.slice(0, 8);
        numbersByRoot.set(root, (numbersByRoot.get(root) ?? new Set()).add(ref));
      }
    }
  const columns = "access_key,number,carrier_cnpj,payer_cnpj,sender_cnpj,recipient_cnpj,receivable";
  const chunks = <T>(list: T[]) =>
    Array.from({ length: Math.ceil(list.length / INVOICE_LOOKUP_BATCH) }, (_, i) =>
      list.slice(i * INVOICE_LOOKUP_BATCH, (i + 1) * INVOICE_LOOKUP_BATCH),
    );
  const queries = [
    ...chunks([...keys]).map((part) =>
      supabase.from("imported_ctes").select(columns).in("access_key", part),
    ),
    ...[...numbersByRoot].flatMap(([root, numbers]) =>
      chunks([...numbers]).map((part) =>
        supabase
          .from("imported_ctes")
          .select(columns)
          .like("carrier_cnpj", `${root}%`)
          .in("number", part),
      ),
    ),
  ];
  const found = await Promise.all(queries);
  if (found.some((r) => r.error)) throw new Error("Não foi possível buscar os CT-es importados.");
  const ctes = new Map<string, CteLookup>();
  for (const r of found)
    for (const row of r.data ?? [])
      ctes.set(row.access_key, {
        ...row,
        receivable: row.receivable === null ? null : Number(row.receivable),
      });

  const invoicedKeys = new Map<string, string>();
  const foundKeys = [...ctes.keys()];
  const numberById = new Map(invoices.data.map((i) => [i.id, i.number]));
  for (const part of chunks(foundKeys)) {
    const items = await supabase
      .from("invoice_items")
      .select("cte_key,invoice_id")
      .in("cte_key", part);
    if (items.error) throw new Error("Não foi possível conferir as faturas já importadas.");
    for (const item of items.data)
      if (item.cte_key)
        invoicedKeys.set(item.cte_key, numberById.get(item.invoice_id) ?? "já importada");
  }

  const built = buildInvoices(
    data.invoices,
    { carriers: carriers.data, branches: branches.data },
    [...ctes.values()],
    {
      today,
      existingInvoices: invoices.data,
      invoicedKeys,
    },
  );
  if (built.problems.length)
    throw new Error(
      [
        "Nenhuma fatura foi importada. Corrija e importe de novo:",
        ...built.problems.slice(0, 15),
        ...(built.problems.length > 15
          ? [`… e mais ${built.problems.length - 15} pendência(s).`]
          : []),
      ].join("\n"),
    );

  const payloadText = JSON.stringify(built.invoices);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(payloadText));
  const content_hash = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  const result = await supabase.rpc("audit_import_invoices", {
    payload: { file_name: data.file_name, content_hash, invoices: built.invoices },
  });
  if (result.error)
    throw new Error(
      result.error.code === "23505"
        ? "Esta planilha, fatura ou CT-e já foi importado. Nenhum registro foi duplicado."
        : "Não foi possível importar. Nenhum registro desta planilha foi salvo.",
    );
  return {
    count: result.data,
    ctes: built.invoices.reduce((n, i) => n + i.items.length, 0),
  };
}
