import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { errorMessage } from "./audit-schemas";
import { collectCtes } from "./cte-import";
import { withCepInIcms } from "./cte-imported";
import type { XmlParser } from "./cte-xml";
import {
  describeIssues,
  EMAIL_IMPORT_LIMITS,
  emailImportSchema,
  failureResponse,
  overallStatus,
  type EmailImportBody,
  type EmailImportFile,
  type EmailImportResponse,
  type InvoiceOutcome,
  type InvoiceSituation,
} from "./email-import";
import { importInvoiceSheet } from "./invoice-import";
import {
  lookupImportedCtes,
  pendingItemRefs,
  resolveInvoiceItems,
  summarizeInvoiceCtes,
} from "./invoice-pending";
import {
  findCarrier,
  invoiceSheetSchema,
  parseInvoiceSheet,
  parseSheetDate,
  splitCteNumbers,
  type MissingCtes,
  type SheetInvoice,
} from "./invoice-sheet";
import { readSpreadsheetBytes } from "./xlsx";

/**
 * Porta de entrada da rotina diária que lê a pasta "Faturas" do Outlook. Roda só no servidor,
 * com o cliente de serviço do banco (não há usuário logado): a rota confere o token antes.
 */

type Client = SupabaseClient<Database>;

/** Lote máximo da função audit_import_ctes. */
const CTE_BATCH = 500;
/** Depois deste tempo, um e-mail parado "em processamento" pode ser retomado. */
export const STALE_PROCESSING_MS = 15 * 60 * 1000;

const json = (status: number, body: EmailImportResponse, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...headers },
  });

/**
 * Confere `Authorization: Bearer <token>` com o secret EMAIL_IMPORT_TOKEN em tempo constante
 * (mesmo padrão de cron-auth.ts: compara os resumos SHA-256). Devolve a resposta de recusa,
 * ou null quando o token confere.
 */
export async function authorizeEmailImport(
  request: Request,
  secret: string | undefined,
): Promise<Response | null> {
  if (!secret)
    return json(
      503,
      failureResponse(
        "A importação por e-mail ainda não está configurada: crie o secret EMAIL_IMPORT_TOKEN no Lovable.",
      ),
    );
  const match = /^Bearer ([^\s,]+)$/.exec(request.headers.get("authorization") ?? "");
  const token = match?.[1] ?? "";
  const { createHash, timingSafeEqual } = await import("node:crypto");
  const digest = (value: string) => createHash("sha256").update(value, "utf8").digest();
  const matches = timingSafeEqual(digest(token), digest(secret));
  if (!token || !matches)
    return json(
      401,
      failureResponse(
        "Token ausente ou inválido. Envie o cabeçalho Authorization: Bearer <token> com o valor do secret EMAIL_IMPORT_TOKEN.",
      ),
    );
  return null;
}

/** Lê o corpo respeitando o limite de tamanho; null quando passa do limite. */
async function readBody(request: Request, limit: number): Promise<string | null> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > limit) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let out = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      return null;
    }
    out += decoder.decode(value, { stream: true });
  }
  return out + decoder.decode();
}

/** Tabela do registro (ainda fora dos tipos gerados do banco até a migração ser aplicada). */
const logTable = (supabase: Client) =>
  (supabase as unknown as SupabaseClient).from("email_imports");

const MISSING_TABLE = new Set(["42P01", "PGRST205", "PGRST204"]);
const NOT_READY =
  "O banco ainda não está preparado para a importação por e-mail. Aplique a migração de docs/importacao-email.sql (peça ao Lovable) e tente de novo.";

/**
 * Atende uma chamada da rotina: token, tamanho, corpo, registro único por message_id
 * (o mesmo e-mail devolve o resultado anterior sem reimportar), importação e registro.
 */
