// SPDX-License-Identifier: AGPL-3.0
// Witness of the LayerZero guard: green on a healthy channel, RED on a stored message and on an alert.
// The guard's names are looked up at run time, so a missing export fails an assertion, not the module link. Its printed
// JSON line is read by running the guard itself against a JSON-RPC endpoint served by this test on 127.0.0.1.
// Run: node --test examples/corridor-fx/lz-guard.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Interface } from 'ethers';
import * as guard from './lz-guard.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
// The exports: the evaluation and the counters text the guard's main prints, and the folder of its env files.
const NAMES = ['evaluate', 'expose', 'envDir'];
const fn = (name) => {
  assert.equal(typeof guard[name], 'function', `lz-guard.mjs exports ${name}`);
  return guard[name];
};

const healthy = { channels: [{ chain: 'arbitrum-sepolia', oapp: '0xA', srcEid: 40161, pending: 0n }], alerts: [{ chain: 'arbitrum-sepolia', oapp: '0xA', count: 0 }] };

test('the guard exports these names', () => {
  const missing = NAMES.filter((n) => typeof guard[n] !== 'function');
  assert.deepEqual(missing, [], `lz-guard.mjs lacks ${missing.join(', ')}`);
});
test('healthy channel: ok, no line', () => {
  assert.deepEqual(fn('evaluate')(healthy), { ok: true, pendingTotal: 0n, alertsTotal: 0, lines: [] });
  assert.deepEqual(fn('evaluate')({ channels: [], alerts: [] }), { ok: true, pendingTotal: 0n, alertsTotal: 0, lines: [] }, 'nothing to read is healthy');
});
test('one stored message: refuses and names the channel', () => {
  const r = fn('evaluate')({ ...healthy, channels: [{ ...healthy.channels[0], pending: 1n }] });
  assert.deepEqual(r, { ok: false, pendingTotal: 1n, alertsTotal: 0, lines: ['arbitrum-sepolia 0xA srcEid 40161 : 1 stored message(s), channel blocked until resumed'] });
  assert.match(r.lines[0], /arbitrum-sepolia 0xA srcEid 40161 : 1 stored message\(s\)/);
});
test('one LzReceiveAlert without a stored message: refuses too (replay already done, cause to read)', () => {
  const r = fn('evaluate')({ ...healthy, alerts: [{ ...healthy.alerts[0], count: 2 }] });
  assert.deepEqual(r, { ok: false, pendingTotal: 0n, alertsTotal: 2, lines: ['arbitrum-sepolia 0xA : 2 LzReceiveAlert over the window'] });
  assert.match(r.lines[0], /2 LzReceiveAlert/);
});
test('exposure: one counter per channel and per OApp', () => {
  const t = fn('expose')({ channels: [{ ...healthy.channels[0], pending: 3n }], alerts: healthy.alerts });
  assert.match(t, /pc_lz_pending_messages\{chain="arbitrum-sepolia",oapp="0xA",srceid="40161"\} 3/);
  assert.match(t, /pc_lz_receive_alerts\{chain="arbitrum-sepolia",oapp="0xA"\} 0/);
  assert.equal(t, '# TYPE pc_lz_pending_messages gauge\n# TYPE pc_lz_receive_alerts gauge\n'
    + 'pc_lz_pending_messages{chain="arbitrum-sepolia",oapp="0xA",srceid="40161"} 3\npc_lz_receive_alerts{chain="arbitrum-sepolia",oapp="0xA"} 0\n');
});

test('without PC_ENV_DIR the env files are read at the repository root, never above it', () => {
  const envDir = fn('envDir');
  const before = process.env.PC_ENV_DIR;
  delete process.env.PC_ENV_DIR;
  try { assert.equal(envDir(), join(HERE, '..', '..')); }
  finally { if (before !== undefined) process.env.PC_ENV_DIR = before; }
});
test('with PC_ENV_DIR the env files are read there', () => {
  const envDir = fn('envDir');
  const before = process.env.PC_ENV_DIR;
  process.env.PC_ENV_DIR = '/srv/pc/env';
  try { assert.equal(envDir(), '/srv/pc/env'); }
  finally { if (before === undefined) delete process.env.PC_ENV_DIR; else process.env.PC_ENV_DIR = before; }
});

/** Runs `node lz-guard.mjs --blocks <window> --textfile <file>` against a JSON-RPC endpoint on 127.0.0.1 that answers
 *  both chains: head block 0x1000, inboundNonce = lazyInboundNonce + `pending` for every channel, `alerts` LzReceiveAlert
 *  logs per OApp. The RPC URLs reach the guard by name in a `.env.local` of a fresh folder named by PC_ENV_DIR.
 *  Returns { code, stdout, stderr, json, textfile, getLogs } (getLogs: the eth_getLogs filters the guard sent). */
