import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startDemo } from '../demo/mock.js';
import { startServer } from '../lib/server.js';
import { StrapiClient } from '../lib/client.js';
import { CherryPick } from '../lib/core.js';

async function setup(t) {
  const d = await startDemo();
  t.after(() => {
    d.source.server.close();
    d.target.server.close();
    d.source.server.closeAllConnections();
    d.target.server.closeAllConnections();
  });
  const backupDir = path.join(await mkdtemp(path.join(tmpdir(), 'cp-')), 'b');
  const c = (s, name) => new StrapiClient({ url: s.url, token: s.token, name });
  const app = new CherryPick({
    source: c(d.source, 'Source'),
    target: c(d.target, 'Target'),
    backupDir,
  });
  await app.discover();
  const A = 'api::article.article';
  const rows = async () =>
    Object.fromEntries((await app.compare(A, 'slug')).rows.map((r) => [r.key, r]));
  const item = (r, allowSkipped) => ({ key: r.key, hash: r.hash, allowSkipped });
  const live = (slug) => d.target.db.articles.find((x) => x.published.slug === slug);
  return { ...d, app, A, rows, item, live, backupDir };
}

test('finds new, changed, same and target-only entries', async (t) => {
  const { app, A, rows } = await setup(t);
  const r = await rows();
  assert.equal(r['opening-hours'].status, 'changed');
  assert.equal(r['first-visit'].status, 'new');
  assert.equal(r.privacy.status, 'same');
  assert.deepEqual((await app.compare(A, 'slug')).targetOnly, ['christmas']);
});
test('pushes only what was picked, then undoes it', async (t) => {
  const { app, A, rows, item, live, target } = await setup(t);
  const r = await rows();
  const before = JSON.stringify(target.db);
  const p = await app.push(A, 'slug', [item(r['opening-hours']), item(r['first-visit'])]);
  assert.ok(p.results.every((x) => x.ok));
  assert.equal(live('opening-hours').published.title, 'Spring opening hours');
  assert.ok(live('first-visit'));
  assert.equal(live('new-team'), undefined);
  const u = await app.undo(p.batchId);
  assert.ok(u.results.every((x) => x.ok));
  assert.equal(JSON.stringify(target.db), before);
});
test('refuses entries with unpublished target drafts', async (t) => {
  const { app, A, rows, item, live } = await setup(t);
  const r = await rows();
  assert.match(r.parking.blocked, /unpublished draft/);
  const p = await app.push(A, 'slug', [item(r.parking)]);
  assert.equal(p.results[0].ok, false);
  assert.equal(p.batchId, null);
  assert.equal(live('parking').published.title, 'Parking');
});
test('needs confirmation when media would be left behind', async (t) => {
  const { app, A, rows, item, live } = await setup(t);
  const r = await rows();
  assert.equal((await app.push(A, 'slug', [item(r['new-team'])])).results[0].ok, false);
  assert.equal(live('new-team'), undefined);
  assert.equal((await app.push(A, 'slug', [item(r['new-team'], true)])).results[0].ok, true);
  assert.ok(live('new-team'));
});
test('refuses when the target changed after comparing', async (t) => {
  const { app, A, rows, item, live } = await setup(t);
  const r = await rows();
  const e = live('opening-hours');
  e.published = { ...e.published, title: 'Hotfix' };
  e.draft = { ...e.published };
  assert.match(
    (await app.push(A, 'slug', [item(r['opening-hours'])])).results[0].message,
    /Changed since/,
  );
  assert.equal(e.published.title, 'Hotfix');
});
test('undo leaves later edits alone', async (t) => {
  const { app, A, rows, item, live } = await setup(t);
  const r = await rows();
  const p = await app.push(A, 'slug', [item(r['opening-hours'])]);
  const e = live('opening-hours');
  e.published = { ...e.published, title: 'Edited later' };
  e.draft = { ...e.published };
  assert.equal((await app.undo(p.batchId)).results[0].ok, false);
  assert.equal(live('opening-hours').published.title, 'Edited later');
});
test('blocks duplicate keys and new entries matched by documentId', async (t) => {
  const { app, A, rows, source } = await setup(t);
  source.db.articles.push(structuredClone(source.db.articles[0]));
  assert.match((await rows())['opening-hours'].blocked, /share this slug/);
  assert.ok((await app.compare(A, 'documentId')).rows.every((r) => r.blocked));
});
test('a field the API hides is never treated as empty', async (t) => {
  const { rows, source } = await setup(t);
  for (const e of source.db.articles) {
    delete e.published.body;
    delete e.published.cover;
  }
  const r = (await rows())['opening-hours'];
  assert.ok(!r.changes.some((c) => c.field === 'body'));
  assert.ok(r.skipped.some((s) => s.name === 'body'));
  assert.ok(r.skipped.some((s) => s.name === 'cover'));
});
test('reads past 100 entries', async (t) => {
  const { app, A, source } = await setup(t);
  for (let i = 0; i < 230; i++) {
    source.db.articles.push({
      published: {
        documentId: `x${i}`,
        title: `T${i}`,
        slug: `t${i}`,
        body: '',
        readingTime: 1,
        seo: null,
        cover: null,
      },
    });
  }
  assert.equal((await app.compare(A, 'slug')).rows.length, 235);
});
test('the local server rejects calls without the secret or with a foreign host', async (t) => {
  const { backupDir } = await setup(t);
  const { server, url } = await startServer({ port: 0, backupDir });
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  assert.equal((await fetch(`${url}/api/history`, { method: 'POST' })).status, 403);
  const code = await new Promise((ok) =>
    http.get(url, { headers: { host: 'evil.example' } }, (r) => {
      r.resume();
      ok(r.statusCode);
    }),
  );
  assert.equal(code, 403);
});
