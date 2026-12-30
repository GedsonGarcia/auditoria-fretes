import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/integrations/supabase/types";
import { collectCtes, readXmlFiles, summarizeRejections } from "@/lib/cte-import";
import { withCepInIcms } from "@/lib/cte-imported";
import type { ImportedCte } from "@/lib/cte-xml";
import { planFolder, type FolderFile, type KnownCte } from "@/lib/invoice-folder";
import { importInvoiceSheet } from "@/lib/invoice-import";
import { readAllPages } from "@/lib/read-all";
import type { RunQuery } from "./databricks";
import { changedPickups, fetchPickups, rowWithPickups } from "./embarques";

/** As três etapas da rotina. Todas gravam pelas mesmas funções do banco que a tela usa. */

type Client = SupabaseClient<Database>;
export type StepOptions = { simulate: boolean; log: (text: string) => void };

const IMPORT_BATCH = 500;
const LOOKUP_BATCH = 200;
const RETENTION_MONTHS = 6;

const chunk = <T>(list: T[], size: number) =>
  Array.from({ length: Math.ceil(list.length / size) }, (_, i) =>
    list.slice(i * size, (i + 1) * size),
  );
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

async function sendCtes(portal: Client, rows: unknown[]) {
  const total = { inserted: 0, updated: 0, skipped_old: 0 };
  for (const part of chunk(rows, IMPORT_BATCH)) {
    const saved = await portal.rpc("audit_import_ctes", { payload: { ctes: part as Json } });
    if (saved.error) throw new Error(`O portal recusou os CT-es: ${saved.error.message}`);
    const r = (saved.data ?? {}) as Record<string, unknown>;
    for (const k of Object.keys(total) as (keyof typeof total)[]) total[k] += Number(r[k] ?? 0);
  }
  return total;
}

async function savedCtes(portal: Client, keys: string[]): Promise<KnownCte[]> {
  const out: KnownCte[] = [];
  for (const part of chunk(keys, LOOKUP_BATCH)) {
    const found = await portal
      .from("imported_ctes")
      .select("access_key,total_freight,payer_cnpj,sender_cnpj,recipient_cnpj")
      .in("access_key", part);
    if (found.error) throw new Error("Não foi possível consultar os CT-es do portal.");
    for (const c of found.data)
      out.push({
        key: c.access_key,
        amount: c.total_freight === null ? null : Number(c.total_freight),
        parties: [c.payer_cnpj, c.sender_cnpj, c.recipient_cnpj].map((p) => p ?? ""),
      });
  }
  return out;
}

/** Só os CT-es que o portal ainda não tem. */
async function sendNewCtes(portal: Client, ctes: ImportedCte[], simulate: boolean) {
  const known = new Set(
    (
      await savedCtes(
        portal,
        ctes.map((c) => c.access_key),
      )
    ).map((c) => c.key),
  );
  const fresh = ctes.filter((c) => !known.has(c.access_key));
  if (simulate || !fresh.length) return { fresh: fresh.length, inserted: 0, skipped_old: 0 };
  const saved = await sendCtes(portal, fresh.map(withCepInIcms));
  return { fresh: fresh.length, ...saved };
}

/** Etapa 1: importa os XMLs de CT-e que ainda não estão no portal. */
export async function importXmls(portal: Client, files: File[], { simulate, log }: StepOptions) {
  if (!files.length) return log("Nenhum XML novo na pasta.");
  const opened = await readXmlFiles(files);
  const read = collectCtes(opened.xmls);
  const sent = await sendNewCtes(portal, read.ctes, simulate);
  log(
    `${files.length} arquivo(s) novo(s), ${read.ctes.length} CT-e(s) lido(s); ${
      simulate ? `${sent.fresh} seria(m) importado(s)` : `${sent.inserted} importado(s)`
    }, ${read.ctes.length - sent.fresh} já estava(m) no portal.`,
  );
  if (sent.skipped_old) log(`${sent.skipped_old} CT-e(s) com mais de 6 meses não entraram.`);
  for (const g of summarizeRejections([...opened.rejected, ...read.rejected]))
    log(`${g.count} arquivo(s) recusado(s): ${g.error} (ex.: ${g.examples.join("; ")})`);
}

