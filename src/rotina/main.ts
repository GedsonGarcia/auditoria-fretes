import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Database } from "@/integrations/supabase/types";
import type { FolderFile } from "@/lib/invoice-folder";
import { cliApi, databricksQuery } from "./databricks";
import { DISCOVER_SQL } from "./embarques";
import { importInvoiceFolders, importXmls, updatePickups } from "./etapas";
import { installDomParser } from "./xml-parser";

/** Rotina única da Auditoria de Fretes. Uso e configuração: scripts/rotina-diaria/README.md. */

declare const PORTAL_URL: string;
declare const PORTAL_KEY: string;

const command = z.object({ comando: z.string().min(1), argumentos: z.array(z.string()) });
const configSchema = z
  .object({
    portal: z.object({ email: z.string().email() }).strict(),
    pastaXmls: z.string().min(1),
    pastaFaturas: z.string().min(1),
    /** Programas que baixam os arquivos antes da leitura (opcionais). */
    baixarXmls: command.nullable().default(null),
    baixarFaturas: command.nullable().default(null),
    databricks: z
      .object({
        warehouse: z.string().min(1),
        perfil: z.string().nullable().default(null),
        consultaEmbarques: z.string().default("embarques.sql"),
      })
      .strict(),
    diasEmbarque: z.number().int().min(1).max(184).default(45),
  })
  .strict();

const STEPS = ["xmls", "faturas", "embarques"] as const;
type Step = (typeof STEPS)[number];
const PASSWORD_VAR = "ROTINA_PORTAL_SENHA";
const here = dirname(fileURLToPath(import.meta.url));

const lines: string[] = [];
const say = (text: string) => {
  lines.push(text);
  console.log(text);
};
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

function runCommand({ comando, argumentos }: z.output<typeof command>) {
  const env = { ...process.env };
  delete env[PASSWORD_VAR];
  return new Promise<void>((ok, fail) => {
    const child = spawn(comando, argumentos, {
      stdio: ["ignore", "inherit", "inherit"],
      env,
      timeout: 30 * 60_000,
    });
    child.on("error", fail);
    child.on("exit", (code) =>
      code === 0 ? ok() : fail(new Error(`${basename(comando)} terminou com código ${code}`)),
    );
  });
}

/** XMLs e ZIPs da pasta e subpastas; ignora as iniciadas por "_". */
async function listXmls(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (e.name.startsWith("_")) continue;
    const path = join(dir, e.name);
    if (e.isDirectory()) out.push(...(await listXmls(path)));
    else if (/\.(xml|zip)$/i.test(e.name)) out.push(path);
  }
  return out;
}

const asFile = async (path: string) =>
  new File([new Uint8Array(await readFile(path))], basename(path));

/** Uma subpasta por fatura, como o botão "Importar faturas da pasta" do portal. */
async function listInvoiceFolders(dir: string): Promise<FolderFile[]> {
  const out: FolderFile[] = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (!e.isDirectory() || e.name.startsWith("_")) continue;
    for (const f of await readdir(join(dir, e.name), { withFileTypes: true }))
      if (f.isFile() && /\.(json|xml|zip)$/i.test(f.name))
        out.push({ folder: e.name, file: await asFile(join(dir, e.name, f.name)) });
  }
  return out;
}

async function saveJson(path: string, value: unknown) {
  await writeFile(`${path}.tmp`, JSON.stringify(value, null, 1), "utf8");
  await rename(`${path}.tmp`, path);
}

function parseArgs(argv: string[]) {
  const args = { config: join(here, "config.json"), simulate: false, discover: false, days: 0 };
  let steps: Step[] = [...STEPS];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--simular") args.simulate = true;
    else if (a === "descobrir-embarques") args.discover = true;
    else if (a === "--config") args.config = resolve(argv[++i] ?? "");
    else if (a === "--dias") {
      args.days = Number(argv[++i]);
      if (!Number.isInteger(args.days) || args.days < 1 || args.days > 184)
        throw new Error("--dias precisa ser um número de 1 a 184.");
    } else if (a === "--so") {
      const wanted = (argv[++i] ?? "").split(",");
      if (!wanted.every((w) => (STEPS as readonly string[]).includes(w)))
        throw new Error(`--so aceita: ${STEPS.join(", ")}.`);
      steps = STEPS.filter((s) => wanted.includes(s));
    } else throw new Error(`Opção desconhecida: ${a}`);
  }
  return { ...args, steps };
}

