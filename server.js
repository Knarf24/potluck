// Runs Potluck on your own computer: npm start, then open http://localhost:3000
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './lib/app.js';
import { storeFromEnv } from './lib/store.js';
import { mediaFromEnv } from './lib/media.js';

const pub = join(fileURLToPath(new URL('.', import.meta.url)), 'public');
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.webp': 'image/webp', '.png': 'image/png', '.woff2': 'font/woff2', '.wasm': 'application/wasm' };

export function start(port = 3000, store = storeFromEnv(), media = mediaFromEnv()) {
  const app = createApp(store, media);
  const server = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://x').pathname;
    if (path.startsWith('/api') || path.startsWith('/mcp') || /^\/p\/[^/]+\/./.test(path) || path.startsWith('/media/')) return app(req, res);
    let file = path === '/' ? 'index.html' : path.startsWith('/r/') ? 'room.html' : path.startsWith('/p/') ? 'page.html' : normalize(path);
    if (!extname(file)) file += '.html';
    try {
      const data = await readFile(join(pub, file));
      res.writeHead(200, { 'content-type': types[extname(file)] || 'application/octet-stream' });
      res.end(data);
    } catch {
      res.writeHead(404).end('Not found');
    }
  });
  return new Promise((ok) => server.listen(port, () => ok(server)));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const s = await start(Number(process.env.PORT) || 3000);
  console.log(`Potluck is running at http://localhost:${s.address().port}`);
}
