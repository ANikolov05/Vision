/** Сервира една страница от друг произход, за да вгради рамката както би го направил клиент. */
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';

const port = Number(process.env.EMBED_HOST_PORT ?? 4410);
const page = new URL('./index.html', import.meta.url);

createServer(async (req, res) => {
  if (new URL(req.url ?? '/', 'http://x').pathname !== '/') {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(await readFile(page));
  // Без host слуша и на 127.0.0.1, и на localhost: два различни произхода от един сървър.
}).listen(port, () => console.log(`http://127.0.0.1:${port}`));
