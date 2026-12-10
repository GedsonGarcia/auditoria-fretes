import { z } from "zod";
import { cnpjSchema } from "./audit-schemas";

/**
 * Importação simplificada de faturas: a planilha traz só o CNPJ da transportadora, o número
 * da fatura e os números dos CT-es (uma linha por CT-e, ou vários CT-es na mesma célula).
 * O sistema busca cada CT-e nos XMLs importados e monta a fatura com filial, chave e valor
 * vindos do próprio CT-e. Datas de emissão/vencimento e valor total são colunas opcionais.
 */

export type SheetInvoice = {
  cnpj: string;
  number: string;
  issued_on: string | null;
  due_on: string | null;
  declared_total: number | null;
  /** Números dos CT-es (sem zeros à esquerda) ou chaves de 44 dígitos. */
  ctes: string[];
};

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const invoiceSheetSchema = z.object({
  file_name: z.string().trim().min(1).max(200),
  invoices: z
    .array(
      z.object({
        cnpj: cnpjSchema,
        number: z.string().trim().min(1).max(100),
        issued_on: isoDate.nullable(),
        due_on: isoDate.nullable(),
        declared_total: z.number().nonnegative().nullable(),
        ctes: z
          .array(z.string().regex(/^\d{1,44}$/))
          .min(1)
          .max(5000),
      }),
    )
    .min(1, "A planilha não tem nenhuma fatura.")
    .max(2000)
    .refine(
      (list) => list.reduce((n, i) => n + i.ctes.length, 0) <= 10_000,
      "A planilha pode ter até 10.000 CT-es por importação.",
    ),
});

const norm = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

type Columns = {
  cnpj: number;
  number: number;
  cte: number;
  issued?: number | undefined;
  due?: number | undefined;
  total?: number | undefined;
};

function detectColumns(row: string[]): Columns | null {
  const names = row.map(norm);
  const find = (test: (n: string) => boolean) => {
    const i = names.findIndex(test);
    return i < 0 ? undefined : i;
  };
  // Colunas de outras partes (tomador, filial, destinatário...) não são a transportadora.
  const otherParty = /tomador|filial|ancora|destinat|remetente|cliente|pagador/;
  const isDate = /data|emissao|vencimento|dt/;
  const isMoney = /valor|total|vlr|frete/;
  const cnpj =
    find((n) => n.includes("cnpj") && /transp|emit|emissor|fornec/.test(n)) ??
    find((n) => n.includes("cnpj") && !otherParty.test(n));
  // Número ou chave do CT-e; nunca data, valor ou a chave da NF-e.
  const cteLike = (n: string) =>
    (n.includes("cte") || n.includes("conhecimento")) && !isDate.test(n) && !isMoney.test(n);
  const cte =
    find((n) => cteLike(n) && /num|^n|nro|^cte$|^ctes$/.test(n)) ?? find((n) => cteLike(n));
  const number = find((n) => n.includes("fatura") && !isDate.test(n) && !isMoney.test(n));
  if (cnpj === undefined || cte === undefined || number === undefined) return null;
  const notCte = (n: string) => !n.includes("cte") && !n.includes("conhecimento");
  return {
    cnpj,
    number,
    cte,
    issued: find((n) => n.includes("emissao") && notCte(n)),
    due: find((n) => n.includes("vencimento")),
    total: find((n) => isMoney.test(n) && notCte(n)),
  };
}

/** Data em texto (dd/mm/aaaa ou aaaa-mm-dd) ou serial do Excel -> aaaa-mm-dd. */
export function parseSheetDate(value: string): string | null {
  const v = value.trim();
  if (!v) return null;
  let iso = "";
  const br = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(v);
  if (br) iso = `${br[3]}-${br[2]?.padStart(2, "0")}-${br[1]?.padStart(2, "0")}`;
  else if (/^\d{4}-\d{2}-\d{2}/.test(v)) iso = v.slice(0, 10);
  else if (/^\d{5}(\.\d+)?$/.test(v))
    iso = new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(v)) * 86_400_000)
      .toISOString()
      .slice(0, 10);
  const ok =
    iso && !Number.isNaN(Date.parse(iso)) && new Date(iso).toISOString().slice(0, 10) === iso;
  if (!ok) throw new Error(`data inválida: ${v}`);
  return iso;
}

