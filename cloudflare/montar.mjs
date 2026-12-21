// Gera cloudflare/_worker.js (o que vai para o Cloudflare Pages) com a lista de arquivos do commit atual.
// Uso: faça o commit dos arquivos do site, rode `node cloudflare/montar.mjs` e publique o _worker.js gerado.
// O worker busca cada arquivo nesse commit do GitHub (só na primeira vez) e guarda no KV pelo sha256.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const aqui = dirname(fileURLToPath(import.meta.url));
const git = (...a) => execFileSync("git", a, { cwd: aqui, maxBuffer: 64 << 20 });
const commit = git("rev-parse", "HEAD").toString().trim();
const PUBLICAR = /^(index\.html|sw\.js|manifest\.webmanifest|robots\.txt|sitemap\.xml|assets\/.+|admin\/.+)$/;
const lista = git("ls-tree", "-r", "--full-tree", "--name-only", commit).toString().split("\n").filter(f => PUBLICAR.test(f));
const arquivos = {};
for (const f of lista) arquivos["/" + f] = createHash("sha256").update(git("show", `${commit}:${f}`)).digest("hex");
const modelo = readFileSync(join(aqui, "worker.js"), "utf8");
writeFileSync(join(aqui, "_worker.js"), modelo.replace('"__COMMIT__"', JSON.stringify(commit)).replace("__ARQUIVOS__", JSON.stringify(arquivos, null, 2)));
console.log(`_worker.js pronto: commit ${commit.slice(0, 7)}, ${lista.length} arquivos`);
