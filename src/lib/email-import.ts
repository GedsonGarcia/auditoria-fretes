import { z } from "zod";

/**
 * Importação automática por e-mail: contrato do endpoint `POST /api/automacao/importar-email`
 * (chamado pela rotina diária que lê a pasta "Faturas" do Outlook) e textos da tela
 * "Importações automáticas". Um e-mail por chamada.
 */

/** Como a origem aparece onde o app guarda quem importou. */
export const EMAIL_IMPORT_SOURCE = "Rotina de e-mail";

/** Limites de tamanho de cada chamada (documentados em docs/importacao-email.md). */
export const EMAIL_IMPORT_LIMITS = {
  /** Corpo inteiro da chamada. */
  bodyBytes: 25 * 1024 * 1024,
  /** XMLs de CT-e por e-mail. */
  xmls: 500,
  /** Tamanho de cada XML, em caracteres. */
  xmlChars: 1_000_000,
  /** Planilhas por e-mail. */
  sheets: 20,
  /** Cada planilha em base64 (equivale a uma planilha de 5 MB, o limite da tela). */
  sheetBase64Chars: 7_000_000,
  /** Faturas lidas de PDF por e-mail. */
  invoices: 100,
  /** CT-es citados em cada fatura de PDF. */
  invoiceCtes: 5_000,
} as const;

const text = (max: number) => z.string().max(max, `até ${max.toLocaleString("pt-BR")} caracteres`);
const fileName = z
  .string()
  .trim()
  .min(1, "informe o nome do arquivo")
  .max(200, "até 200 caracteres");
const optionalText = (max: number) =>
  text(max)
    .nullish()
    .transform((v) => (v ?? "").trim());

export const emailImportSchema = z.object({
  message_id: z
    .string()
    .trim()
    .min(1, "informe o identificador do e-mail (message_id)")
    .max(998, "até 998 caracteres"),
  subject: optionalText(1000),
  sender: optionalText(320),
  received_at: z
    .string()
    .refine((v) => !Number.isNaN(Date.parse(v)), "data e hora inválidas (use ISO 8601)")
    .nullish()
    .transform((v) => v ?? null),
  xmls: z
    .array(z.object({ file_name: fileName, content: text(EMAIL_IMPORT_LIMITS.xmlChars) }))
    .max(EMAIL_IMPORT_LIMITS.xmls, `até ${EMAIL_IMPORT_LIMITS.xmls} XMLs por e-mail`)
    .default([]),
  sheets: z
    .array(
      z.object({
        file_name: fileName,
        content_base64: text(EMAIL_IMPORT_LIMITS.sheetBase64Chars),
      }),
    )
    .max(EMAIL_IMPORT_LIMITS.sheets, `até ${EMAIL_IMPORT_LIMITS.sheets} planilhas por e-mail`)
    .default([]),
  invoices: z
    .array(
      z.object({
        file_name: fileName,
        carrier_cnpj: text(30),
        number: text(100),
        issued_on: text(30).nullish(),
        due_on: text(30).nullish(),
        declared_total: z.number().finite().nullish(),
        ctes: z
          .array(text(100))
          .max(
            EMAIL_IMPORT_LIMITS.invoiceCtes,
            `até ${EMAIL_IMPORT_LIMITS.invoiceCtes.toLocaleString("pt-BR")} CT-es por fatura`,
          ),
      }),
    )
    .max(EMAIL_IMPORT_LIMITS.invoices, `até ${EMAIL_IMPORT_LIMITS.invoices} faturas por e-mail`)
    .default([]),
});
export type EmailImportBody = z.output<typeof emailImportSchema>;

export type EmailImportStatus = "ok" | "parcial" | "erro";
export type InvoiceSituation =
  "completa" | "com CT-e pendente" | "aguardando importação de CT-es" | "erro";

export type InvoiceOutcome = {
  numero: string;
  transportadora: string;
  situacao: InvoiceSituation;
  mensagem: string;
};

export type EmailImportResponse = {
  status: EmailImportStatus;
  ctes: { inseridos: number; atualizados: number; ignorados: number };
  faturas: InvoiceOutcome[];
  mensagens: string[];
};

/** Resposta de erro (corpo inválido, token errado, banco não preparado…). */
export const failureResponse = (...mensagens: string[]): EmailImportResponse => ({
  status: "erro",
  ctes: { inseridos: 0, atualizados: 0, ignorados: 0 },
  faturas: [],
  mensagens,
});

/**
 * Problemas do corpo da chamada em português (campo: motivo). As mensagens deste arquivo já
 * estão em português (começam com minúscula); as padrão do zod, em inglês, são traduzidas.
 */
export function describeIssues(error: z.ZodError): string[] {
  return error.issues.slice(0, 20).map((issue) => {
    const where = issue.path.length ? `${issue.path.join(".")}: ` : "";
    if (/^[a-zà-ú]/.test(issue.message)) return `${where}${issue.message}`;
    if (issue.code === "invalid_type")
      return `${where}${issue.received === "undefined" ? "campo obrigatório" : `tipo inválido (esperado ${TYPE_NAMES[issue.expected] ?? issue.expected})`}`;
    return `${where}valor inválido`;
  });
}
const TYPE_NAMES: Record<string, string> = {
  string: "texto",
  number: "número",
  array: "lista",
  object: "objeto",
  boolean: "verdadeiro ou falso",
};

/** Situação geral: ok (nada falhou), parcial (algo entrou e algo falhou) ou erro. */
export function overallStatus(done: number, failed: number): EmailImportStatus {
  if (failed === 0 && done > 0) return "ok";
  if (failed > 0 && done > 0) return "parcial";
  return "erro";
}

// ---- tela "Importações automáticas" ----

export type EmailImportFile = { nome: string; tipo: "XML" | "Planilha" | "Fatura (PDF)" };

/** Linha do registro de importações por e-mail (tabela email_imports). */
export type EmailImportLogRow = {
  id: string;
  message_id: string;
  received_at: string | null;
  subject: string;
  sender: string;
  files: EmailImportFile[];
  status: EmailImportStatus | "processando";
  result: EmailImportResponse | null;
  messages: string[];
  created_at: string;
  finished_at: string | null;
};

export const EMAIL_IMPORT_STATUS_LABELS: Record<EmailImportLogRow["status"], string> = {
  ok: "Importado",
  parcial: "Importado em parte",
  erro: "Com erro",
  processando: "Em processamento",
};

export const emailImportListSchema = z.object({
  status: z.enum(["todos", "ok", "parcial", "erro", "processando"]).default("todos"),
});

/** Resumo dos arquivos do e-mail: "3 XMLs, 1 planilha, 2 faturas (PDF)". */
export function filesSummary(files: EmailImportLogRow["files"]): string {
  const count = (tipo: string) => files.filter((f) => f.tipo === tipo).length;
  const parts = [
    [count("XML"), "XML", "XMLs"],
    [count("Planilha"), "planilha", "planilhas"],
    [count("Fatura (PDF)"), "fatura (PDF)", "faturas (PDF)"],
  ] as const;
  const text = parts
    .filter(([n]) => n > 0)
    .map(([n, one, many]) => `${n} ${n === 1 ? one : many}`)
    .join(", ");
  return text || "Nenhum arquivo";
}
