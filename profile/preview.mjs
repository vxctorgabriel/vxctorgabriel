// Página de prévia: mostra os cards no claro e no escuro, na largura do README do GitHub.
// Uso: node profile/preview.mjs            -> escreve preview/index.html e serve em http://localhost:4173
//      node profile/preview.mjs --inline   -> só escreve preview/index.html com os SVGs embutidos
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const inline = process.argv.includes('--inline');
const readme = await readFile(path.join(root, 'README.md'), 'utf8');

async function src(file) {
  if (!inline) return '../' + file;
  const svg = await readFile(path.join(root, file));
  return 'data:image/svg+xml;base64,' + svg.toString('base64');
}

// Troca cada <picture> pela imagem do tema pedido; imagens simples ficam como estão.
async function body(mode) {
  let html = readme.replace(/<!--[\s\S]*?-->/g, '');
  for (const m of [...html.matchAll(/<picture>[\s\S]*?<\/picture>/g)]) {
    const img = m[0].match(/<img[^>]*>/)[0];
    html = html.replace(m[0], mode === 'dark' ? img.replace('-light.svg', '-dark.svg') : img);
  }
  for (const m of [...html.matchAll(/src="(profile\/cards\/[^"]+)"/g)]) {
    html = html.replace(m[0], `src="${await src(m[1])}"`);
  }
  return html.replace(/<div align="center">/, '<div class="readme">');
}

const page = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Prévia do perfil</title>
<meta name="claude:search" content="Prévia de um README de perfil do GitHub feito de cards SVG animados com quadradinhos, como o gráfico de contribuições. Mostra os mesmos cards lado a lado no tema claro e no escuro, na largura do README.">
<style>@media (prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}}</style>
<style>
  body { margin: 0; font-family: -apple-system, "Segoe UI", Helvetica, Arial, sans-serif; background: #f6f8fa; color: #1f2328; }
  header { padding: 20px 24px 8px; }
  header h1 { font-size: 18px; margin: 0 0 4px; }
  header p { margin: 0; font-size: 14px; color: #59636e; }
  main { display: flex; flex-wrap: wrap; gap: 24px; padding: 16px 24px 40px; justify-content: center; }
  .col { width: 830px; max-width: 100%; border-radius: 12px; padding: 24px; box-sizing: content-box; }
  .col h2 { font-size: 13px; font-weight: 600; margin: 0 0 16px; letter-spacing: .02em; }
  .light { background: #ffffff; border: 1px solid #d1d9e0; }
  .dark { background: #0d1117; border: 1px solid #3d444d; color: #9198a1; }
  .readme { text-align: center; }
  .readme img { max-width: 100%; vertical-align: top; margin: 0 0 6px; }
  .readme a { text-decoration: none; }
</style>
</head>
<body>
<header>
  <h1>Prévia do perfil</h1>
  <p>Largura do README do GitHub (830 px), como o perfil aparece para quem usa o GitHub no tema claro e no escuro. Os cards animam em loop; com "reduzir movimento" ativo no sistema, ficam parados no estado final.</p>
</header>
<main>
  <section class="col light"><h2>GITHUB NO TEMA CLARO</h2>${await body('light')}</section>
  <section class="col dark"><h2>GITHUB NO TEMA ESCURO</h2>${await body('dark')}</section>
</main>
</body>
</html>
`;

await mkdir(path.join(root, 'preview'), { recursive: true });
const out = path.join(root, 'preview', 'index.html');
await writeFile(out, page);
console.log(`Prévia escrita em ${path.relative(root, out)}.`);

if (!inline) {
  const types = { '.html': 'text/html; charset=utf-8', '.svg': 'image/svg+xml' };
  createServer(async (req, res) => {
    const url = decodeURIComponent(req.url.split('?')[0]);
    const file = path.join(root, url === '/' ? 'preview/index.html' : url);
    if (!file.startsWith(root)) return res.writeHead(403).end();
    try {
      const buf = await readFile(file);
      res.writeHead(200, { 'Content-Type': types[path.extname(file)] ?? 'application/octet-stream' });
      res.end(buf);
    } catch {
      res.writeHead(404).end('não encontrado');
    }
  }).listen(4173, () => console.log('Abra http://localhost:4173'));
}
