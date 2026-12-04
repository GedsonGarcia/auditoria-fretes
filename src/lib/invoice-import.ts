import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { buildInvoices, type MissingCtes, type SheetInvoice } from "./invoice-sheet";
import {
  INVOICE_LOOKUP_BATCH,
  lookupImportedCtes,
  pendingItemRefs,
  pendingRefIndex,
} from "./invoice-pending";

export { INVOICE_LOOKUP_BATCH };

/**
 * Importa as faturas da planilha: confere permissão e cadastros, busca os CT-es citados nos
 * XMLs importados (em lotes), monta as faturas e grava tudo de uma vez pela função
 * `audit_import_invoices` (uma transação: ou grava tudo, ou nada). CT-e ainda não importado
 * não bloqueia: a fatura é gravada com ele pendente e o resultado lista os números faltantes.
 */
export async function importInvoiceSheet(
  supabase: SupabaseClient<Database>,
  data: { file_name: string; invoices: SheetInvoice[] },
  today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" }),
): Promise<InvoiceImportResult> {
  const permission = await supabase.rpc("audit_can_write");
  if (permission.error || !permission.data)
    throw new Error("Seu perfil não possui permissão para importar faturas.");
  const [carriers, branches, invoices] = await Promise.all([
    supabase.from("carriers").select("id,cnpj,active"),
    supabase.from("branches").select("id,cnpj").eq("active", true),
    supabase.from("invoices").select("id,carrier_id,number"),
  ]);
  if (carriers.error || branches.error || invoices.error)
    throw new Error("Não foi possível conferir os cadastros.");

  // CT-es citados na planilha: por chave de 44 dígitos ou por número + raiz do CNPJ.
  const ctes = await lookupImportedCtes(
    supabase,
    data.invoices.flatMap((bill) => bill.ctes.map((ref) => ({ cnpj: bill.cnpj, ref }))),
  );

  const invoicedKeys = new Map<string, string>();
  const numberById = new Map(invoices.data.map((i) => [i.id, i.number]));
  const foundKeys = ctes.map((c) => c.access_key);
  for (let i = 0; i < foundKeys.length; i += INVOICE_LOOKUP_BATCH) {
    const items = await supabase
      .from("invoice_items")
      .select("cte_key,invoice_id")
      .in("cte_key", foundKeys.slice(i, i + INVOICE_LOOKUP_BATCH));
    if (items.error) throw new Error("Não foi possível conferir as faturas já importadas.");
    for (const item of items.data)
      if (item.cte_key)
        invoicedKeys.set(item.cte_key, numberById.get(item.invoice_id) ?? "já importada");
  }
  // CT-es que outras faturas já aguardam (gravados sem chave até o XML chegar).
  const pending = await supabase
    .from("invoice_items")
    .select("invoice_id,cte_key,cte_number,source_row")
    .is("cte_key", null);
  if (pending.error) throw new Error("Não foi possível conferir as faturas já importadas.");
  const pendingRefs = pendingRefIndex(
    pendingItemRefs(
      pending.data.map((p) => ({ ...p, branch_id: null, charged_total: null })),
      invoices.data,
      carriers.data,
    ),
  );

  const built = buildInvoices(
    data.invoices,
    { carriers: carriers.data.filter((c) => c.active), branches: branches.data },
    ctes,
    { today, existingInvoices: invoices.data, invoicedKeys, pendingRefs },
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
  if (result.error) {
    if (result.error.code === "23505")
      throw new Error(
        "Esta planilha, fatura ou CT-e já foi importado. Nenhum registro foi duplicado.",
      );
    // Banco ainda sem suporte a CT-e pendente (filial obrigatória no item da fatura).
    if (result.error.code === "23502" && built.missing.length)
      throw new Error(
        [
          "Nenhuma fatura foi importada: o banco ainda não aceita faturas com CT-e não importado.",
          "Importe os XMLs destes CT-es e tente de novo, ou peça a atualização do banco ao administrador:",
          ...built.missing
            .slice(0, 15)
            .map((m) => `Fatura ${m.invoice}: ${listNumbers(m.numbers)}.`),
        ].join("\n"),
      );
    throw new Error("Não foi possível importar. Nenhum registro desta planilha foi salvo.");
  }
  const totalCtes = built.invoices.reduce((n, i) => n + i.items.length, 0);
  const missingCount = built.missing.reduce((n, m) => n + m.numbers.length, 0);
  return {
    count: result.data,
    ctes: totalCtes - missingCount,
    missing: built.missing,
  };
}

export type InvoiceImportResult = {
  /** Faturas gravadas. */
  count: number;
  /** CT-es localizados nos XMLs importados. */
  ctes: number;
  /** CT-es não importados, por fatura (all = fatura aguardando a importação de CT-es). */
  missing: MissingCtes[];
};

const listNumbers = (numbers: string[]) =>
  `${numbers.slice(0, 20).join(", ")}${numbers.length > 20 ? ` e mais ${numbers.length - 20}` : ""}`;
