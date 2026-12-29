import { z } from "zod";
import { collectCtes, readXmlFiles } from "./cte-import";
import type { ImportedCte } from "./cte-xml";
import { cteNumberFromRef, findCarrier } from "./invoice-sheet";

/**
 * Importação das faturas guardadas numa pasta do computador pela rotina diária de e-mails.
 * Cada fatura fica numa subpasta, com os XMLs dos CT-es e um `fatura.json` (número, CNPJ da
 * transportadora, vencimento, valor e chaves dos CT-es). A conferência é feita antes de gravar:
 * só entra fatura de transportadora cadastrada e com todos os CT-es disponíveis.
 */

/** Arquivo com os dados da fatura, gravado pela rotina em cada subpasta. */
export const FOLDER_INFO_FILE = "fatura.json";

const infoSchema = z.object({
  numero: z.string().max(100),
  cnpj: z.string().regex(/^(\d{14})?$/),
  vencimento: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable(),
  valor: z.number().finite().nonnegative().nullable(),
  ctes: z.array(z.string().regex(/^\d{44}$/)).max(5000),
  assunto: z.string().optional(),
  remetente: z.string().optional(),
});
type FolderInfo = z.infer<typeof infoSchema>;

export type FolderFile = { folder: string; file: File };

type Party = { cnpj: string };
type Catalog = {
  carriers: (Party & { id: string; legal_name: string; display_name: string; active: boolean })[];
  branches: (Party & { active: boolean })[];
  invoices: { id: string; carrier_id: string; number: string }[];
  /** CT-es que já estão em alguma fatura. */
  items: { invoice_id: string; cte_key: string | null }[];
};

/** O que a conferência precisa saber de um CT-e que já está no portal. */
export type KnownCte = { key: string; amount: number | null; parties: string[] };

export type FolderInvoice = {
  folder: string;
  number: string;
  carrierName: string;
  /** Assunto e remetente do e-mail, para localizar a fatura que ficou com problema. */
  origin: string;
  status: "ready" | "waiting" | "problem";
  reasons: string[];
  /** Aviso que não impede a importação. */
  warning: string;
  carrierCnpj: string;
  dueOn: string | null;
  total: number | null;
  /** Soma dos CT-es; null quando algum CT-e não tem valor. */
  sum: number | null;
  keys: string[];
  /** CT-es que ainda não estão no portal e serão importados dos XMLs da fatura. */
  newCtes: ImportedCte[];
};

export type FolderPlan = {
  invoices: FolderInvoice[];
  /** Faturas da pasta que já estão no portal (ou repetidas na própria pasta). */
  skipped: number;
};

const root = (cnpj: string) => cnpj.slice(0, 8);
const keyCnpj = (key: string) => key.slice(6, 20);
const plainNumber = (n: string) => n.trim().replace(/^0+(?=\d)/, "");
/** Para comparar: o portal pode ter o número com o dígito impresso no boleto ("325127-6"). */
const sameNumber = (n: string) => plainNumber(n).replace(/-\d$/, "");
const cents = (n: number) => Math.round(n * 100);
const listCtes = (keys: string[]) =>
  `${keys.slice(0, 5).map(cteNumberFromRef).join(", ")}${keys.length > 5 ? ` e mais ${keys.length - 5}` : ""}`;

/** Data (aaaa-mm-dd) de `months` meses antes de hoje. */
function monthsAgo(today: string, months: number) {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - months);
  return d.toISOString().slice(0, 10);
}

const nameOf = (c: { legal_name: string; display_name: string }) => c.display_name || c.legal_name;

/**
 * Transportadora da fatura: CNPJ exato do e-mail ou a única com a mesma raiz. Com mais de um
 * cadastro na mesma raiz (filiais), vale a filial que emitiu os CT-es.
 */
function pickCarrier<T extends Party & { id: string }>(
  cnpj: string,
  emitters: string[],
  carriers: T[],
): T | undefined {
  const match = findCarrier(cnpj, carriers);
  if (match) return carriers.find((c) => c.id === match.id);
  const issued = carriers.filter((c) => root(c.cnpj) === root(cnpj) && emitters.includes(c.cnpj));
  return issued.length === 1 ? issued[0] : undefined;
}

