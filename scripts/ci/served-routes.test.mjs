// SPDX-License-Identifier: AGPL-3.0
// Two-sided test of the served-routes witness: a base is required, a service that answers 200 on every route passes,
// and any non-200 route refuses with the route named. A catch-all server stands in, so the list of routes is not
// duplicated here. The child is spawned async (never spawnSync, which would block this server's loop). Run:
// node --test scripts/ci/served-routes.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'served-routes.mjs');

// The corridor ledger as the service answers it (server/src/livre.ts): twelve rows from the tracer, the payer's and the
// payee's among them; a balance the chain does not give stays null, the row stays.
const A = (n) => `0x${String(n).padStart(40, '0')}`;
const HOLDERS = ['payer', 'payer', 'lock', 'reserve', 'pool', 'pool', 'pool-eu', 'pool-eu', 'pool-us', 'pool-us', 'payee', 'payee'];
const BOOK = { map: 'corridor', at: '2026-12-14T21:47:00.000Z', rows: HOLDERS.map((holder, i) => ({ holder, address: A(i + 1), symbol: 'EURX', amount: null })) };

/** A catch-all service: every route answers `status`; the corridor ledger answers `book` (status and a JSON body, or a
 *  raw text body as a fallback page would). */
function serve(status, book = { status: 200, body: BOOK }) {
  return new Promise((ok, ko) => {
    const s = createServer((q, r) => {
      if ((q.url || '').startsWith('/api/demo/book')) {
        r.statusCode = book.status;
        if (typeof book.raw === 'string') { r.setHeader('content-type', 'text/html'); r.end(book.raw); return; }
        r.setHeader('content-type', 'application/json'); r.end(JSON.stringify(book.body)); return;
      }
      r.statusCode = status; r.end('ok');
    });
    s.on('error', ko);
    s.listen(0, '127.0.0.1', () => ok(s));
  });
}
function run(args) {
  return new Promise((resolve) => {
    const c = spawn(process.execPath, [SCRIPT, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    c.stdout.on('data', (d) => { out += d; });
    c.stderr.on('data', (d) => { out += d; });
    c.on('close', (code) => resolve({ status: code, out }));
  });
}

test('a base is required', async () => {
  const r = await run([]);
  assert.equal(r.status, 2);
  assert.match(r.out, /base/);
});

test('every route answering 200 passes', async () => {
  const s = await serve(200);
  const r = await run([`http://127.0.0.1:${s.address().port}`]);
  s.closeAllConnections(); s.close();
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /routes under/);
  assert.match(r.out, /corridor book 12 rows/);
});

// The routes answering 200 do not prove the service serves its data: on 2026-12-14 every route answered 200 while the
// corridor ledger answered 500 (the service read a stale tracer). The ledger is read too, by what the map needs.
test('a corridor ledger answering 500 refuses and names it', async () => {
  const s = await serve(200, { status: 500, body: { error: 'stale tracer' } });
  const r = await run([`http://127.0.0.1:${s.address().port}`]);
  s.closeAllConnections(); s.close();
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /REFUS: \/api\/demo\/book\?map=corridor -> 500/);
});

test('a corridor ledger without the payer or the payee, or with other than twelve rows, refuses', async () => {
  const without = (holder) => ({ ...BOOK, rows: BOOK.rows.map((x) => (x.holder === holder ? { ...x, holder: 'pool' } : x)) });
  const short = { ...BOOK, rows: BOOK.rows.slice(0, 11) };
  const long = { ...BOOK, rows: [...BOOK.rows, { ...BOOK.rows[4], address: A(13) }] };
  for (const [body, why] of [[without('payee'), /corridor book: no payee row/], [without('payer'), /corridor book: no payer row/],
    [short, /corridor book: 11 rows, 12 expected/], [long, /corridor book: 13 rows, 12 expected/]]) {
    const s = await serve(200, { status: 200, body });
    const r = await run([`http://127.0.0.1:${s.address().port}`]);
    s.closeAllConnections(); s.close();
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, why);
  }
});

test('a corridor ledger answering 200 with a page, not JSON, refuses and names the route', async () => {
  // a web server's fallback can answer the page's HTML on any path, with 200: the ledger is judged by its body
  const s = await serve(200, { status: 200, raw: '<!doctype html><html><body>app</body></html>' });
  const r = await run([`http://127.0.0.1:${s.address().port}`]);
  s.closeAllConnections(); s.close();
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /REFUS: \/api\/demo\/book\?map=corridor -> /);
});

test('a non-200 route refuses and names it', async () => {
  const s = await serve(404);
  const r = await run([`http://127.0.0.1:${s.address().port}`]);
  s.closeAllConnections(); s.close();
  assert.equal(r.status, 1);
  assert.match(r.out, /REFUS: \/health -> 404/);
});
