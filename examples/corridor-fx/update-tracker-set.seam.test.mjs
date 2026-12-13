// SPDX-License-Identifier: AGPL-3.0
// Seam witness (R2b-1b): examples/corridor-fx/update-tracker-set.mjs reads the log test-layerzero/run-step.mjs writes.
// No log is built by hand here. The real run-step.mjs runs a simulation, then a broadcast, of step src-wrap in a
// temporary git tree holding a copy of this worktree, with what test-layerzero/run-step.test.mjs uses:
//   - a fake forge under the fixture's HOME (<home>/.foundry/bin/forge, where forge is installed on the owner's machine),
//     which prints what `forge script` prints for a one-CREATE script (the script's POSE line, "Estimated amount
//     required", the broadcast summary) and, with --broadcast, sends one transaction to the RPC it is handed and writes
//     forge's broadcast file (broadcast/<script>/<chain id>/<function>-latest.json) in the tree;
//   - one stub JSON-RPC server per chain (no network), the Sepolia one a coherent chain: owner() answers the signer, a
//     sent transaction raises the nonce and its CREATE has code, underlying() answers the pinned token;
//   - a random key in a key file of mode 600, a pinned third-party dependency of the fixture's own.
// The pin is written and sealed by update-tracker-set itself (apply() 'pin', then 'seal-source'), as in R2-c. The logs
// run-step wrote are then read by apply() and by the command line, the way R2-c records each successor.
// Run: node --test examples/corridor-fx/update-tracker-set.seam.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import {
  mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, chmodSync, existsSync, lstatSync, readdirSync,
  copyFileSync, symlinkSync, readlinkSync, realpathSync,
} from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomBytes } from 'node:crypto';
import { Wallet, getAddress, getCreateAddress, id } from 'ethers';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');
const SEPOLIA = 11155111;
const ARBITRUM = 421614;
const NONCE = 42; // the signer's nonce before the step
const BLOCK = 7_340_000; // the chain's head before the step
const STEP = 'src-wrap';
const KEY_NAME = 'STEP_SIGNER_PRIVATE_KEY';
const PIN_REL = 'test-layerzero/deployments-leg/redeploy-neutral-tag.json';
const TRACKER_REL = 'test-layerzero/deployments-leg/fx-corridor.json';
const BROADCAST_REL = join('broadcast', 'RedeploySource.s.sol', String(SEPOLIA), 'wrapper-latest.json');
const RUNTIME = '0x6080604052348015600e575f5ffd5b50600436106100365760003560e01c8063';
const SECRET = ['seam', 'provider', 'path', randomBytes(6).toString('hex')].join('-'); // a keyed provider's URL path
const lc = (v) => String(v).toLowerCase();
const hex = (n) => '0x' + BigInt(n).toString(16);
const sha256 = (s) => createHash('sha256').update(s).digest('hex');
const json = (v) => JSON.stringify(v, null, 2) + '\n';
const sel = (sig) => id(sig).slice(0, 10);
const tail = (s) => String(s).trim().split('\n').slice(-12).join('\n');

// The module is loaded once; importing it runs nothing (its command line runs only as the entry point).
const loading = import('./update-tracker-set.mjs').then((m) => ({ m }), (e) => ({ e }));
async function api() {
  const { m, e } = await loading;
  assert.equal(typeof m?.apply, 'function', 'update-tracker-set.mjs exports apply()'
    + (e ? ` (importing it threw: ${String(e.message).split('\n')[0]})` : ''));
  return m.apply;
}

// ---------------------------------------------------------------------------------------------------------------
// The tree: a copy of this worktree in a fresh repository (as test-layerzero/run-step.test.mjs builds it).