function parseMoney(value: string): number | null {
  const v = value.trim().replace(/^R\$\s*/, "");
  if (!v) return null;
  const n = Number(v.includes(",") ? v.replace(/\./g, "").replace(",", ".") : v);
  if (!Number.isFinite(n) || n < 0) throw new Error(`valor inválido: ${value}`);
  return Math.round(n * 100) / 100;
}

/** CNPJ digitado como número no Excel perde os zeros à esquerda; completa até 14 dígitos. */
function parseCnpj(value: string) {
  const digits = value.replace(/\.0+$/, "").replace(/\D/g, "");
  if (digits.length < 11 || digits.length > 14)
    throw new Error(`CNPJ inválido: ${value || "vazio"}`);
  return digits.padStart(14, "0");
}

/** Números de CT-e de uma célula ("1001", "1001, 1002", "1001;1002" ou chaves de 44 dígitos). */
export function splitCteNumbers(value: string): string[] {
  return value
    .split(/[\s,;/|]+/)
    .map((part) => part.replace(/\.0+$/, "").replace(/\D/g, ""))
    .filter(Boolean)
    .map((digits) => (digits.length === 44 ? digits : digits.replace(/^0+(?=\d)/, "")));
}

/** Converte as linhas da planilha em faturas (agrupa por CNPJ + número da fatura). */
export function parseInvoiceSheet(rows: string[][]): SheetInvoice[] {
  const filled = rows
    .map((r, i) => ({ r, line: i + 1 }))
    .filter(({ r }) => r.some((c) => c.trim()));
  if (!filled.length) throw new Error("A planilha está vazia.");
  const headerAt = filled.findIndex(({ r }) => detectColumns(r));
  if (headerAt > 0 && filled.slice(0, headerAt).some(({ r }) => /\d{11,}/.test(r.join(""))))
    throw new Error("O cabeçalho deve ficar na primeira linha da planilha.");
  const columns =
    headerAt >= 0 ? detectColumns(filled[headerAt]!.r)! : { cnpj: 0, number: 1, cte: 2 };
  const data = headerAt >= 0 ? filled.slice(headerAt + 1) : filled;
  if (headerAt < 0 && !/^\d[\d./-]{10,}$/.test(filled[0]?.r[0]?.trim() ?? ""))
    throw new Error(
      "Não encontrei as colunas. Use o modelo: CNPJ da transportadora, Número da fatura e Número do CT-e.",
    );
  if (!data.length) throw new Error("A planilha só tem o cabeçalho.");

  const bills = new Map<string, SheetInvoice & { seen: Set<string> }>();
  for (const { r, line } of data) {
    const cell = (i: number | undefined) => (i === undefined ? "" : (r[i] ?? "").trim());
    try {
      const number = cell(columns.number).replace(/\.0+$/, "");
      if (!number) throw new Error("número da fatura vazio");
      const cnpj = parseCnpj(cell(columns.cnpj));
      const ctes = splitCteNumbers(cell(columns.cte));
      if (!ctes.length) throw new Error("número do CT-e vazio");
      const issued_on = parseSheetDate(cell(columns.issued));
      const due_on = parseSheetDate(cell(columns.due));
      const declared_total = parseMoney(cell(columns.total));
      const key = `${cnpj}|${number}`;
      let bill = bills.get(key);
      if (!bill) {
        bill = { cnpj, number, issued_on, due_on, declared_total, ctes: [], seen: new Set() };
        bills.set(key, bill);
      }
      const conflict = (a: unknown, b: unknown) => a !== null && b !== null && a !== b;
      if (
        conflict(bill.issued_on, issued_on) ||
        conflict(bill.due_on, due_on) ||
        conflict(bill.declared_total, declared_total)
      )
        throw new Error(`datas ou valor total diferentes para a mesma fatura ${number}`);
      bill.issued_on ??= issued_on;
      bill.due_on ??= due_on;
      bill.declared_total ??= declared_total;
      for (const cte of ctes)
        if (!bill.seen.has(cte)) {
          bill.seen.add(cte);
          bill.ctes.push(cte);
        }
    } catch (error) {
      throw new Error(
        `Linha ${line}: ${error instanceof Error ? error.message : "dados inválidos"}.`,
      );
    }
  }
  return [...bills.values()].map(({ seen: _seen, ...bill }) => bill);
}

