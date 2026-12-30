import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Database, Json } from "@/integrations/supabase/types";
import type { CteRecord } from "@/components/audit/cte-detail-data";
import {
  mapImportedCte,
  storedPickups,
  withCepInIcms,
  withPickups,
  type ImportedCteRow,
} from "./cte-imported";
import { cteListSchema, parseCteSearch } from "./cte-list-schema";
import { importedCteSchema } from "./cte-xml";

/** Maior lote enviado de uma vez para gravação (a função do banco aceita até 500). */
export const CTE_IMPORT_BATCH = 500;
/** Por quanto tempo o portal guarda os CT-es importados (a limpeza é feita no banco). */
export const CTE_RETENTION_MONTHS = 6;

export type CteListResult = {
  records: CteRecord[];
  truncated: boolean;
  /** Quantos CT-es do banco atendem aos filtros (null quando não dá para contar exato). */
  total: number | null;
  checkedAt: string;
};

/** Início e fim do dia no horário de Brasília (UTC-3, sem horário de verão). */
const dayStart = (d: string) => `${d}T00:00:00-03:00`;
const dayEnd = (d: string) => `${d}T23:59:59.999-03:00`;

/** Lote de chaves por consulta (o filtro `in` vai na URL do PostgREST). */
const KEY_BATCH = 200;
/** Linhas por página ao percorrer o período (limite padrão do PostgREST). */
const PAGE = 1000;
/** Consultas simultâneas ao banco numa mesma busca. */
const PARALLEL = 8;

const chunk = <T>(list: T[], size: number) =>
  Array.from({ length: Math.ceil(list.length / size) }, (_, i) =>
    list.slice(i * size, (i + 1) * size),
  );

async function inBatches<T, R>(items: T[], run: (item: T) => PromiseLike<R>): Promise<R[]> {
  const out: R[] = [];
  for (const group of chunk(items, PARALLEL)) out.push(...(await Promise.all(group.map(run))));
  return out;
}

/** Condições `or` da busca (sintaxe do PostgREST); null quando não há busca. */
export function searchConditions(search: string | undefined): string | null {
  const term = parseCteSearch(search);
  if (term.kind === "none") return null;
  if (term.kind === "key") return `access_key.eq.${term.key},invoice_keys.cs.{${term.key}}`;
  if (term.kind === "document")
    return ["carrier_cnpj", "sender_cnpj", "recipient_cnpj", "payer_cnpj"]
      .map((column) => `${column}.eq.${term.digits}`)
      .join(",");
  if (term.kind === "numbers") return `number.in.(${term.numbers.join(",")})`;
  const like = `"%${term.text}%"`;
  return ["recipient_name", "carrier_name", "sender_name", "payer_name", "end_city"]
    .map((column) => `${column}.ilike.${like}`)
    .join(",");
}

/** Condições da filial (tomadora, destinatária ou remetente). */
const branchConditions = (cnpj: string) =>
  `payer_cnpj.eq.${cnpj},recipient_cnpj.eq.${cnpj},sender_cnpj.eq.${cnpj}`;

type ListInput = z.output<typeof cteListSchema>;
type Client = SupabaseClient<Database>;

/**
 * Consulta base de CT-es com os filtros que o banco resolve: período de emissão, busca,
 * transportadora e filial. Busca e filial são dois grupos `or` juntados por `and`.
 */
function filtered(supabase: Client, data: ListInput, columns: string, count = false) {
  let query = supabase
    .from("imported_ctes")
    .select(columns, count ? { count: "exact" } : undefined)
    .gte("issued_at", dayStart(data.from))
    .lte("issued_at", dayEnd(data.to));
  if (data.carrierCnpj) query = query.eq("carrier_cnpj", data.carrierCnpj);
  const groups = [
    searchConditions(data.search),
    data.branchCnpj && branchConditions(data.branchCnpj),
  ].filter((g): g is string => Boolean(g));
  if (groups.length === 1) query = query.or(groups[0]!);
  else if (groups.length === 2) query = query.or(`and(${groups.map((g) => `or(${g})`).join(",")})`);
  return query;
}