let FILES = null;
function worktreeFiles() {
  if (FILES) return FILES;
  const r = spawnSync('git', ['-C', ROOT, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'],
    { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: tmpdir(), GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' } });
  if (r.status !== 0) throw new Error(`fixture: git ls-files failed: ${r.stderr}`);
  FILES = [...new Set(r.stdout.split('\0').filter(Boolean))].filter((p) => !p.startsWith('lib/') && !p.startsWith('node_modules/'));
  return FILES;
}

function gitEnv(home) {
  return {
    PATH: process.env.PATH, HOME: home, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_AUTHOR_NAME: 'fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
    GIT_COMMITTER_NAME: 'fixture', GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
    ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}),
  };
}

function git(cwd, home, args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', env: gitEnv(home) });
  if (r.status !== 0) throw new Error(`fixture: git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}

/** No folder or file of the fixture tree is writable by group or others, whatever the umask. */
function normalize(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const s = lstatSync(p);
    if (s.isSymbolicLink()) continue;
    chmodSync(p, s.mode & 0o7755);
    if (s.isDirectory()) normalize(p);
  }
  chmodSync(dir, lstatSync(dir).mode & 0o7755);
}

/** The worktree's files, a pinned dependency of the fixture's own (fetch-corridor-deps --check proves it offline),
 *  node_modules linked. */
function copyTree(tree) {
  for (const rel of worktreeFiles()) {
    const src = join(ROOT, rel);
    if (!existsSync(src)) continue;
    const s = lstatSync(src);
    if (s.isDirectory()) continue; // a submodule's gitlink
    const dst = join(tree, rel);
    mkdirSync(dirname(dst), { recursive: true });
    if (s.isSymbolicLink()) symlinkSync(readlinkSync(src), dst);
    else { copyFileSync(src, dst); chmodSync(dst, s.mode & 0o111 ? 0o755 : 0o644); }
  }
  const content = 'a pinned dependency of the fixture\n';
  const digest = sha256(`F README.txt ${sha256(content)}`);
  const pinSha = sha256('fixture tarball');
  mkdirSync(join(tree, 'lib', 'fixture-dep'), { recursive: true });
  writeFileSync(join(tree, 'lib', 'fixture-dep', 'README.txt'), content);
  writeFileSync(join(tree, 'lib', 'fixture-dep', '.pin.json'), JSON.stringify({ name: 'fixture-dep', sha256: pinSha, tree: digest }));
  writeFileSync(join(tree, 'scripts', 'corridor-deps.json'), json({
    note: 'fixture of the seam witness',
    dependencies: [{ name: 'fixture-dep', kind: 'npm', url: 'https://registry.example.invalid/fixture-dep.tgz', sha256: pinSha, tree: digest, dest: 'lib/fixture-dep' }],
  }));
  symlinkSync(join(ROOT, 'node_modules'), join(tree, 'node_modules'));
}

// R2b-3d: run-step checks the solc 0.8.28 forge runs against test-layerzero/solc-pin.json before any key (the owner's
// pin, 2026-12-12). The fixture's HOME holds a fake one where svm installs it, <home>/.svm/0.8.28/solc-0.8.28 (the fake
// forge never runs it), and the tree's record of this platform carries that fake's sha256.
const FAKE_SOLC = '#!/bin/sh\n# the fake solc 0.8.28 of the seam witness\necho fake solc of the seam witness\n';
function installFakeSolc(home, tree) {
  const svm = join(home, '.svm');
  const dir = join(svm, '0.8.28');
  for (const d of [svm, dir]) { if (!existsSync(d)) mkdirSync(d); chmodSync(d, 0o755); }
  const bin = join(dir, 'solc-0.8.28');
  writeFileSync(bin, FAKE_SOLC);
  chmodSync(bin, 0o755);
  const p = join(tree, 'test-layerzero', 'solc-pin.json');
  const record = JSON.parse(readFileSync(p, 'utf8'));
  record.solc = { ...(record.solc ?? {}), [`${process.platform}-${process.arch}`]: {
    version: '0.8.28', sha256: sha256(FAKE_SOLC),
    list: `https://binaries.soliditylang.org/${process.platform === 'darwin' ? 'macosx-amd64' : 'linux-amd64'}/list.json`,
  } };
  writeFileSync(p, json(record));
  chmodSync(p, 0o644);
}

/** R2b-3d (the developer's flake): git 2.54's automatic maintenance, run after a commit, may pack and remove loose objects
 *  while run-step's tree walk reads them; the fixture repository turns it off in its own config before its first commit. */
function noAutoMaintenance(dir, home) {
  git(dir, home, ['config', 'maintenance.auto', 'false']);
  git(dir, home, ['config', 'gc.auto', '0']);
}