export type CteLookup = {
  access_key: string;
  number: string;
  carrier_cnpj: string | null;
  payer_cnpj: string | null;
  sender_cnpj: string | null;
  recipient_cnpj: string | null;
  receivable: number | null;
};
type Catalog = {
  carriers: { id: string; cnpj: string }[];
  branches: { id: string; cnpj: string }[];
};
export type BuiltInvoice = {
  carrier_id: string;
  number: string;
  issued_on: string;
  due_on: string | null;
  declared_total: number | null;
  items: {
    /** null enquanto o CT-e não foi importado (filial e chave vêm do XML). */
    branch_id: string | null;
    cte_key: string | null;
    cte_number: string;
    charged_total: number | null;
    weight_kg: null;
    charged_components: Record<string, never>;
    source_row: Record<string, string>;
  }[];
};

const root = (cnpj: string | null) => (cnpj ?? "").slice(0, 8);

/** Texto mostrado no CT-e da fatura cujo XML ainda não foi importado. */
export const CTE_NOT_IMPORTED = "CT-e não importado";
/** Situação da fatura sem nenhum CT-e importado. */
export const INVOICE_WAITING_CTES = "Aguardando importação de CT-es";

/** Número do CT-e (sem zeros à esquerda) a partir da referência da planilha (número ou chave). */
export function cteNumberFromRef(ref: string): string {
  const digits = ref.length === 44 ? ref.slice(25, 34) : ref;
  return digits.replace(/^0+(?=\d)/, "");
}

/** Identificação de um CT-e pendente: chave de 44 dígitos ou raiz do CNPJ + número. */
export const pendingRefKey = (cnpj: string, ref: string) =>
  ref.length === 44 ? ref : `${root(cnpj)}|${cteNumberFromRef(ref)}`;

export type MissingCtes = { invoice: string; numbers: string[]; all: boolean };

/** Transportadora cadastrada pelo CNPJ exato ou, se for outra filial, pela raiz (8 dígitos). */
export function findCarrier(cnpj: string, carriers: Catalog["carriers"]) {
  const exact = carriers.find((c) => c.cnpj === cnpj);
  if (exact) return exact;
  const sameRoot = carriers.filter((c) => root(c.cnpj) === root(cnpj));
  return sameRoot.length === 1 ? sameRoot[0] : undefined;
}

/**
 * Monta as faturas a partir dos CT-es encontrados. CT-e ainda não importado não impede a
 * fatura: entra como pendente ("CT-e não importado") e é ligado quando o XML chegar; fatura
 * sem nenhum CT-e importado fica aguardando a importação. Transportadora não cadastrada,
 * fatura repetida, CT-e em outra fatura ou sem filial cadastrada bloqueiam a planilha.
 */