const byIssuedDesc = (a: { issued_at: string }, b: { issued_at: string }) =>
  b.issued_at.localeCompare(a.issued_at) || 0;

function failure(error: { code?: string } | null): never {
  if (error?.code === "42501") throw new Error("Acesso pendente de autorização do administrador.");
  throw new Error("Não foi possível consultar os CT-es importados.");
}

/**
 * Busca os CT-es no banco inteiro (dentro do período), não só nos que estão na tela:
 * todos os filtros vão para a consulta; a tela mostra até `limit` (os mais recentes) e o
 * total encontrado.
 */
export async function queryCtes(supabase: Client, data: ListInput): Promise<CteListResult> {
  const limit = data.limit ?? 500;
  const checkedAt = new Date().toISOString();
  let rows: ImportedCteRow[];
  let total: number | null;

  if (data.onlyKeys) {
    // Com fatura ou fatura específica: só as chaves pedidas, em lotes.
    const keys = [...new Set(data.onlyKeys)];
    const parts = await inBatches(chunk(keys, KEY_BATCH), (part) =>
      filtered(supabase, data, "*").in("access_key", part),
    );
    const error = parts.find((r) => r.error)?.error;
    if (error) failure(error);
    rows = parts.flatMap((r) => (r.data ?? []) as unknown as ImportedCteRow[]);
    total = rows.length;
  } else if (data.excludeKeys?.length) {
    // Sem fatura: percorre o período (só a chave) até juntar o bastante fora das faturas.
    const excluded = new Set(data.excludeKeys);
    const wanted: string[] = [];
    let seen = 0;
    let all: number | null = null;
    for (let from = 0; wanted.length <= limit; from += PAGE) {
      const page = await filtered(supabase, data, "access_key", from === 0)
        .order("issued_at", { ascending: false })
        .order("access_key")
        .range(from, from + PAGE - 1);
      if (page.error) failure(page.error);
      if (from === 0) all = page.count ?? null;
      const list = (page.data ?? []) as unknown as { access_key: string }[];
      seen += list.length;
      for (const row of list) if (!excluded.has(row.access_key)) wanted.push(row.access_key);
      if (list.length < PAGE) break;
    }
    const complete = all !== null && seen >= all;
    const parts = await inBatches(chunk(wanted.slice(0, limit + 1), KEY_BATCH), (part) =>
      supabase.from("imported_ctes").select("*").in("access_key", part),
    );
    const error = parts.find((r) => r.error)?.error;
    if (error) failure(error);
    rows = parts.flatMap((r) => (r.data ?? []) as unknown as ImportedCteRow[]);
    total = complete ? wanted.length : null;
  } else {
    const result = await filtered(supabase, data, "*", true)
      .order("issued_at", { ascending: false })
      .limit(limit + 1);
    if (result.error) failure(result.error);
    rows = (result.data ?? []) as unknown as ImportedCteRow[];
    total = result.count ?? null;
  }

  rows.sort(byIssuedDesc);
  return {
    records: rows.slice(0, limit).map(mapImportedCte),
    truncated: rows.length > limit,
    total,
    checkedAt,
  };
}

/**
 * Lista os CT-es importados por XML (guardados por 6 meses) para a Auditoria de CT-es.
 * Exige usuário com perfil ativo; a leitura é liberada pela política do banco.
 */
export const listCtes = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((value: unknown) => cteListSchema.parse(value))
  .handler(({ context, data }) => queryCtes(context.supabase, data));

const importSchema = z.object({
  ctes: z.array(importedCteSchema).min(1).max(CTE_IMPORT_BATCH),
});

export type CteImportBatchResult = {
  inserted: number;
  updated: number;
  skippedOld: number;
  purged: number;
};

/**
 * Grava um lote de CT-es lidos dos XMLs (até 500). CT-e já importado é atualizado pela
 * chave de acesso; CT-es emitidos há mais de 6 meses são ignorados e apagados.
 */
