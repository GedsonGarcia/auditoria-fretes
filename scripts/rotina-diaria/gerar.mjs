// Gera scripts/rotina-diaria/rotina.mjs (um arquivo só) a partir de src/rotina. Uso: bun run rotina:gerar
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
// Endereço e chave pública do portal: os mesmos que já vão para o navegador.
const env = Object.fromEntries(
  readFileSync(`${root}.env`, "utf8")
    .split(/\r?\n/)
    .map((l) => /^(\w+)=["']?(.*?)["']?$/.exec(l))
    .filter(Boolean)
    .map((m) => [m[1], m[2]]),
);
if (!env.VITE_SUPABASE_URL || !env.VITE_SUPABASE_PUBLISHABLE_KEY) throw new Error(".env incompleto");
execFileSync(
  "bun",
  [
    "build",
    "src/rotina/main.ts",
    "--outfile=scripts/rotina-diaria/rotina.mjs",
    "--target=node",
    "--format=esm",
    "--minify",
    "--banner=// Gerado por gerar.mjs a partir de src/rotina. Não edite.",
    `--define=PORTAL_URL=${JSON.stringify(env.VITE_SUPABASE_URL)}`,
    `--define=PORTAL_KEY=${JSON.stringify(env.VITE_SUPABASE_PUBLISHABLE_KEY)}`,
  ],
  { cwd: root, stdio: "inherit" },
);