export function buildInvoices(
  sheet: SheetInvoice[],
  catalog: Catalog,
  ctes: CteLookup[],
  options: {
    today: string;
    existingInvoices?: { carrier_id: string; number: string }[];
    /** Chave do CT-e -> número da fatura em que ele já está. */
    invoicedKeys?: Map<string, string>;
    /** CT-e pendente (pendingRefKey) -> número da fatura que já o aguarda. */
    pendingRefs?: Map<string, string>;
  },
): { invoices: BuiltInvoice[]; problems: string[]; missing: MissingCtes[] } {
  const problems: string[] = [];
  const usedKeys = new Map<string, string>();
  const usedPending = new Map<string, string>();
  const invoices: BuiltInvoice[] = [];
  const missingList: MissingCtes[] = [];
  for (const bill of sheet) {
    const carrier = findCarrier(bill.cnpj, catalog.carriers);
    if (!carrier) {
      problems.push(
        `Fatura ${bill.number}: transportadora ${bill.cnpj} não cadastrada (cadastre na aba Transportadoras).`,
      );
      continue;
    }
    if (
      options.existingInvoices?.some((i) => i.carrier_id === carrier.id && i.number === bill.number)
    ) {
      problems.push(`Fatura ${bill.number}: já foi importada para esta transportadora.`);
      continue;
    }
    const missing: string[] = [];
    const items: BuiltInvoice["items"] = [];
    for (const ref of bill.ctes) {
      const matches = ctes.filter((c) =>
        ref.length === 44
          ? c.access_key === ref
          : c.number.replace(/^0+(?=\d)/, "") === ref && root(c.carrier_cnpj) === root(bill.cnpj),
      );
      if (!matches.length) {
        const refKey = pendingRefKey(bill.cnpj, ref);
        const elsewhere = usedPending.get(refKey) ?? options.pendingRefs?.get(refKey);
        if (elsewhere) {
          problems.push(
            `Fatura ${bill.number}: o CT-e ${cteNumberFromRef(ref)} já está na fatura ${elsewhere} (aguardando importação).`,
          );
          continue;
        }
        usedPending.set(refKey, bill.number);
        missing.push(ref);
        items.push({
          branch_id: null,
          cte_key: null,
          cte_number: cteNumberFromRef(ref),
          charged_total: null,
          weight_kg: null,
          charged_components: {},
          source_row: {
            cnpj_transportadora: bill.cnpj,
            numero_fatura: bill.number,
            numero_cte: ref,
          },
        });
        continue;
      }
      if (matches.length > 1) {
        problems.push(
          `Fatura ${bill.number}: há mais de um CT-e ${ref} desta transportadora; informe a chave de 44 dígitos.`,
        );
        continue;
      }
      const cte = matches[0]!;
      const elsewhere =
        usedKeys.get(cte.access_key) ??
        options.invoicedKeys?.get(cte.access_key) ??
        options.pendingRefs?.get(cte.access_key) ??
        options.pendingRefs?.get(pendingRefKey(cte.carrier_cnpj ?? bill.cnpj, cte.number));
      if (elsewhere) {
        problems.push(
          `Fatura ${bill.number}: o CT-e ${cte.number} já está na fatura ${elsewhere}.`,
        );
        continue;
      }
      const branch = [cte.payer_cnpj, cte.sender_cnpj, cte.recipient_cnpj]
        .map((cnpj) => catalog.branches.find((b) => cnpj && b.cnpj === cnpj))
        .find(Boolean);
      if (!branch) {
        problems.push(
          `Fatura ${bill.number}: o CT-e ${cte.number} não tem filial Rede ANCORA cadastrada como tomadora, remetente ou destinatária.`,
        );
        continue;
      }
      usedKeys.set(cte.access_key, bill.number);
      items.push({
        branch_id: branch.id,
        cte_key: cte.access_key,
        cte_number: cte.number,
        charged_total: cte.receivable,
        weight_kg: null,
        charged_components: {},
        source_row: { cnpj_transportadora: bill.cnpj, numero_fatura: bill.number, numero_cte: ref },
      });
    }
    if (missing.length)
      missingList.push({
        invoice: bill.number,
        numbers: missing.map(cteNumberFromRef),
        all: missing.length === items.length,
      });
    invoices.push({
      carrier_id: carrier.id,
      number: bill.number,
      issued_on: bill.issued_on ?? options.today,
      due_on: bill.due_on,
      declared_total: bill.declared_total,
      items,
    });
  }
  return { invoices, problems, missing: missingList };
}

/**
 * Números de CT-e de uma lista colada ou de um arquivo (planilha/CSV/texto) para a importação
 * por transportadora + número da fatura. Usa a coluna de CT-e do cabeçalho quando houver;
 * sem cabeçalho, lê todas as células. Ignora textos, repetições e zeros à esquerda.
 */
export function cteNumbersFromRows(rows: string[][]): string[] {
  const header = rows.findIndex((r) => r.some((c) => /[a-z]/i.test(c)));
  const names = header >= 0 ? rows[header]!.map(norm) : [];
  const notOther = (n: string) => !/data|emissao|vencimento|valor|total|vlr|fatura|nf/.test(n);
  let col = names.findIndex(
    (n) => (n.includes("cte") || n.includes("conhecimento") || n.includes("chave")) && notOther(n),
  );
  if (col < 0) col = names.findIndex((n) => /^(n|no|nro|num|numero)$/.test(n));
  // Sem coluna identificada: só células numéricas (nunca datas ou valores em R$).
  const cells =
    col >= 0
      ? rows.slice(header + 1).map((r) => r[col] ?? "")
      : rows
          .flat()
          .filter((c) => /^[\d\s,;|.]+$/.test(c.trim()) && !(c.includes(".") && c.includes(",")));
  const seen = new Set<string>();
  for (const c of cells) for (const n of splitCteNumbers(c)) if (!/^0+$/.test(n)) seen.add(n);
  return [...seen];
}

/** Números de CT-e de um texto colado (uma coluna do Excel, linhas, vírgulas ou espaços). */
export function cteNumbersFromText(text: string): string[] {
  return cteNumbersFromRows(text.split(/\r?\n/).map((line) => line.split("\t")));
}