export const importCtes = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((value: unknown) => importSchema.parse(value))
  .handler(async ({ context, data }): Promise<CteImportBatchResult> => {
    // Reimportar o XML não pode apagar as datas de embarque que a rotina diária já gravou.
    const saved = await inBatches(chunk(data.ctes, KEY_BATCH), (part) =>
      context.supabase
        .from("imported_ctes")
        .select("access_key,icms")
        .in(
          "access_key",
          part.map((c) => c.access_key),
        ),
    );
    const readError = saved.find((r) => r.error)?.error;
    if (readError) failure(readError);
    const pickups = new Map(
      saved.flatMap((r) => r.data ?? []).map((r) => [r.access_key, storedPickups(r.icms)]),
    );
    const ctes = data.ctes.map(withCepInIcms).map((cte) => ({
      ...cte,
      icms: withPickups(cte.icms, pickups.get(cte.access_key) ?? {}) as Json,
    }));
    const result = await context.supabase.rpc("audit_import_ctes", { payload: { ctes } });
    if (result.error)
      throw new Error(
        result.error.code === "42501"
          ? "Seu perfil não possui permissão para importar CT-es."
          : "Não foi possível gravar os CT-es. Nenhum CT-e deste lote foi salvo.",
      );
    const r = (result.data ?? {}) as Record<string, unknown>;
    const n = (k: string) => (typeof r[k] === "number" ? (r[k] as number) : 0);
    return {
      inserted: n("inserted"),
      updated: n("updated"),
      skippedOld: n("skipped_old"),
      purged: n("purged"),
    };
  });

export type CteImportStatus = { total: number; lastImportedAt: string | null };

/** Quantos CT-es estão guardados e quando foi a última importação. */
export const cteImportStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<CteImportStatus> => {
    const [count, last] = await Promise.all([
      context.supabase.from("imported_ctes").select("id", { count: "exact", head: true }),
      context.supabase
        .from("imported_ctes")
        .select("updated_at")
        .order("updated_at", { ascending: false })
        .limit(1),
    ]);
    if (count.error || last.error) throw new Error("Não foi possível consultar as importações.");
    return { total: count.count ?? 0, lastImportedAt: last.data?.[0]?.updated_at ?? null };
  });

const keysSchema = z.object({
  keys: z
    .array(z.string().regex(/^\d{44}$/))
    .max(20_000)
    .transform((keys) => [...new Set(keys)]),
});

/**
 * CT-es importados pelas chaves de acesso, sem limite de período: usados para auditar os
 * CT-es das faturas (a fatura pode reunir CT-es de meses diferentes).
 */
export const listCtesByKeys = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((value: unknown) => keysSchema.parse(value))
  .handler(async ({ context, data }): Promise<CteRecord[]> => {
    const parts = await inBatches(chunk(data.keys, KEY_BATCH), (part) =>
      context.supabase.from("imported_ctes").select("*").in("access_key", part),
    );
    const error = parts.find((r) => r.error)?.error;
    if (error) failure(error);
    return parts.flatMap((r) => (r.data ?? []) as unknown as ImportedCteRow[]).map(mapImportedCte);
  });

/** Teto de CT-es lidos para a Visão Geral (o portal guarda 6 meses). */
export const OVERVIEW_CTE_LIMIT = 20_000;

const overviewSchema = cteListSchema.innerType().innerType().pick({
  from: true,
  to: true,
  carrierCnpj: true,
  branchCnpj: true,
});

/**
 * CT-es do período (com transportadora e filial) para os indicadores da Visão Geral: lê todos,
 * em páginas, até o teto. A auditoria de cada CT-e é feita na tela, com as tabelas vigentes.
 */
export const listOverviewCtes = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((value: unknown) => cteListSchema.parse(overviewSchema.parse(value)))
  .handler(async ({ context, data }): Promise<{ records: CteRecord[]; truncated: boolean }> => {
    const rows: ImportedCteRow[] = [];
    for (let from = 0; from < OVERVIEW_CTE_LIMIT; from += PAGE) {
      const page = await filtered(context.supabase, data, "*")
        .order("issued_at", { ascending: false })
        .order("access_key")
        .range(from, from + PAGE - 1);
      if (page.error) failure(page.error);
      const list = (page.data ?? []) as unknown as ImportedCteRow[];
      rows.push(...list);
      if (list.length < PAGE) return { records: rows.map(mapImportedCte), truncated: false };
    }
    return { records: rows.map(mapImportedCte), truncated: true };
  });
