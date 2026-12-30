import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

/**
 * Consulta de leitura ao Databricks pela CLI `databricks` já conectada no computador. Nenhuma
 * credencial passa por aqui nem vai para o portal.
 */

export type StatementBody = {
  statement_id?: string;
  status?: { state?: string; error?: { message?: string } };
  manifest?: { schema?: { columns?: { name: string }[] }; total_row_count?: number };
  result?: { data_array?: (string | null)[][] };
};
export type CallApi = (method: "get" | "post", path: string, body?: unknown) => Promise<unknown>;
export type Row = Record<string, string | null>;
export type RunQuery = (sql: string, params: Record<string, string>) => Promise<Row[]>;

const WRITE =
  /\b(insert|update|delete|merge|drop|alter|create|replace\s+table|truncate|copy|grant|revoke|call|execute|optimize|vacuum|refresh|msck|set|use)\b/i;

/** Só deixa passar uma única consulta SELECT (ou WITH … SELECT). Devolve o SQL sem comentários. */
export function assertReadOnly(sql: string): string {
  const text = sql
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/--[^\n]*/g, " ")
    .trim()
    .replace(/;\s*$/, "");
  // Texto entre aspas não é comando.
  const code = text.replace(/'(?:[^'\\]|\\.)*'|`[^`]*`|"(?:[^"\\]|\\.)*"/g, "''");
  if (!/^(select|with)\b/i.test(code)) throw new Error("A consulta precisa começar com SELECT.");
  if (code.includes(";")) throw new Error("A consulta precisa ter um comando só.");
  const write = WRITE.exec(code);
  if (write) throw new Error(`A rotina é só leitura: a consulta não pode ter "${write[0]}".`);
  return text;
}

export function cliApi(profile?: string | null): CallApi {
  const run = promisify(execFile);
  return async (method, path, body) => {
    const dir = await mkdtemp(join(tmpdir(), "rotina-"));
    try {
      const args = ["api", method, path];
      if (body !== undefined) {
        // Por arquivo: a lista de chaves não cabe na linha de comando do Windows.
        const file = join(dir, "corpo.json");
        await writeFile(file, JSON.stringify(body), "utf8");
        args.push("--json", `@${file}`);
      }
      if (profile) args.push("--profile", profile);
      const { stdout } = await run("databricks", args, {
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024,
        timeout: 120_000,
        windowsHide: true,
      });
      return JSON.parse(stdout) as unknown;
    } catch (error) {
      const e = error as { code?: unknown; stderr?: string; message?: string };
      if (e.code === "ENOENT")
        throw new Error("A CLI `databricks` não foi encontrada neste computador.");
      throw new Error(`Databricks: ${(e.stderr || e.message || "falha").trim().slice(0, 400)}`);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };
}

/** Executa consultas e só aceita a resposta completa (linhas recebidas = total informado). */
export function databricksQuery(
  api: CallApi,
  warehouse: string,
  { pollMs = 3000, timeoutMs = 300_000 } = {},
): RunQuery {
  const once = async (statement: string, params: Record<string, string>): Promise<Row[] | null> => {
    let body = (await api("post", "/api/2.0/sql/statements", {
      warehouse_id: warehouse,
      statement,
      parameters: Object.entries(params).map(([name, value]) => ({ name, value, type: "STRING" })),
      wait_timeout: "30s",
      on_wait_timeout: "CONTINUE",
      disposition: "INLINE",
      format: "JSON_ARRAY",
    })) as StatementBody;
    const deadline = Date.now() + timeoutMs;
    while (["PENDING", "RUNNING"].includes(body.status?.state ?? "") && body.statement_id) {
      if (Date.now() > deadline) throw new Error("Databricks: a consulta não terminou a tempo.");
      await new Promise((r) => setTimeout(r, pollMs));
      body = (await api("get", `/api/2.0/sql/statements/${body.statement_id}`)) as StatementBody;
    }
    if (body.status?.state !== "SUCCEEDED")
      throw new Error(
        `Databricks: ${body.status?.error?.message ?? body.status?.state ?? "resposta inválida"}`,
      );
    const names = (body.manifest?.schema?.columns ?? []).map((c) => c.name);
    const data = body.result?.data_array ?? [];
    if (body.manifest?.total_row_count !== data.length) return null;
    return data.map((values) => Object.fromEntries(names.map((n, i) => [n, values[i] ?? null])));
  };
  return async (sql, params) => {
    const statement = assertReadOnly(sql);
    const rows = (await once(statement, params)) ?? (await once(statement, params));
    if (!rows) throw new Error("Databricks: a resposta veio incompleta duas vezes.");
    return rows;
  };
}
