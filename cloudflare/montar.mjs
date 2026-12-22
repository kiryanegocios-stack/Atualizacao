// Gera os dois _worker.js que vão para o Cloudflare Pages, com a lista de arquivos do commit atual:
//   cloudflare/_worker.js           (beacons, agendamento e aplicativo do cliente)
//   cloudflare/barbeiro/_worker.js  (app do barbeiro)
// Uso: faça o commit dos arquivos, envie ao GitHub, rode `node cloudflare/montar.mjs` e publique os arquivos gerados.
// O worker busca cada arquivo nesse commit do GitHub (só na primeira vez) e guarda no KV pelo sha256.
// `node cloudflare/montar.mjs --local` usa os arquivos da pasta, sem commit (só para testar no computador).
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const aqui = dirname(fileURLToPath(import.meta.url)), raiz = join(aqui, ".."), local = process.argv.includes("--local");
const git = (...a) => execFileSync("git", a, { cwd: raiz, maxBuffer: 64 << 20 });
const commit = git("rev-parse", "HEAD").toString().trim();
const TODOS = (local ? git("ls-files", "--cached", "--others", "--exclude-standard") : git("ls-tree", "-r", "--full-tree", "--name-only", commit)).toString().split("\n").filter(Boolean);
const PUBLICAR = {
  casa: /^(index\.html|agendamento\/index\.html|app\/index\.html|sw\.js|manifest\.webmanifest|robots\.txt|sitemap\.xml|assets\/.+)$/,
  barbeiro: /^(barbeiro\/.+|assets\/fontes\/.+|assets\/marca\/selo\.webp)$/
};
const modelo = readFileSync(join(aqui, "worker.js"), "utf8");
for (const [tipo, regra] of Object.entries(PUBLICAR)) {
  const arquivos = {};
  for (const f of new Set(TODOS.filter(f => regra.test(f)))) arquivos["/" + f] = createHash("sha256").update(local ? readFileSync(join(raiz, f)) : git("show", `${commit}:${f}`)).digest("hex");
  const pasta = tipo === "casa" ? aqui : join(aqui, "barbeiro");
  mkdirSync(pasta, { recursive: true });
  writeFileSync(join(pasta, local ? "_worker.local.js" : "_worker.js"), modelo.replace('"__TIPO__"', JSON.stringify(tipo)).replace('"__COMMIT__"', JSON.stringify(commit)).replace("__ARQUIVOS__", JSON.stringify(arquivos, null, 1)));
  console.log(`${tipo}: ${Object.keys(arquivos).length} arquivos, commit ${commit.slice(0, 7)}${local ? " (local)" : ""}`);
}
