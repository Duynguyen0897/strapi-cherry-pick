import http from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { StrapiClient } from './client.js';
import { CherryPick } from './core.js';

const ASSETS = {
  '/': ['index.html', 'text/html'],
  '/app.js': ['app.js', 'text/javascript'],
  '/diff.js': ['diff.js', 'text/javascript'],
  '/style.css': ['style.css', 'text/css'],
};
const CSP = [
  "default-src 'none'",
  "style-src 'self'",
  "script-src 'self'",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

const readAsset = (file) => readFile(new URL(`../public/${file}`, import.meta.url), 'utf8');

export async function startServer({ port, backupDir, defaults = {}, demo = false }) {
  const secret = randomBytes(24).toString('hex');
  let app = null;
  const routes = {
    async connect(body) {
      const conn = (side, name) => {
        const preset = defaults[side] || {};
        const url = body[side]?.url || preset.url;
        const presetToken = url === preset.url ? preset.token : '';
        return new StrapiClient({ url, token: body[side]?.token || presetToken, name });
      };
      app = null;
      const next = new CherryPick({
        source: conn('source', 'Source'),
        target: conn('target', 'Target'),
        backupDir,
      });
      const types = await next.discover();
      app = next;
      return { types, source: next.source.base, target: next.target.base };
    },
    compare: ({ uid, key }) => app.compare(uid, key),
    push: ({ uid, key, items }) => app.push(uid, key, items),
    undo: ({ id }) => app.undo(id),
    history: () => app.history(),
  };
  let busy = false;
  const server = http.createServer(async (req, res) => {
    const send = (code, body, type = 'application/json') => {
      res.writeHead(code, {
        'content-type': `${type}; charset=utf-8`,
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'no-referrer',
        'content-security-policy': CSP,
      });
      res.end(type === 'application/json' ? JSON.stringify(body) : body);
    };
    const { port: localPort } = server.address();
    if (![`127.0.0.1:${localPort}`, `localhost:${localPort}`].includes(req.headers.host)) {
      return send(403, { error: 'Wrong host' });
    }
    if (req.method === 'GET' && Object.hasOwn(ASSETS, req.url)) {
      const [file, type] = ASSETS[req.url];
      const content = await readAsset(file);
      if (file !== 'index.html') return send(200, content, type);
      const boot = {
        secret,
        demo,
        source: { url: defaults.source?.url || '', hasToken: !!defaults.source?.token },
        target: { url: defaults.target?.url || '', hasToken: !!defaults.target?.token },
      };
      const bootJson = JSON.stringify(boot).replace(/</g, '\\u003c');
      return send(
        200,
        content.replace('"__BOOT__"', () => bootJson),
        type,
      );
    }
    const name = req.url.startsWith('/api/') ? req.url.slice(5) : '';
    if (req.method !== 'POST' || !Object.hasOwn(routes, name)) {
      return send(404, { error: 'Not found' });
    }
    const given = Buffer.from(String(req.headers['x-cherry-secret'] || ''));
    const expected = Buffer.from(secret);
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      return send(403, { error: 'Reload the page.' });
    }
    if (busy) return send(409, { error: 'Another action is still running.' });
    busy = true;
    try {
      let raw = '';
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 5e6) throw new Error('Request too large');
      }
      if (name !== 'connect' && !app) throw new Error('Connect first.');
      send(200, await routes[name](raw ? JSON.parse(raw) : {}));
    } catch (e) {
      send(400, { error: e.message });
    } finally {
      busy = false;
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  return { server, url: `http://127.0.0.1:${server.address().port}` };
}
