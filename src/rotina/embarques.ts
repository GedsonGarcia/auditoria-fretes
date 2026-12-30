import { storedPickups, withPickups } from "@/lib/cte-imported";
import type { RunQuery } from "./databricks";

/** Datas de embarque das NF-es: busca no Databricks e comparação com o que o portal já tem. */

export const PICKUP_BATCH = 1000;

export type PortalCte = { access_key: string; invoice_keys: string[] | null; icms: unknown };

/**
 * Busca a data de embarque de cada NF-e. A consulta recebe as chaves em `:chaves` (separadas por
 * vírgula) e devolve `chave_nfe` e `data_embarque` (DATE). Nota com mais de uma data fica com a
 * primeira.
 */
export async function fetchPickups(
  run: RunQuery,
  sql: string,
  keys: string[],
): Promise<Map<string, string>> {
  if (!/:chaves\b/.test(sql))
    throw new Error("A consulta de embarques precisa filtrar pelas notas com o parâmetro :chaves.");
  const wanted = new Set(keys);
  const dates = new Map<string, string>();
  const list = [...wanted];
  for (let i = 0; i < list.length; i += PICKUP_BATCH) {
    const rows = await run(sql, { chaves: list.slice(i, i + PICKUP_BATCH).join(",") });
    for (const row of rows) {
      if (!("chave_nfe" in row) || !("data_embarque" in row))
        throw new Error("A consulta de embarques precisa devolver chave_nfe e data_embarque.");
      const key = (row["chave_nfe"] ?? "").replace(/\D/g, "");
      const day = row["data_embarque"];
      if (!day || !wanted.has(key)) continue;
      // Data com hora mudaria de dia conforme o fuso: a consulta é que decide o dia.
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day))
        throw new Error(
          `data_embarque precisa ser só a data (veio "${day}"): converta na consulta, já no horário de Brasília.`,
        );
      const old = dates.get(key);
      if (!old || day < old) dates.set(key, day);
    }
  }
  return dates;
}

/** CT-es com data nova ou alterada. Nota sem resposta mantém a data que o portal já tinha. */
export function changedPickups(
  ctes: PortalCte[],
  dates: Map<string, string>,
): Map<string, Record<string, string>> {
  const out = new Map<string, Record<string, string>>();
  for (const cte of ctes) {
    const saved = storedPickups(cte.icms);
    const changed = (cte.invoice_keys ?? []).flatMap((k): [string, string][] => {
      const day = dates.get(k);
      return day && saved[k] !== day ? [[k, day]] : [];
    });
    if (changed.length) out.set(cte.access_key, Object.fromEntries(changed));
  }
  return out;
}

/** Linha do portal pronta para regravar: igual à atual, com as datas de embarque novas. */
export const rowWithPickups = <T extends { icms: unknown }>(
  row: T,
  pickups: Record<string, string>,
) => ({
  ...row,
  icms: withPickups((row.icms ?? null) as Record<string, unknown> | null, pickups),
});

/** Tabelas com chave de nota e coluna que parece data de embarque, para montar a consulta. */
export const DISCOVER_SQL = `
SELECT c.table_schema, c.table_name, c.column_name, c.data_type,
       k.colunas_chave
FROM prd_ancora.information_schema.columns c
JOIN (
  SELECT table_schema, table_name, concat_ws(', ', collect_list(column_name)) AS colunas_chave
  FROM prd_ancora.information_schema.columns
  WHERE lower(column_name) RLIKE 'chave|nfe|nota'
  GROUP BY table_schema, table_name
) k ON k.table_schema = c.table_schema AND k.table_name = c.table_name
WHERE lower(c.column_name) RLIKE 'embarq|colet|carreg|expedi|despach|romaneio|saida'
ORDER BY CASE WHEN lower(c.column_name) RLIKE 'embarq|colet' THEN 0 ELSE 1 END,
         c.table_schema, c.table_name, c.column_name
`;