async function readConfig(path: string) {
  const text = await readFile(path, "utf8").catch(() => {
    throw new Error(`Configuração não encontrada: ${path}. Copie o config.exemplo.json.`);
  });
  const parsed = configSchema.safeParse(JSON.parse(text.replace(/^\uFEFF/, "")));
  if (!parsed.success)
    throw new Error(
      `config.json: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
    );
  return parsed.data;
}

async function login(email: string) {
  const password = process.env[PASSWORD_VAR];
  if (!password) throw new Error(`Falta a variável de ambiente ${PASSWORD_VAR}.`);
  const portal = createClient<Database>(PORTAL_URL, PORTAL_KEY, {
    auth: { persistSession: false },
  });
  const { error } = await portal.auth.signInWithPassword({ email, password });
  if (error) throw new Error(`O portal recusou o login de ${email}: ${error.message}`);
  const allowed = await portal.rpc("audit_can_write");
  if (allowed.error || !allowed.data)
    throw new Error(`A conta ${email} não tem o perfil Transportes no portal.`);
  return portal;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const config = await readConfig(args.config);
  const query = databricksQuery(cliApi(config.databricks.perfil), config.databricks.warehouse);
  if (args.discover) {
    console.table(await query(DISCOVER_SQL, {}));
    return;
  }
  installDomParser();
  const base = dirname(args.config);
  const dataDir = join(base, "dados");
  await mkdir(dataDir, { recursive: true });
  const simulate = args.simulate;
  say(`Rotina da Auditoria de Fretes: ${new Date().toLocaleString("pt-BR")}`);
  if (simulate) say("SIMULAÇÃO: nada é baixado nem gravado no portal.");

  const portal = await login(config.portal.email);
  const options = { simulate, log: (t: string) => say(`  ${t}`) };
  let failed = false;
  /** Cada parte é independente: a falha de uma aparece no relatório e as outras seguem. */
  const attempt = async (run: () => Promise<void>) => {
    try {
      await run();
    } catch (error) {
      failed = true;
      say(`  ERRO: ${message(error)}`);
    }
  };
  const download = async (cmd: z.output<typeof command> | null) => {
    if (cmd && !simulate) await attempt(() => runCommand(cmd));
  };

  if (args.steps.includes("xmls")) {
    say("1. XMLs de CT-e");
    await download(config.baixarXmls);
    await attempt(async () => {
      const statePath = join(dataDir, "xmls-lidos.json");
      const done: Record<string, string> = existsSync(statePath)
        ? (JSON.parse(await readFile(statePath, "utf8")) as Record<string, string>)
        : {};
      const fresh: [string, string][] = [];
      for (const path of await listXmls(config.pastaXmls)) {
        const s = await stat(path);
        const mark = `${s.size}-${s.mtimeMs}`;
        if (done[path] !== mark) fresh.push([path, mark]);
      }
      // Aos poucos, para uma pasta grande na primeira execução não ocupar toda a memória.
      for (let i = 0; i < Math.max(fresh.length, 1); i += 1000) {
        const part = fresh.slice(i, i + 1000);
        const files: File[] = [];
        for (const [path] of part) files.push(await asFile(path));
        await importXmls(portal, files, options);
        if (simulate || !part.length) continue;
        for (const [path, mark] of part) done[path] = mark;
        await saveJson(statePath, done);
      }
    });
  }
  if (args.steps.includes("faturas")) {
    say("2. Faturas");
    await download(config.baixarFaturas);
    await attempt(async () =>
      importInvoiceFolders(portal, await listInvoiceFolders(config.pastaFaturas), options),
    );
  }
  if (args.steps.includes("embarques")) {
    say("3. Datas de embarque das notas");
    await attempt(async () => {
      const sqlPath = resolve(base, config.databricks.consultaEmbarques);
      const sql = await readFile(sqlPath, "utf8").catch(() => {
        throw new Error(`Falta a consulta ${sqlPath}. Veja "Consulta de embarques" no README.`);
      });
      const since = new Date(Date.now() - (args.days || config.diasEmbarque) * 86_400_000);
      const dates = await updatePickups(portal, query, sql, since.toISOString(), options);
      await saveJson(join(dataDir, "embarques.json"), Object.fromEntries(dates));
    });
  }
  say(failed ? "Terminou COM ERRO: veja acima." : "Terminou sem erros.");
  const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-");
  await writeFile(join(dataDir, `relatorio-${stamp}.txt`), `\uFEFF${lines.join("\r\n")}\r\n`);
  if (failed) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(`ERRO: ${message(error)}`);
  process.exitCode = 1;
});