export async function handleEmailImportRequest(
  request: Request,
  deps: { secret: string | undefined; supabase: () => Client; parser: XmlParser; now?: () => Date },
): Promise<Response> {
  const denied = await authorizeEmailImport(request, deps.secret);
  if (denied) return denied;

  const raw = await readBody(request, EMAIL_IMPORT_LIMITS.bodyBytes);
  if (raw === null)
    return json(
      413,
      failureResponse(
        `A chamada passa do limite de ${EMAIL_IMPORT_LIMITS.bodyBytes / 1024 / 1024} MB. Envie os anexos deste e-mail em mais de uma chamada ou importe pela tela.`,
      ),
    );
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(raw);
  } catch {
    return json(400, failureResponse("O corpo da chamada não é um JSON válido."));
  }
  const parsed = emailImportSchema.safeParse(parsedJson);
  if (!parsed.success)
    return json(
      400,
      failureResponse("Corpo da chamada inválido:", ...describeIssues(parsed.error)),
    );
  const body = parsed.data;

  const supabase = deps.supabase();
  const now = deps.now ?? (() => new Date());
  const log = () => logTable(supabase);

  // Registro único por message_id: quem insere primeiro processa o e-mail.
  const files: EmailImportFile[] = [
    ...body.xmls.map((f) => ({ nome: f.file_name, tipo: "XML" as const })),
    ...body.sheets.map((f) => ({ nome: f.file_name, tipo: "Planilha" as const })),
    ...body.invoices.map((f) => ({ nome: f.file_name, tipo: "Fatura (PDF)" as const })),
  ];
  let claim: Awaited<ReturnType<ReturnType<typeof log>["insert"]>>;
  try {
    claim = await log().insert({
      message_id: body.message_id,
      received_at: body.received_at,
      subject: body.subject,
      sender: body.sender,
      files,
      status: "processando",
      created_at: now().toISOString(),
    });
  } catch (error) {
    console.error("[importar-email] banco", error);
    return json(503, failureResponse("O banco de dados do portal não respondeu. Tente de novo."));
  }
  if (claim.error) {
    if (MISSING_TABLE.has(claim.error.code ?? "")) return json(503, failureResponse(NOT_READY));
    if (claim.error.code !== "23505")
      return json(500, failureResponse("Não foi possível registrar a importação. Tente de novo."));
    const previous = await log()
      .select("status,result,created_at")
      .eq("message_id", body.message_id)
      .maybeSingle();
    if (previous.error || !previous.data)
      return json(500, failureResponse("Não foi possível consultar a importação anterior."));
    const row = previous.data as {
      status: string;
      result: EmailImportResponse | null;
      created_at: string;
    };
    if (row.status !== "processando" && row.result)
      return json(200, row.result, { "x-importacao-repetida": "sim" });
    // Em processamento há pouco: outra chamada está cuidando deste e-mail.
    const cutoff = new Date(now().getTime() - STALE_PROCESSING_MS).toISOString();
    const retaken = await log()
      .update({ created_at: now().toISOString() })
      .eq("message_id", body.message_id)
      .eq("status", "processando")
      .lt("created_at", cutoff)
      .select("message_id");
    if (retaken.error || !retaken.data?.length)
      return json(
        409,
        failureResponse("Este e-mail já está sendo importado. Tente de novo em alguns minutos."),
      );
  }
  const release = () =>
    log().delete().eq("message_id", body.message_id).eq("status", "processando");

  // Banco sem a liberação da rotina (migração não aplicada): não grava nada nem guarda o erro.
  const ready = await supabase.rpc("audit_can_write");
  if (ready.error || !ready.data) {
    await release();
    return json(503, failureResponse(NOT_READY));
  }

  let result: EmailImportResponse;
  try {
    result = await runEmailImport(supabase, body, deps.parser);
  } catch (error) {
    console.error("[importar-email]", error);
    await release();
    return json(
      500,
      failureResponse(
        "Falha inesperada ao importar este e-mail. Nada ficou registrado como importado: tente de novo.",
      ),
    );
  }
  const finished = await log()
    .update({
      status: result.status,
      result,
      messages: result.mensagens,
      finished_at: now().toISOString(),
    })
    .eq("message_id", body.message_id);
  if (finished.error) console.error("[importar-email] registro", finished.error);
  return json(200, result);
}

/** CNPJ com 11 a 14 dígitos (Excel e PDF perdem zeros à esquerda) completado até 14. */
function normalizeCnpj(value: string): string {
  const digits = value.replace(/\D/g, "");
  if (digits.length < 11 || digits.length > 14)
    throw new Error(`CNPJ inválido: ${value || "vazio"}`);
  return digits.padStart(14, "0");
}

const isIgnorableXml = (error: string) => /NF-e|evento/.test(error);
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const listNumbers = (numbers: string[]) =>
  `${numbers.slice(0, 20).join(", ")}${numbers.length > 20 ? ` e mais ${numbers.length - 20}` : ""}`;

/**
 * Importa um e-mail: primeiro os XMLs (para as faturas encontrarem os CT-es), depois as
 * planilhas (cada uma de uma vez: ou entra tudo, ou nada) e por último as faturas lidas dos
 * PDFs (cada uma sozinha). Fatura já importada não é gravada de novo.
 */
