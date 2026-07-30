/**
 * Static server for the sim harness.
 *
 * ES modules and fetch do not work over file://, so the app directory needs to
 * be served over http even for local UI work. Zero dependencies, same as the
 * relay.
 */

import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = process.env.SIM_PORT || 8080;

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

http
  .createServer(async (req, res) => {
    const { pathname } = new URL(req.url, `http://${req.headers.host}`);
    const relative = pathname === '/' ? '/sim/index.html' : decodeURIComponent(pathname);
    const target = path.join(ROOT, relative);

    // Refuse anything that escapes the app directory.
    if (!target.startsWith(ROOT)) {
      res.writeHead(403);
      return res.end('Forbidden');
    }

    try {
      const body = await readFile(target);
      res.writeHead(200, {
        'Content-Type': TYPES[path.extname(target)] ?? 'application/octet-stream',
        'Cache-Control': 'no-store'
      });
      res.end(body);
    } catch {
      res.writeHead(404);
      res.end('Not found');
    }
  })
  .listen(PORT, () => {
    console.log(`Sim harness: http://localhost:${PORT}/`);
  });
