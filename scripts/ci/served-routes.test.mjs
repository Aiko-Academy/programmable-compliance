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

function serve(status) {
  return new Promise((ok, ko) => {
    const s = createServer((_q, r) => { r.statusCode = status; r.end('ok'); });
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
});

test('a non-200 route refuses and names it', async () => {
  const s = await serve(404);
  const r = await run([`http://127.0.0.1:${s.address().port}`]);
  s.closeAllConnections(); s.close();
  assert.equal(r.status, 1);
  assert.match(r.out, /REFUS: \/health -> 404/);
});