// ---------------------------------------------------------------------------------------------------------------
// The chain: a stub JSON-RPC server. eth_sendRawTransaction mines the signer's CREATE at its current nonce.

function chainStub(chainId, { signer, withCode = [], underlying = null }) {
  const st = { chainId, signer, nonce: NONCE, block: BLOCK, code: new Set(withCode.map(lc)), underlying, txs: new Map(), sent: 0 };
  const word = (a) => '0x' + '0'.repeat(24) + a.slice(2).toLowerCase();
  const answer = (m) => {
    const p = m.params || [];
    switch (m.method) {
      case 'eth_chainId': return { result: hex(chainId) };
      case 'net_version': return { result: String(chainId) };
      case 'eth_blockNumber': return { result: hex(st.block) };
      case 'eth_getTransactionCount': return { result: hex(st.nonce) }; // latest and pending alike: nothing in flight
      case 'eth_getBalance': return { result: hex(10n * 10n ** 18n) };
      case 'eth_gasPrice': return { result: hex(1_000_000_014) };
      case 'eth_getCode': return { result: st.code.has(lc(p[0])) ? RUNTIME : '0x' };
      case 'eth_call': {
        const to = lc(p[0]?.to);
        const data = lc(p[0]?.data ?? p[0]?.input ?? '').slice(0, 10);
        if (!st.code.has(to)) return { result: '0x' };
        if (data === sel('owner()')) return { result: word(st.signer) };
        if (data === sel('underlying()') && st.underlying) return { result: word(st.underlying) };
        return { error: { code: 3, message: 'execution reverted', data: '0x' } };
      }
      case 'eth_sendRawTransaction': {
        const hash = '0x' + randomBytes(32).toString('hex');
        const created = getCreateAddress({ from: st.signer, nonce: st.nonce });
        st.block += 1;
        const common = { blockHash: '0x' + 'ab'.repeat(32), blockNumber: hex(st.block), from: lc(st.signer), to: null, transactionIndex: '0x0', type: '0x0' };
        st.txs.set(hash, {
          tx: { ...common, hash, nonce: hex(st.nonce), gas: '0x2625a0', gasPrice: hex(1_000_000_014), input: '0x60806040', value: '0x0',
            chainId: hex(chainId), v: hex(chainId * 2 + 35), r: '0x' + '11'.repeat(32), s: '0x' + '22'.repeat(32) },
          receipt: { ...common, transactionHash: hash, contractAddress: lc(created), status: '0x1', gasUsed: '0x2625a0',
            cumulativeGasUsed: '0x2625a0', effectiveGasPrice: hex(1_000_000_014), logs: [], logsBloom: '0x' + '00'.repeat(256) },
        });
        st.code.add(lc(created));
        st.nonce += 1;
        st.sent += 1;
        return { result: hash };
      }
      case 'eth_getTransactionByHash': return { result: st.txs.get(lc(p[0]))?.tx ?? null };
      case 'eth_getTransactionReceipt': return { result: st.txs.get(lc(p[0]))?.receipt ?? null };
      default: return { error: { code: -32601, message: `the stub does not serve ${m.method}` } };
    }
  };
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      let body;
      try { body = JSON.parse(raw); } catch { res.statusCode = 400; res.end('{}'); return; }
      const one = (m) => ({ jsonrpc: '2.0', id: m.id, ...answer(m) });
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(Array.isArray(body) ? body.map(one) : one(body)));
    });
  });
  return new Promise((ok, ko) => {
    server.on('error', ko);
    server.listen(0, '127.0.0.1', () => ok({
      st, url: `http://127.0.0.1:${server.address().port}/v2/${SECRET}`,
      close: () => new Promise((done) => { server.closeAllConnections?.(); server.close(done); }),
    }));
  });
}

// ---------------------------------------------------------------------------------------------------------------
// forge: a fake, first on PATH, at <home>/.foundry/bin/forge.