export async function runEmailImport(
  supabase: Client,
  body: EmailImportBody,
  parser: XmlParser,
): Promise<EmailImportResponse> {
  const mensagens: string[] = [];
  const faturas: InvoiceOutcome[] = [];
  const ctes = { inseridos: 0, atualizados: 0, ignorados: 0 };
  let done = 0;
  let failed = 0;

  // 1. XMLs de CT-e.
  if (body.xmls.length) {
    const collected = collectCtes(
      body.xmls.map((x) => ({ name: x.file_name, text: x.content })),
      parser,
    );
    for (const r of collected.rejected) {
      if (isIgnorableXml(r.error)) {
        ctes.ignorados++;
        mensagens.push(`XML ${r.name} ignorado: ${r.error}.`);
      } else {
        failed++;
        mensagens.push(`XML ${r.name} recusado: ${r.error}.`);
      }
    }
    if (collected.duplicates) {
      ctes.ignorados += collected.duplicates;
      mensagens.push(
        `${plural(collected.duplicates, "XML repetido", "XMLs repetidos")} no e-mail (mesmo CT-e).`,
      );
    }
    for (let i = 0; i < collected.ctes.length; i += CTE_BATCH) {
      const batch = collected.ctes.slice(i, i + CTE_BATCH);
      const saved = await supabase.rpc("audit_import_ctes", {
        payload: { ctes: batch.map(withCepInIcms) },
      });
      if (saved.error) {
        failed += batch.length;
        mensagens.push(
          `Não foi possível gravar ${plural(batch.length, "CT-e", "CT-es")}: nenhum CT-e deste lote foi salvo.`,
        );
        continue;
      }
      const r = (saved.data ?? {}) as Record<string, unknown>;
      const n = (k: string) => (typeof r[k] === "number" ? (r[k] as number) : 0);
      ctes.inseridos += n("inserted");
      ctes.atualizados += n("updated");
      ctes.ignorados += n("skipped_old");
      done += n("inserted") + n("updated");
      if (n("skipped_old"))
        mensagens.push(
          `${plural(n("skipped_old"), "CT-e emitido", "CT-es emitidos")} há mais de 6 meses não ${n("skipped_old") === 1 ? "foi importado" : "foram importados"} (o portal guarda 6 meses).`,
        );
    }
  }

  // Cadastro de transportadoras, para achar faturas já importadas e mostrar o nome.
  const carriersResult = await supabase
    .from("carriers")
    .select("id,cnpj,active,legal_name,display_name");
  if (carriersResult.error) throw new Error("Não foi possível ler as transportadoras.");
  const carriers = carriersResult.data;
  const carrierLabel = (cnpj: string) => {
    const id = findCarrier(cnpj, carriers)?.id;
    const c = carriers.find((x) => x.id === id);
    return c ? c.display_name || c.legal_name : cnpj;
  };
  const seen = new Set<string>();

  /** Situação de uma fatura já gravada, com os CT-es que chegaram depois. */
  async function existingSituation(invoice: {
    id: string;
    carrier_id: string;
    number: string;
  }): Promise<InvoiceSituation> {
    const items = await supabase
      .from("invoice_items")
      .select("invoice_id,branch_id,cte_key,cte_number,charged_total,source_row")
      .eq("invoice_id", invoice.id);
    if (items.error) throw new Error("Não foi possível ler os CT-es da fatura.");
    const rows = items.data.map((i) => ({
      ...i,
      branch_id: i.branch_id as string | null,
      charged_total: i.charged_total === null ? null : Number(i.charged_total),
    }));
    const pending = pendingItemRefs(rows, [invoice], carriers);
    const found = pending.length
      ? await lookupImportedCtes(
          supabase,
          pending.map((p) => p.ref),
        )
      : [];
    const summary = summarizeInvoiceCtes(resolveInvoiceItems(rows, [invoice], carriers, [], found));
    if (summary.waiting) return "aguardando importação de CT-es";
    return summary.missing.length || summary.ambiguous.length ? "com CT-e pendente" : "completa";
  }

  /**
   * Grava um grupo de faturas (uma planilha inteira ou uma fatura de PDF) de uma vez.
   * Faturas já importadas (antes ou neste e-mail) ficam de fora, sem duplicar.
   */
  async function importGroup(origin: string, fileName: string, invoices: SheetInvoice[]) {
    const fresh: SheetInvoice[] = [];
    for (const bill of invoices) {
      const carrier = findCarrier(bill.cnpj, carriers);
      const key = `${carrier?.id ?? bill.cnpj}|${bill.number}`;
      if (seen.has(key)) {
        mensagens.push(
          `Fatura ${bill.number} (${origin} ${fileName}) já veio neste e-mail: considerada uma vez.`,
        );
        continue;
      }
      seen.add(key);
      if (carrier) {
        const existing = await supabase
          .from("invoices")
          .select("id,carrier_id,number")
          .eq("carrier_id", carrier.id)
          .eq("number", bill.number)
          .maybeSingle();
        if (existing.error) throw new Error("Não foi possível conferir as faturas já importadas.");
        if (existing.data) {
          done++;
          faturas.push({
            numero: bill.number,
            transportadora: carrierLabel(bill.cnpj),
            situacao: await existingSituation(existing.data),
            mensagem: "Fatura já estava importada; nada foi duplicado.",
          });
          continue;
        }
      }
      fresh.push(bill);
    }
    if (!fresh.length) return;
    try {
      const result = await importInvoiceSheet(supabase, { file_name: fileName, invoices: fresh });
      const missingBy = new Map<string, MissingCtes>(result.missing.map((m) => [m.invoice, m]));
      for (const bill of fresh) {
        const missing = missingBy.get(bill.number);
        done++;
        faturas.push({
          numero: bill.number,
          transportadora: carrierLabel(bill.cnpj),
          situacao: !missing
            ? "completa"
            : missing.all
              ? "aguardando importação de CT-es"
              : "com CT-e pendente",
          mensagem: !missing
            ? `Importada com ${plural(bill.ctes.length, "CT-e", "CT-es")}.`
            : missing.all
              ? `Importada. Nenhum dos ${plural(bill.ctes.length, "CT-e", "CT-es")} foi importado ainda: a fatura fica aguardando os XMLs.`
              : `Importada. CT-e(s) ainda não importado(s): ${listNumbers(missing.numbers)}.`,
        });
      }
    } catch (error) {
      const lines = errorMessage(error).split("\n");
      for (const bill of fresh) {
        failed++;
        const own = lines.find((l) => l.startsWith(`Fatura ${bill.number}:`));
        faturas.push({
          numero: bill.number,
          transportadora: carrierLabel(bill.cnpj),
          situacao: "erro",
          mensagem: own
            ? own.replace(/^Fatura [^:]+:\s*/, "")
            : fresh.length > 1 && lines.length > 1
              ? "Não importada: outra fatura desta planilha tem problema (a planilha entra inteira ou não entra)."
              : (lines[0] ?? "Não foi possível importar."),
        });
      }
      mensagens.push(`${origin} ${fileName}: ${lines[0]}`);
    }
  }

  // 2. Planilhas, no formato da importação manual.
  for (const sheet of body.sheets) {
    let invoices: SheetInvoice[];
    try {
      const bytes = Uint8Array.from(atob(sheet.content_base64.replace(/\s/g, "")), (c) =>
        c.charCodeAt(0),
      );
      invoices = parseInvoiceSheet(await readSpreadsheetBytes(sheet.file_name, bytes));
      invoiceSheetSchema.parse({ file_name: sheet.file_name, invoices });
    } catch (error) {
      failed++;
      const reason =
        error instanceof DOMException ||
        (error instanceof Error && error.name === "InvalidCharacterError")
          ? "conteúdo em base64 inválido."
          : errorMessage(error);
      mensagens.push(`Planilha ${sheet.file_name}: ${reason}`);
      continue;
    }
    await importGroup("Planilha", sheet.file_name, invoices);
  }

  // 3. Faturas lidas dos PDFs.
  for (const pdf of body.invoices) {
    let bill: SheetInvoice;
    try {
      const number = pdf.number.trim();
      if (!number) throw new Error("número da fatura vazio");
      const refs = [...new Set(pdf.ctes.flatMap(splitCteNumbers))];
      if (!refs.length) throw new Error("nenhum CT-e informado");
      bill = {
        cnpj: normalizeCnpj(pdf.carrier_cnpj),
        number,
        issued_on: parseSheetDate(pdf.issued_on ?? ""),
        due_on: parseSheetDate(pdf.due_on ?? ""),
        declared_total:
          pdf.declared_total === null || pdf.declared_total === undefined
            ? null
            : Math.round(pdf.declared_total * 100) / 100,
        ctes: refs,
      };
      invoiceSheetSchema.parse({ file_name: pdf.file_name, invoices: [bill] });
    } catch (error) {
      failed++;
      const reason = errorMessage(error);
      faturas.push({
        numero: pdf.number.trim() || "(sem número)",
        transportadora: pdf.carrier_cnpj.replace(/\D/g, "") || "(sem CNPJ)",
        situacao: "erro",
        mensagem: `Dados da fatura do PDF ${pdf.file_name} inválidos: ${reason}`,
      });
      continue;
    }
    await importGroup("PDF", pdf.file_name, [bill]);
  }

  if (!body.xmls.length && !body.sheets.length && !body.invoices.length)
    mensagens.push("O e-mail não trouxe XML, planilha nem fatura para importar.");
  else if (!done && !failed)
    mensagens.push("Nada novo foi importado deste e-mail: confira os anexos.");
  return { status: overallStatus(done, failed), ctes, faturas, mensagens };
}