async function runGuard({ pending = 0n, alerts = 0, window = 50 } = {}) {
  const endpoint = new Interface([
    'function inboundNonce(address receiver, uint32 srcEid, bytes32 sender) view returns (uint64)',
    'function lazyInboundNonce(address receiver, uint32 srcEid, bytes32 sender) view returns (uint64)',
  ]);
  const getLogs = [];
  const answer = (q) => {
    switch (q.method) {
      case 'eth_chainId': return '0xaa36a7';
      case 'eth_blockNumber': return '0x1000';
      case 'eth_call': {
        const sel = q.params[0].data.slice(0, 10);
        if (sel === endpoint.getFunction('inboundNonce').selector) return endpoint.encodeFunctionResult('inboundNonce', [5n + pending]);
        if (sel === endpoint.getFunction('lazyInboundNonce').selector) return endpoint.encodeFunctionResult('lazyInboundNonce', [5n]);
        return undefined;
      }
      case 'eth_getLogs': {
        const f = q.params[0];
        getLogs.push(f);
        return Array.from({ length: alerts }, (_, i) => ({
          address: f.address, blockHash: `0x${'ab'.repeat(32)}`, blockNumber: '0xff0', data: '0x', logIndex: `0x${i.toString(16)}`, removed: false,
          topics: f.topics.map((t) => (Array.isArray(t) ? t[0] : t) ?? `0x${'00'.repeat(32)}`), transactionHash: `0x${'cd'.repeat(32)}`, transactionIndex: '0x0',
        }));
      }
      default: return undefined;
    }
  };
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const one = (q) => {
        const result = answer(q);
        return result === undefined ? { jsonrpc: '2.0', id: q.id, error: { code: -32601, message: `${q.method} not served by the test` } } : { jsonrpc: '2.0', id: q.id, result };
      };
      const p = JSON.parse(body);
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(Array.isArray(p) ? p.map(one) : one(p)));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const dir = mkdtempSync(join(tmpdir(), 'lz-guard-test-'));
  try {
    const { port } = server.address();
    writeFileSync(join(dir, '.env.local'), `SEPOLIA_RPC_URL=http://127.0.0.1:${port}/sepolia\nARBITRUM_SEPOLIA_RPC_URL=http://127.0.0.1:${port}/arbitrum\n`);
    const textfile = join(dir, 'lz-guard.prom');
    const child = spawn(process.execPath, [join(HERE, 'lz-guard.mjs'), '--blocks', String(window), '--textfile', textfile], { env: { ...process.env, PC_ENV_DIR: dir } });
    let stdout = '', stderr = '';
    child.stdout.on('data', (c) => { stdout += c; });
    child.stderr.on('data', (c) => { stderr += c; });
    const timer = setTimeout(() => child.kill('SIGKILL'), 30000);
    const code = await new Promise((resolve) => child.on('close', (c, signal) => resolve(signal ? signal : c)));
    clearTimeout(timer);
    const lines = stdout.split('\n').filter(Boolean);
    let json = null;
    try { json = JSON.parse(lines[lines.length - 1]); } catch { /* asserted by the caller */ }
    let text = null;
    try { text = readFileSync(textfile, 'utf8'); } catch { /* asserted by the caller */ }
    return { code, stdout, stderr, json, textfile: text, getLogs };
  } finally {
    rmSync(dir, { recursive: true, force: true });
    await new Promise((resolve) => server.close(resolve));
  }
}

test('the printed JSON line takes the keys time, window_blocks, ok, pending, alerts, lines; a healthy corridor exits 0', async () => {
  const r = await runGuard({ window: 50 });
  assert.equal(r.code, 0, `exit code (stdout ${r.stdout}, stderr ${r.stderr})`);
  assert.ok(r.json, `the last stdout line is JSON: ${r.stdout}`);
  assert.deepEqual(Object.keys(r.json), ['time', 'window_blocks', 'ok', 'pending', 'alerts', 'lines']);
  assert.match(r.json.time, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
  assert.deepEqual({ ...r.json, time: null }, { time: null, window_blocks: 50, ok: true, pending: '0', alerts: 0, lines: [] });
  assert.equal(r.getLogs.length, 2, 'one alert read per receiving OApp (Sepolia, Arbitrum)');
  for (const f of r.getLogs) assert.deepEqual([f.fromBlock, f.toBlock], ['0xfce', '0x1000'], '--blocks 50 reads blocks 4046 to 4096');
});

test('stored messages and alerts: exit 1, the totals, the kept lines, and the counters file', async () => {
  const r = await runGuard({ pending: 2n, alerts: 3, window: 50 });
  assert.equal(r.code, 1, `exit code (stdout ${r.stdout}, stderr ${r.stderr})`);
  assert.ok(r.json, `the last stdout line is JSON: ${r.stdout}`);
  assert.deepEqual(Object.keys(r.json), ['time', 'window_blocks', 'ok', 'pending', 'alerts', 'lines']);
  assert.deepEqual([r.json.window_blocks, r.json.ok, r.json.pending, r.json.alerts], [50, false, '4', 6], 'two channels: 2 stored messages and 3 alerts each');
  assert.equal(r.json.lines.length, 4);
  assert.match(r.json.lines[0], /^sepolia 0x[0-9a-fA-F]{40} srcEid \d+ : 2 stored message\(s\), channel blocked until resumed$/);
  assert.match(r.json.lines[1], /^arbitrum-sepolia 0x[0-9a-fA-F]{40} srcEid \d+ : 2 stored message\(s\), channel blocked until resumed$/);
  assert.match(r.json.lines[2], /^sepolia 0x[0-9a-fA-F]{40} : 3 LzReceiveAlert over the window$/);
  assert.match(r.json.lines[3], /^arbitrum-sepolia 0x[0-9a-fA-F]{40} : 3 LzReceiveAlert over the window$/);
  assert.ok(r.textfile, 'the counters file is written');
  assert.match(r.textfile, /^pc_lz_pending_messages\{chain="sepolia",oapp="0x[0-9a-fA-F]{40}",srceid="\d+"\} 2$/m);
  assert.match(r.textfile, /^pc_lz_receive_alerts\{chain="arbitrum-sepolia",oapp="0x[0-9a-fA-F]{40}"\} 3$/m);
});