const FAKE_FORGE = (dir) => `#!${process.execPath}
// The fake forge of the seam witness: prints what forge prints for a one-CREATE script; with --broadcast, sends one
// transaction to the RPC it is handed (FOUNDRY_ETH_RPC_URL) and writes forge's broadcast file in its working folder.
const fs = require('fs'); const path = require('path');
const cfg = JSON.parse(fs.readFileSync(path.join(${JSON.stringify(dir)}, 'config.json'), 'utf8'));
const argv = process.argv.slice(2);
const out = (s) => process.stdout.write(s + '\\n');
const rpc = async (method, params) => {
  const r = await fetch(process.env.FOUNDRY_ETH_RPC_URL, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  return (await r.json()).result;
};
async function main() {
  if (argv[0] !== 'script') { out('forge Version: 1.8.5-fixture'); return 0; }
  const broadcast = argv.includes('--broadcast');
  const sender = argv[argv.indexOf('--sender') + 1];
  out('No files changed, compilation skipped');
  out('Script ran successfully.');
  out('');
  out('== Logs ==');
  out('  POSE ' + cfg.pose + '=' + cfg.created);
  out('');
  out('## Setting up 1 EVM.');
  out('');
  out('==========================');
  out('');
  out('Chain ' + cfg.chain);
  out('');
  out('Estimated gas price: 1.000000014 gwei');
  out('');
  out('Estimated total gas used for script: 2500000');
  out('');
  out('Estimated amount required: ' + cfg.estimated + ' ETH');
  out('');
  out('==========================');
  if (!broadcast) {
    out('');
    out('SIMULATION COMPLETE. To broadcast these transactions, add --broadcast and wallet configuration(s) to the previous command. See forge script --help for more.');
    return cfg.exit;
  }
  const hash = await rpc('eth_sendRawTransaction', ['0x02f8b1' + '00'.repeat(64)]);
  const tx = await rpc('eth_getTransactionByHash', [hash]);
  const receipt = await rpc('eth_getTransactionReceipt', [hash]);
  out('');
  out('##### sepolia');
  out('\\u2705  [Success] Hash: ' + hash);
  out('Contract Address: ' + cfg.created);
  out('Block: ' + Number(BigInt(receipt.blockNumber)));
  out('Paid: 0.002500000035 ETH (2500000 gas * 1.000000014 gwei)');
  out('');
  out('\\u2705 Sequence #1 on sepolia | Total Paid: 0.002500000035 ETH (2500000 gas * avg 1.000000014 gwei)');
  out('');
  out('==========================');
  out('');
  out('ONCHAIN EXECUTION COMPLETE & SUCCESSFUL.');
  const folder = path.join(process.cwd(), 'broadcast', cfg.scriptFile, String(cfg.chain));
  fs.mkdirSync(folder, { recursive: true });
  const timestamp = Math.floor(Date.now() / 1000);
  const doc = {
    transactions: [{ hash, transactionType: 'CREATE', contractName: cfg.contractName, contractAddress: cfg.created, function: null,
      arguments: null, transaction: { from: String(sender).toLowerCase(), gas: tx.gas, value: '0x0', input: tx.input, nonce: tx.nonce,
        chainId: tx.chainId }, additionalContracts: [], isFixedGasLimit: false }],
    receipts: [receipt], libraries: [], pending: [], returns: {}, timestamp, chain: cfg.chain, commit: null,
  };
  for (const name of [cfg.fn + '-latest.json', cfg.fn + '-' + timestamp + '.json']) fs.writeFileSync(path.join(folder, name), JSON.stringify(doc, null, 2));
  out('');
  out('Transactions saved to: ' + path.join(folder, cfg.fn + '-latest.json'));
  out('');
  out('Sensitive values saved to: ' + path.join(process.cwd(), 'cache', cfg.scriptFile, String(cfg.chain), cfg.fn + '-latest.json'));
  return cfg.exit;
}
main().then((c) => { process.exitCode = c; }, (e) => { process.stderr.write('fake forge: ' + e.message + '\\n'); process.exitCode = 1; });
`;

// ---------------------------------------------------------------------------------------------------------------
// One run of the seam: the tree, the pin written and sealed by update-tracker-set, run-step's simulation and broadcast.

function folder(p, mode = 0o700) { mkdirSync(p); chmodSync(p, mode); return p; }
const listing = (d) => (existsSync(d) ? readdirSync(d).sort() : []);

function runStep(repo, env, args) {
  return new Promise((ok) => {
    const p = spawn(process.execPath, [join(repo, 'test-layerzero', 'run-step.mjs'), ...args], { cwd: repo, env });
    let out = '', err = '';
    p.stdout.on('data', (c) => { out += c; });
    p.stderr.on('data', (c) => { err += c; });
    p.on('close', (status) => ok({ status, out, err }));
  });
}

