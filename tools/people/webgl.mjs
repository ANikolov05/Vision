/** Контролни картинки в истински WebGL: node tools/people/webgl.mjs папка 'име=>s=backs&w=1600' ... (s: вж. webgl.html). */
import { createReadStream, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { stripTypeScriptTypes } from 'node:module';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const root = fileURLToPath(new URL('../..', import.meta.url));
const mime = { js: 'text/javascript', html: 'text/html', webp: 'image/webp' };
const server = createServer((q, r) => {
  let p = root + decodeURIComponent(new URL(q.url, 'http://x').pathname).slice(1);
  if (!existsSync(p) && existsSync(`${p}.ts`)) p += '.ts';
  if (!existsSync(p)) return r.writeHead(404).end();
  if (p.endsWith('.ts')) return r.writeHead(200, { 'content-type': mime.js }).end(stripTypeScriptTypes(readFileSync(p, 'utf8')));
  r.writeHead(200, { 'content-type': mime[p.split('.').pop()] ?? 'application/octet-stream' });
  createReadStream(p).pipe(r);
});
await new Promise((ok) => server.listen(0, 'localhost', ok));
const [out, ...jobs] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
for (const j of jobs) {
  const [name, q] = j.split('=>');
  const s = new URLSearchParams(q);
  const p = await b.newPage({ viewport: { width: +(s.get('w') ?? 1600), height: +(s.get('h') ?? 900) } });
  p.on('pageerror', (e) => console.log(name, 'ГРЕШКА', e.message));
  p.on('console', (m) => ['error', 'warning'].includes(m.type()) && !/ReadPixels|favicon/.test(m.text()) && console.log(name, m.text().slice(0, 1500)));
  await p.goto(`http://localhost:${server.address().port}/tools/people/webgl.html?${q}`);
  await p.waitForFunction(() => document.title.startsWith('готово'), null, { timeout: 60000 }).catch(() => console.log(name, 'не дочака'));
  console.log(name, await p.title());
  await p.locator('canvas').screenshot({ path: `${out}/${name}.png` });
  await p.close();
}
await b.close();
server.close();