/** Etapa 2: importa as faturas prontas da pasta; as outras ficam listadas com o motivo. */
export async function importInvoiceFolders(
  portal: Client,
  files: FolderFile[],
  { simulate, log }: StepOptions,
  today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" }),
) {
  const [carriers, branches, invoices, items] = await Promise.all([
    readAllPages((a, b) => portal.from("carriers").select("*").order("id").range(a, b)),
    readAllPages((a, b) => portal.from("branches").select("*").order("id").range(a, b)),
    readAllPages((a, b) =>
      portal.from("invoices").select("id,carrier_id,number").order("id").range(a, b),
    ),
    readAllPages((a, b) =>
      portal.from("invoice_items").select("invoice_id,cte_key").order("id").range(a, b),
    ),
  ]);
  if (!carriers.data || !branches.data || !invoices.data || !items.data)
    throw new Error("Não foi possível ler os cadastros do portal.");
  const plan = await planFolder(
    files,
    {
      carriers: carriers.data,
      branches: branches.data,
      invoices: invoices.data,
      items: items.data,
    },
    { today, retentionMonths: RETENTION_MONTHS, findCtes: (keys) => savedCtes(portal, keys) },
  );
  const ready = plan.invoices.filter((i) => i.status === "ready");
  let failed = 0;
  if (!simulate) {
    const ctes = new Map(ready.flatMap((i) => i.newCtes).map((c) => [c.access_key, c]));
    await sendNewCtes(portal, [...ctes.values()], false);
  }
  for (const i of ready) {
    const label = `Fatura ${i.number} (${i.carrierName}, ${i.keys.length} CT-e(s))`;
    try {
      // Uma fatura por vez: o erro de uma não impede as outras.
      if (!simulate)
        await importInvoiceSheet(
          portal,
          {
            file_name: `Rotina: fatura ${i.number}`,
            invoices: [
              {
                cnpj: i.carrierCnpj,
                number: i.number,
                issued_on: null,
                due_on: i.dueOn,
                declared_total: i.total,
                ctes: i.keys,
              },
            ],
          },
          today,
        );
      log(`${label}: ${simulate ? "seria importada" : "importada"}. ${i.warning}`.trim());
    } catch (error) {
      failed++;
      log(`${label}: ERRO. ${message(error)}`);
    }
  }
  for (const i of plan.invoices.filter((x) => x.status !== "ready"))
    log(
      `${i.number ? `Fatura ${i.number}` : i.folder}: ${
        i.status === "waiting" ? "aguardando CT-es" : "precisa de atenção"
      }. ${i.reasons.join(" ")}`,
    );
  log(`${plan.skipped} fatura(s) da pasta já estava(m) no portal.`);
  if (failed) throw new Error(`${failed} fatura(s) não foram importadas.`);
}

/** Etapa 3: busca o embarque das notas dos CT-es recentes e regrava só os CT-es que mudaram. */
export async function updatePickups(
  portal: Client,
  run: RunQuery,
  sql: string,
  since: string,
  { simulate, log }: StepOptions,
): Promise<Map<string, string>> {
  const ctes = await readAllPages((a, b) =>
    portal
      .from("imported_ctes")
      .select("access_key,invoice_keys,icms")
      .gte("issued_at", since)
      .order("access_key")
      .range(a, b),
  );
  if (!ctes.data) throw new Error("Não foi possível ler os CT-es do portal.");
  const keys = [...new Set(ctes.data.flatMap((c) => c.invoice_keys ?? []))];
  if (!keys.length) {
    log("Nenhum CT-e com nota no período.");
    return new Map();
  }
  const dates = await fetchPickups(run, sql, keys);
  log(`${keys.length} nota(s) de ${ctes.data.length} CT-e(s): ${dates.size} com data de embarque.`);
  if (!dates.size)
    throw new Error(
      "O Databricks não devolveu nenhuma data: tabela em recarga ou consulta errada. Nada foi alterado.",
    );
  const changed = changedPickups(ctes.data, dates);
  if (simulate) log(`${changed.size} CT-e(s) seria(m) atualizado(s).`);
  else {
    let updated = 0;
    for (const part of chunk([...changed.keys()], LOOKUP_BATCH)) {
      // Relê a linha inteira na hora de gravar, para não desfazer uma importação feita agora.
      const rows = await portal.from("imported_ctes").select("*").in("access_key", part);
      if (rows.error) throw new Error("Não foi possível ler os CT-es do portal.");
      const saved = await sendCtes(
        portal,
        rows.data.map((r) => rowWithPickups(r, changed.get(r.access_key) ?? {})),
      );
      updated += saved.updated;
    }
    log(`${updated} CT-e(s) atualizado(s); os demais não mudaram.`);
  }
  return dates;
}