/** The fields of a RUN-STEP line ("RUN-STEP k=v k=v ..."). */
function fieldsOf(line) {
  const o = {};
  for (const part of String(line).replace(/^RUN-STEP /, '').split(' ')) {
    const i = part.indexOf('=');
    if (i > 0) o[part.slice(0, i)] = part.slice(i + 1);
  }
  return o;
}

/** The one log a run of run-step wrote: its path, its lines, its header's fields. */
async function runLogged(x, args, label) {
  const before = listing(x.logs);
  const r = await runStep(x.repo, x.env, args);
  assert.equal(r.status, 0, `fixture: run-step ${args.join(' ')} exited ${r.status}\n${tail(r.out + r.err)}`);
  const added = listing(x.logs).filter((n) => !before.includes(n));
  assert.equal(added.length, 1, `fixture: ${label} wrote one log, found ${JSON.stringify(added)}`);
  const path = join(x.logs, added[0]);
  const lines = readFileSync(path, 'utf8').split('\n').filter((l) => l.trim() !== '');
  return { path, lines, header: fieldsOf(lines[0]) };
}

async function seamRun({ broadcast = true } = {}) {
  const apply = await api();
  const base = mkdtempSync(join(tmpdir(), 'r2b1b-seam-'));
  chmodSync(base, 0o700);
  const home = folder(join(base, 'home'));
  const bin = folder(join(folder(join(home, '.foundry')), 'bin'));
  const keys = folder(join(base, 'keys'));
  const logs = folder(join(base, 'logs'));
  const repo = folder(join(base, 'repo'));
  const stubs = [];
  const close = async () => {
    await Promise.all(stubs.map((s) => s.close()));
    spawnSync('chmod', ['-R', 'u+rwx', base]);
    rmSync(base, { recursive: true, force: true });
  };
  try {
    const signer = Wallet.createRandom();
    const keyFile = join(keys, 'signer.env');
    writeFileSync(keyFile, `# fixture\n${KEY_NAME}=${signer.privateKey}\n`);
    chmodSync(keyFile, 0o600);

    // the tree, its pin written by apply('pin') from the tree's tracker, committed, then sealed at that commit
    copyTree(repo);
    installFakeSolc(home, repo);
    const tracker = JSON.parse(readFileSync(join(repo, TRACKER_REL), 'utf8'));
    const { pin } = await apply({ step: 'pin', pin: null, tracker });
    writeFileSync(join(repo, PIN_REL), json(pin));
    git(repo, home, ['init', '-q', '--initial-branch=main']);
    noAutoMaintenance(repo, home);
    writeFileSync(join(repo, '.git', 'info', 'exclude'), 'node_modules\n**/lib/fixture-dep/\n');
    git(repo, home, ['add', '-A']);
    git(repo, home, ['commit', '-q', '--no-verify', '-m', 'fixture']);
    git(repo, home, ['remote', 'add', 'origin', 'https://github.com/Aiko-Academy/programmable-compliance.git']);
    const c0 = git(repo, home, ['rev-parse', 'HEAD']);
    const { pin: sealed } = await apply({ step: 'seal-source', pin, tracker, head: c0 });
    writeFileSync(join(repo, PIN_REL), json(sealed));
    git(repo, home, ['add', PIN_REL]);
    git(repo, home, ['commit', '-q', '--no-verify', '-m', 'seal']);
    normalize(repo);

    const pred = sealed.predecessor;
    const sepolia = await chainStub(SEPOLIA, { signer: signer.address, withCode: Object.values(pred[SEPOLIA]), underlying: pred[SEPOLIA].EURX_SEPOLIA });
    stubs.push(sepolia);
    const arbitrum = await chainStub(ARBITRUM, { signer: signer.address, withCode: Object.values(pred[ARBITRUM]) });
    stubs.push(arbitrum);

    const created = getCreateAddress({ from: signer.address, nonce: NONCE });
    writeFileSync(join(bin, 'forge'), FAKE_FORGE(bin));
    chmodSync(join(bin, 'forge'), 0o755);
    writeFileSync(join(bin, 'config.json'), JSON.stringify({ pose: 'WRAP_SRC', created, chain: SEPOLIA, estimated: '0.25', exit: 0,
      scriptFile: 'RedeploySource.s.sol', fn: 'wrapper', contractName: 'PolicyWrapperOZ4' }));

    const env = {
      PATH: `${bin}:${process.env.PATH}`, HOME: home, ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}),
      GIT_CONFIG_NOSYSTEM: '1', ENV_FILE: keyFile, PC_STEP_LOG_DIR: logs,
      [`PC_RPC_${SEPOLIA}`]: sepolia.url, [`PC_RPC_${ARBITRUM}`]: arbitrum.url,
    };
    const x = { base, home, bin, logs, repo, env, signer, created, sepolia, arbitrum, pin: sealed, tracker, close };
    x.sim = await runLogged(x, [STEP, '--key', KEY_NAME], 'the simulation');
    if (broadcast) {
      x.broadcast = await runLogged(x, [STEP, '--key', KEY_NAME, '--broadcast'], 'the broadcast');
      assert.equal(sepolia.st.sent, 1, 'fixture: forge sent one transaction during the broadcast');
      x.hash = [...sepolia.st.txs.keys()][0];
    }
    return x;
  } catch (e) {
    await close();
    throw e;
  }
}