async function readInfo(file: File | undefined): Promise<FolderInfo | null> {
  if (!file) return null;
  try {
    const checked = infoSchema.safeParse(JSON.parse(await file.text()));
    return checked.success ? checked.data : null;
  } catch {
    return null;
  }
}

/** Confere as faturas da pasta com os cadastros e os CT-es do portal, sem gravar nada. */
export async function planFolder(
  files: FolderFile[],
  catalog: Catalog,
  options: {
    today: string;
    retentionMonths: number;
    /** Busca no portal os CT-es pelas chaves. */
    findCtes: (keys: string[]) => Promise<KnownCte[]>;
  },
): Promise<FolderPlan> {
  const folders = new Map<string, File[]>();
  for (const { folder, file } of files) {
    // Subpastas iniciadas por "_" são da própria rotina.
    if (!folder || folder.startsWith("_")) continue;
    folders.set(folder, [...(folders.get(folder) ?? []), file]);
  }
  const activeCarriers = catalog.carriers.filter((c) => c.active);
  const branchCnpjs = new Set(catalog.branches.filter((b) => b.active).map((b) => b.cnpj));
  const existing = new Set(catalog.invoices.map((i) => `${i.carrier_id}|${sameNumber(i.number)}`));
  const seen = new Set<string>();
  let skipped = 0;

  type Draft = FolderInvoice & { xml: Map<string, ImportedCte>; refused: string[] };
  const drafts: Draft[] = [];
  for (const [folder, list] of folders) {
    const infoFile = list.find((f) => f.name === FOLDER_INFO_FILE);
    const info = await readInfo(infoFile);
    const number = plainNumber(info?.numero || (/^\d+/.exec(folder)?.[0] ?? ""));
    // Já importada: nem abre os XMLs.
    const early = info?.cnpj ? findCarrier(info.cnpj, activeCarriers) : undefined;
    if (early && existing.has(`${early.id}|${sameNumber(number)}`)) {
      skipped++;
      continue;
    }
    const reasons: string[] = [];
    if (infoFile && !info) reasons.push(`O arquivo ${FOLDER_INFO_FILE} não pôde ser lido.`);
    const opened = await readXmlFiles(list.filter((f) => /\.(xml|zip)$/i.test(f.name)));
    const read = collectCtes(opened.xmls);
    const xml = new Map(read.ctes.map((c) => [c.access_key, c]));
    const keys = [...new Set([...(info?.ctes ?? []), ...xml.keys()])];

    // Sem CNPJ no e-mail, a transportadora é a que emitiu os CT-es.
    const roots = [...new Set(keys.map((k) => root(keyCnpj(k))))];
    const cnpj = info?.cnpj || (roots.length === 1 && keys[0] ? keyCnpj(keys[0]) : "");
    const emitters = [...new Set(keys.map(keyCnpj))];
    const carrier = cnpj ? pickCarrier(cnpj, emitters, activeCarriers) : undefined;
    const sameRoot = cnpj ? activeCarriers.filter((c) => root(c.cnpj) === root(cnpj)) : [];
    if (carrier && number) {
      const id = `${carrier.id}|${sameNumber(number)}`;
      if (existing.has(id) || seen.has(id)) {
        skipped++;
        continue;
      }
      seen.add(id);
    }

    if (!number) reasons.push("O número da fatura não foi identificado.");
    if (!keys.length)
      reasons.push("Não há XML de CT-e nesta fatura. Importe pela tela, informando os CT-es.");
    else if (roots.length > 1) reasons.push("Há CT-es de transportadoras diferentes nesta fatura.");
    else if (cnpj && roots[0] !== root(cnpj))
      reasons.push(`Os CT-es não são da transportadora da fatura (CNPJ ${cnpj}).`);
    if (cnpj && !carrier)
      reasons.push(
        sameRoot.length > 1
          ? `Há mais de um cadastro desta transportadora (${sameRoot.map(nameOf).join(", ")}) e não foi possível saber qual é o da fatura.`
          : `Transportadora com CNPJ ${cnpj} sem cadastro ativo no portal.`,
      );
    if (!carrier && number && !cnpj) {
      const same = catalog.invoices.find((i) => sameNumber(i.number) === sameNumber(number));
      const owner = same && catalog.carriers.find((c) => c.id === same.carrier_id);
      if (owner) reasons.push(`Já existe a fatura ${number} de ${nameOf(owner)} no portal.`);
    }
    drafts.push({
      folder,
      number,
      carrierName: carrier ? nameOf(carrier) : "",
      origin: [info?.remetente, info?.assunto].filter(Boolean).join(" · "),
      status: "problem",
      reasons,
      warning: "",
      carrierCnpj: carrier?.cnpj ?? "",
      dueOn: info?.vencimento ?? null,
      total: info?.valor ?? null,
      sum: null,
      keys,
      newCtes: [],
      xml,
      refused: [...new Set([...opened.rejected, ...read.rejected].map((x) => x.error))],
    });
  }

  const wanted = [...new Set(drafts.filter((d) => !d.reasons.length).flatMap((d) => d.keys))];
  const known = new Map(
    (wanted.length ? await options.findCtes(wanted) : []).map((c) => [c.key, c]),
  );
  const numberById = new Map(catalog.invoices.map((i) => [i.id, i.number]));
  const usedIn = new Map<string, string>();
  for (const item of catalog.items)
    if (item.cte_key) usedIn.set(item.cte_key, numberById.get(item.invoice_id) ?? "já importada");
  const oldest = monthsAgo(options.today, options.retentionMonths);

  for (const d of drafts) {
    if (d.reasons.length) continue;
    const waiting: string[] = [];
    const old: string[] = [];
    const noBranch: string[] = [];
    let sum: number | null = 0;
    for (const key of d.keys) {
      const other = usedIn.get(key);
      if (other) {
        d.reasons.push(`O CT-e ${cteNumberFromRef(key)} já está na fatura ${other}.`);
        continue;
      }
      const saved = known.get(key);
      const fromXml = d.xml.get(key);
      if (!saved && !fromXml) {
        waiting.push(key);
        continue;
      }
      if (!saved && fromXml) {
        if (fromXml.issued_at.slice(0, 10) < oldest) old.push(key);
        d.newCtes.push(fromXml);
      }
      const parties =
        saved?.parties ??
        [fromXml?.payer_cnpj, fromXml?.sender_cnpj, fromXml?.recipient_cnpj].map((p) => p ?? "");
      if (!parties.some((p) => branchCnpjs.has(p))) noBranch.push(key);
      const amount = fromXml ? fromXml.receivable : (saved?.amount ?? null);
      sum = sum === null || amount === null ? null : sum + amount;
    }
    if (d.reasons.length > 5)
      d.reasons = [...d.reasons.slice(0, 5), `… e mais ${d.reasons.length - 5} CT-e(s).`];
    if (old.length)
      d.reasons.push(
        `CT-e(s) emitido(s) há mais de ${options.retentionMonths} meses: ${listCtes(old)}.`,
      );
    if (noBranch.length)
      d.reasons.push(`CT-e(s) sem filial Rede ANCORA cadastrada: ${listCtes(noBranch)}.`);
    if (d.reasons.length) continue;
    if (waiting.length) {
      d.status = "waiting";
      d.reasons.push(`Falta(m) no portal e nos XMLs da fatura: ${listCtes(waiting)}.`);
      if (d.refused.length) d.reasons.push(`XML recusado: ${d.refused.slice(0, 3).join("; ")}.`);
      continue;
    }
    d.status = "ready";
    d.sum = sum === null ? null : cents(sum) / 100;
    if (d.total !== null && d.sum !== null && cents(d.total) !== cents(d.sum))
      d.warning = "A soma dos CT-es é diferente do valor da fatura.";
    // O mesmo CT-e em outra fatura desta pasta é problema na segunda.
    for (const key of d.keys) usedIn.set(key, d.number);
  }
  const order = { ready: 0, waiting: 1, problem: 2 };
  return {
    invoices: drafts
      .map(({ xml: _xml, refused: _refused, ...invoice }) => invoice)
      .sort(
        (a, b) =>
          order[a.status] - order[b.status] ||
          a.carrierName.localeCompare(b.carrierName) ||
          a.number.localeCompare(b.number, "pt-BR", { numeric: true }),
      ),
    skipped,
  };
}