/** The fixture's own premises about run-step's log: the header, forge= under the fixture's HOME, the exit line, the
 *  footer last with the header's token. If run-step changes its log, this says so before the reader is blamed. */
function assertRunStepForm(log, mode, x) {
  assert.ok(log.lines[0].startsWith(`RUN-STEP step=${STEP} `), `fixture: the log opens with run-step's header: ${log.lines[0]}`);
  const h = log.header;
  assert.equal(h.mode, mode, 'fixture: the header mode');
  assert.match(h.token ?? '', /^[0-9a-f]{32}$/, 'fixture: the header carries the run token');
  assert.ok(decodeURI(h.forge ?? '').startsWith(realpathSync(x.home) + '/'), `fixture: forge= is a path under the fixture's HOME: ${h.forge}`);
  const runStepLines = log.lines.filter((l) => l.startsWith('RUN-STEP '));
  assert.equal(runStepLines.length, 3, `fixture: header, exit line, footer: ${JSON.stringify(runStepLines)}`);
  assert.equal(log.lines.at(-2), `RUN-STEP exit=0 token=${h.token}`, 'fixture: the exit line before the footer');
  const f = fieldsOf(log.lines.at(-1));
  assert.ok(log.lines.at(-1).startsWith('RUN-STEP exit=0 nonce_after='), `fixture: the footer is last: ${log.lines.at(-1)}`);
  assert.equal(f.token, h.token, 'fixture: the footer carries the header\'s token');
  return f;
}

/** What the reader must never copy: forge= (a path under the HOME), files=, env=, token=, and the home folders. */
function unrecorded(log, x) {
  const h = log.header;
  const values = [h.forge, decodeURI(h.forge), h.files, h.env, h.token, x.home, realpathSync(x.home)];
  if (homedir().length > 1) values.push(homedir());
  return values.filter(Boolean);
}
function assertNoneIn(text, values, what) {
  const t = lc(text);
  for (const v of values) assert.ok(!t.includes(lc(v)), `${what} carries ${v}, a header field or a home folder the reader never records`);
}

// ---------------------------------------------------------------------------------------------------------------

test('seam: apply() records the successor from the broadcast log run-step wrote (twelve header fields, forge\'s output, the exit line, the footer with the run token)', async () => {
  const apply = await api();
  const x = await seamRun();
  try {
    const f = assertRunStepForm(x.broadcast, 'broadcast', x);
    assert.equal(f.nonce_after, String(NONCE + 1), 'fixture: the footer reads the nonce after the CREATE');
    const forgeFile = JSON.parse(readFileSync(join(x.repo, BROADCAST_REL), 'utf8'));
    let result, error;
    try {
      result = await apply({ step: STEP, pin: x.pin, tracker: x.tracker, log: x.broadcast.path, logDir: x.logs, broadcast: forgeFile,
        rpc: { [SEPOLIA]: x.sepolia.url, [ARBITRUM]: x.arbitrum.url } });
    } catch (e) { error = e; }
    assert.equal(error, undefined, `apply() accepts the broadcast log run-step wrote (refused: ${error?.message})`);
    assert.equal(lc(result.pin.successor[SEPOLIA].WRAP_SRC), lc(x.created), 'the successor in the pin is the CREATE of the run');
    assert.equal(lc(result.tracker.source.contracts.wEURX_PolicyWrapper), lc(x.created), 'the successor in the tracker');
    const g = result.tracker.generations.at(-1);
    assert.equal(g.step, STEP, 'the generation entry names the step');
    assert.equal(getAddress(g.signer), x.signer.address, 'the generation entry names the signer of the log');
    assert.ok(lc(JSON.stringify(g.txs)).includes(lc(x.hash)), 'the entry carries the transaction forge sent, confirmed on chain');
    const values = unrecorded(x.broadcast, x);
    assertNoneIn(JSON.stringify({ pin: x.pin, tracker: x.tracker }), values, 'control: the pin and tracker given');
    assertNoneIn(JSON.stringify(result.pin), values, 'the pin returned');
    assertNoneIn(JSON.stringify(result.tracker), values, 'the tracker returned');
  } finally { await x.close(); }
});

test('seam: the simulation log run-step wrote is refused as a simulation, never for its form', async () => {
  const apply = await api();
  const x = await seamRun({ broadcast: false });
  try {
    assertRunStepForm(x.sim, 'sim', x);
    let error;
    try {
      await apply({ step: STEP, pin: x.pin, tracker: x.tracker, log: x.sim.path, logDir: x.logs, broadcast: { transactions: [] },
        rpc: { [SEPOLIA]: x.sepolia.url, [ARBITRUM]: x.arbitrum.url } });
    } catch (e) { error = e; }
    assert.ok(error instanceof Error, 'the simulation log is refused');
    assert.ok(![TypeError, ReferenceError, SyntaxError, RangeError].some((C) => error instanceof C), `a refusal, not a crash: ${error.message}`);
    assert.match(error.message, /\bsim\b|simulation|broadcast/i, 'the reason is that the log is a simulation\'s: its header was read');
  } finally { await x.close(); }
});

test('seam: the command line records the successor from run-step\'s broadcast log and forge\'s own broadcast file; the files written hold neither forge= nor a home folder', async () => {
  const x = await seamRun();
  try {
    assertRunStepForm(x.broadcast, 'broadcast', x);
    const read = () => ({ t: readFileSync(join(x.repo, TRACKER_REL), 'utf8'), p: readFileSync(join(x.repo, PIN_REL), 'utf8') });
    const values = unrecorded(x.broadcast, x);
    const before = read();
    assertNoneIn(before.t + before.p, values, 'control: the tracker and pin before the command');
    const env = {
      PATH: process.env.PATH, HOME: x.home, ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}),
      PC_STEP_LOG_DIR: x.logs, [`PC_RPC_${SEPOLIA}`]: x.sepolia.url, [`PC_RPC_${ARBITRUM}`]: x.arbitrum.url,
    };
    const r = await new Promise((ok) => {
      const p = spawn(process.execPath, [join(x.repo, 'examples', 'corridor-fx', 'update-tracker-set.mjs'), STEP, x.broadcast.path, '--execute'],
        { cwd: x.repo, env, stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '', err = '';
      p.stdout.on('data', (c) => { out += c; });
      p.stderr.on('data', (c) => { err += c; });
      p.on('close', (status) => ok({ status, out, err }));
    });
    assert.equal(r.status, 0, `the command line records the step (exit ${r.status}; stderr: ${r.err.trim()})`);
    const after = read();
    assert.equal(lc(JSON.parse(after.p).successor[SEPOLIA].WRAP_SRC), lc(x.created), 'the pin written carries the successor');
    assert.equal(lc(JSON.parse(after.t).source.contracts.wEURX_PolicyWrapper), lc(x.created), 'the tracker written carries the successor');
    assert.ok(lc(after.t).includes(lc(x.hash)), 'the tracker written carries the transaction of forge\'s broadcast file');
    assertNoneIn(after.t, values, 'the tracker written');
    assertNoneIn(after.p, values, 'the pin written');
  } finally { await x.close(); }
});
