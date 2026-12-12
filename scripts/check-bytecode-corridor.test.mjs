// Witness of scripts/check-bytecode-corridor.mjs, which says whether each corridor contract on chain is the code this
// repository publishes. The chain is a stub JSON-RPC server made by the test (no network, no local chain); the
// artifacts are a fixture shaped like Foundry's output, so the test needs no build either.
// Run: node --test scripts/check-bytecode-corridor.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, chmodSync, existsSync, copyFileSync, symlinkSync, realpathSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const RACINE = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = join(RACINE, 'scripts', 'check-bytecode-corridor.mjs');
const REF = join(RACINE, 'deployments', 'corridor-reference.json');

// Runtime code: body, then a CBOR trace whose length sits in the last two bytes (as solc writes it).
const cbor = (n) => 'a2' + 'ee'.repeat(n - 1) + n.toString(16).padStart(4, '0');
const BODY_A = '6080604052' + '11'.repeat(20) + '73' + 'ab'.repeat(20) + '5b00';
const BODY_B = '6080604052' + '22'.repeat(30) + '5b00';
// An immutable of 20 bytes sits at byte 26 of BODY_A (after 5 + 20 + 1 bytes).
const IMM = { 7: [{ start: 26, length: 20 }] };

function artifacts() {
  const d = mkdtempSync(join(tmpdir(), 'corridor-witness-'));
  const put = (out, file, name, body, imm = {}) => {
    mkdirSync(join(d, out, file), { recursive: true });
    writeFileSync(join(d, out, file, `${name}.json`), JSON.stringify({ deployedBytecode: { object: '0x' + body + cbor(51), immutableReferences: imm } }));
  };
  put('out', 'A.sol', 'A', BODY_A, IMM);
  put('out', 'B.sol', 'B', BODY_B);
  // the same contract built with optimizer runs 200 lives in <out>-runs200, with other code
  put('out-runs200', 'A.sol', 'A', BODY_B);
  return d;
}

// A keyed provider carries its key in the URL path: the stub's URL does too, and no output may show it.
const SECRET = ['KEY', 'do', 'not', 'print', '0123456789'].join('');
const ADDR = (n) => '0x' + n.toString(16).padStart(40, '0');

// code per lowercased address; chainId per server.
function rpcServer(chainId, codes, { status = 200 } = {}) {
  const server = createServer((req, res) => {
    if (status !== 200) { res.statusCode = status; res.end('{}'); req.resume(); return; }
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const body = JSON.parse(raw);
      const one = (m) => {
        if (m.method === 'eth_chainId') return { jsonrpc: '2.0', id: m.id, result: '0x' + chainId.toString(16) };
        if (m.method === 'eth_blockNumber') return { jsonrpc: '2.0', id: m.id, result: '0x10' };
        if (m.method === 'eth_getCode') return { jsonrpc: '2.0', id: m.id, result: codes[m.params[0].toLowerCase()] ?? '0x' };
        return { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'no' } };
      };
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(Array.isArray(body) ? body.map(one) : one(body)));
    });
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok({ server, url: `http://127.0.0.1:${server.address().port}/v2/${SECRET}` })));
}

function run(args, env) {
  return new Promise((ok) => {
    const p = spawn(process.execPath, [SCRIPT, ...args], { cwd: RACINE, env: { ...process.env, ...env } });
    let out = '', err = '';
    p.stdout.on('data', (c) => { out += c; });
    p.stderr.on('data', (c) => { err += c; });
    p.on('close', (status) => ok({ status, out, err }));
  });
}

async function scenario(entries, codes1, codes2, chain2 = 421614, opts = {}) {
  const d = artifacts();
  const ref = join(d, 'ref.json');
  writeFileSync(ref, JSON.stringify({ entries }));
  const s1 = await rpcServer(11155111, codes1, opts);
  const s2 = await rpcServer(chain2, codes2, opts);
  try {
    return await run(['--reference', ref, '--out', join(d, 'out'), '--no-build'], { PC_RPC_11155111: s1.url, PC_RPC_421614: s2.url });
  } finally { s1.server.close(); s2.server.close(); rmSync(d, { recursive: true, force: true }); }
}

// BODY_A as deployed: another value in the immutable slot, another metadata trace of another length.
const onchainA = (immHex) => '0x' + BODY_A.slice(0, 52) + immHex + BODY_A.slice(52 + 40) + cbor(43).replace(/ee/g, 'dd');

test('a deployed contract equal to its artifact passes, metadata and immutables aside', async () => {
  const r = await scenario([{ kind: 'reused', chain: 11155111, name: 'a', address: ADDR(1), artifact: 'A.sol:A' }],
    { [ADDR(1)]: onchainA('cd'.repeat(20)) }, {});
  assert.equal(r.status, 0, r.out + r.err);
  assert.match(r.out, /OK .*a .*0x0+1/);
});

test('a deployed contract whose code differs fails, and so does an address without code', async () => {
  const r = await scenario([
    { kind: 'reused', chain: 11155111, name: 'a', address: ADDR(1), artifact: 'A.sol:A' },
    { kind: 'reused', chain: 421614, name: 'b', address: ADDR(2), artifact: 'B.sol:B' },
  ], { [ADDR(1)]: '0x' + BODY_B + cbor(51) }, {});
  assert.equal(r.status, 1);
  assert.match(r.out, /KO .*a /);
  assert.match(r.out, /KO .*b .*no code/);
});

test('a code that differs only outside the immutable slot is not hidden by the mask', async () => {
  const tampered = onchainA('cd'.repeat(20)).replace('5b00a2', '5b01a2');
  const r = await scenario([{ kind: 'reused', chain: 11155111, name: 'a', address: ADDR(1), artifact: 'A.sol:A' }],
    { [ADDR(1)]: tampered }, {});
  assert.equal(r.status, 1, r.out + r.err);
});

test('a control must differ: a control that matches fails the witness', async () => {
  const pass = await scenario([{ kind: 'control-differs', chain: 11155111, name: 'old', address: ADDR(1), artifact: 'A.sol:A' }],
    { [ADDR(1)]: '0x' + BODY_B + cbor(51) }, {});
  assert.equal(pass.status, 0, pass.out + pass.err);
  assert.match(pass.out, /OK .*old .*differs, as it must/);
  const fail = await scenario([{ kind: 'control-differs', chain: 11155111, name: 'old', address: ADDR(1), artifact: 'A.sol:A' }],
    { [ADDR(1)]: onchainA('00'.repeat(20)) }, {});
  assert.equal(fail.status, 1);
});

test('a target of the new generation without an address yet is reported and fails', async () => {
  const r = await scenario([
    { kind: 'reused', chain: 11155111, name: 'a', address: ADDR(1), artifact: 'A.sol:A' },
    { kind: 'target', chain: 421614, name: 'new-wrapper', address: null, artifact: 'B.sol:B' },
  ], { [ADDR(1)]: onchainA('cd'.repeat(20)) }, {});
  assert.equal(r.status, 1);
  assert.match(r.out, /KO .*new-wrapper .*not deployed yet/);
  assert.match(r.out, /1 identical, 1 different/);
});

test('an RPC that answers for another chain is refused before any comparison', async () => {
  const r = await scenario([{ kind: 'reused', chain: 421614, name: 'b', address: ADDR(2), artifact: 'B.sol:B' }],
    {}, { [ADDR(2)]: '0x' + BODY_B + cbor(51) }, 1);
  assert.equal(r.status, 2);
  assert.match(r.err, /chain/);
});

test('an unknown artifact or kind is a reference error, not a pass', async () => {
  const r1 = await scenario([{ kind: 'reused', chain: 11155111, name: 'a', address: ADDR(1), artifact: 'Nope.sol:Nope' }], {}, {});
  assert.equal(r1.status, 2);
  const r2 = await scenario([{ kind: 'maybe', chain: 11155111, name: 'a', address: ADDR(1), artifact: 'A.sol:A' }], {}, {});
  assert.equal(r2.status, 2);
});

test('the repository reference names every corridor contract in use, reused or redeployed', () => {
  const ref = JSON.parse(readFileSync(REF, 'utf8'));
  const by = (k) => ref.entries.filter((e) => e.kind === k);
  // The contracts the new generation reuses (equal to the published source, measured 2026-12-11).
  const reused = by('reused').map((e) => `${e.chain}:${e.name}`).sort();
  for (const n of ['AtelierIds', 'AtelierCreds', 'ERC20TransferExtractor', 'AtelierPolicyManager', 'AtelierRequiredChecksPolicy',
    'AtelierEnvelopeBindingPolicy', 'TestAttestationValidatorPolicy', 'TestSeal', 'AtelierZkSanctionsWrapperPolicy']) {
    assert.ok(reused.includes(`11155111:${n}`) && reused.includes(`421614:${n}`), `${n} reused on both chains`);
  }
  assert.ok(reused.includes('11155111:EURX_TokenRep'));
  for (const n of ['EURX_reception_TokenRep', 'SGDX_delivery_TokenRep', 'USDX_pivot_TokenRep']) assert.ok(reused.includes(`421614:${n}`));
  // The sanctions registries, verifier adapters and verifiers the wrapper policies read (measured equal 2026-12-11).
  for (const n of ['SanctionsRootRegistry', 'GnarkSanctionsAdapter', 'SanctionsNonMembershipVerifier']) {
    for (const c of [11155111, 421614]) {
      const e = by('reused').find((x) => x.chain === c && x.name === n);
      assert.ok(e, `${n} reused on ${c}`);
      assert.equal(e.optimizer_runs, undefined, `${n} is built with the profile's own setting`);
      assert.equal(e.artifact, `${n}.sol:${n}`);
    }
  }
  // The sanctions policy was built with optimizer runs 200: the reference says so, per entry.
  for (const e of by('reused').filter((x) => x.name === 'AtelierZkSanctionsWrapperPolicy')) assert.equal(e.optimizer_runs, 200);
  // What the new generation deploys: three wrappers, two adapters, the return receiver, the composer, the mirror gate
  // and two vLEI policies.
  const targets = by('target').map((e) => `${e.chain}:${e.artifact}`);
  const count = (a) => targets.filter((t) => t.endsWith(a)).length;
  assert.equal(count('PolicyWrapperOZ4.sol:PolicyWrapperOZ4'), 3);
  assert.equal(count('ComplianceOFTAdapter.sol:ComplianceOFTAdapter'), 2);
  assert.equal(count('ReturnReceiver.sol:ReturnReceiver'), 1);
  assert.equal(count('ArrivalComposerFX.sol:ArrivalComposerFX'), 1);
  assert.equal(count('BeneficiaryMirrorGate.sol:BeneficiaryMirrorGate'), 1);
  assert.equal(count('VleiAttestationPolicy.sol:VleiAttestationPolicy'), 2);
  // The controls: the wrappers in service are NOT the published wrapper source (they lag it, measured 2026-12-11).
  assert.ok(by('control-differs').filter((e) => e.artifact === 'PolicyWrapperOZ4.sol:PolicyWrapperOZ4').length === 3);
  for (const e of ref.entries) if (e.address !== null) assert.match(e.address, /^0x[0-9a-fA-F]{40}$/);
});

test('an RPC error names the endpoint by its host only, never its path (a key sits there)', async () => {
  const r = await scenario([{ kind: 'reused', chain: 11155111, name: 'a', address: ADDR(1), artifact: 'A.sol:A' }], {}, {}, 421614, { status: 429 });
  assert.equal(r.status, 2);
  assert.match(r.err, /127\.0\.0\.1/);
  assert.ok(!(r.out + r.err).includes(SECRET), 'the key in the URL path was printed');
  const m = await scenario([{ kind: 'reused', chain: 421614, name: 'b', address: ADDR(2), artifact: 'B.sol:B' }], {}, {}, 1);
  assert.equal(m.status, 2);
  assert.ok(!(m.out + m.err).includes(SECRET), 'the key was printed on a chain mismatch');
});

test('each chain line names the endpoint that vouched for it (host only)', async () => {
  const r = await scenario([{ kind: 'reused', chain: 11155111, name: 'a', address: ADDR(1), artifact: 'A.sol:A' }],
    { [ADDR(1)]: onchainA('cd'.repeat(20)) }, {});
  assert.equal(r.status, 0, r.out + r.err);
  assert.match(r.out, /chain 11155111: block \d+.*127\.0\.0\.1/);
  assert.ok(!r.out.includes(SECRET));
});

test('a control at an address without code proves nothing and fails', async () => {
  const r = await scenario([{ kind: 'control-differs', chain: 11155111, name: 'old', address: ADDR(1), artifact: 'A.sol:A' }], {}, {});
  assert.equal(r.status, 1);
  assert.match(r.out, /KO .*old .*no code/);
});

test('an entry built with other optimizer runs is read from its own build folder', async () => {
  const r = await scenario([{ kind: 'reused', chain: 11155111, name: 'a200', address: ADDR(1), artifact: 'A.sol:A', optimizer_runs: 200 }],
    { [ADDR(1)]: '0x' + BODY_B + cbor(43) }, {});
  assert.equal(r.status, 0, r.out + r.err);
  const wrong = await scenario([{ kind: 'reused', chain: 11155111, name: 'a200', address: ADDR(1), artifact: 'A.sol:A', optimizer_runs: 200 }],
    { [ADDR(1)]: onchainA('cd'.repeat(20)) }, {});
  assert.equal(wrong.status, 1);
});

// The build first checks the pinned dependencies (scripts/fetch-corridor-deps.mjs --check), so this case needs them
// fetched in the repository root; without them it is skipped and says why.
const DEPS_PRESENT = spawnSync(process.execPath, [join(RACINE, 'scripts', 'fetch-corridor-deps.mjs'), '--check'], { cwd: RACINE }).status === 0;
test('the build ignores the caller\'s FOUNDRY_ settings and says which it ignored',
  { skip: !DEPS_PRESENT && 'the corridor dependencies are not fetched: run node scripts/fetch-corridor-deps.mjs first' }, () => {
  const d = mkdtempSync(join(tmpdir(), 'corridor-build-'));
  try {
    const bin = join(d, 'bin');
    mkdirSync(bin);
    const log = join(d, 'forge-env.log');
    // a stand-in forge records the FOUNDRY_ variables it receives and builds nothing
    writeFileSync(join(bin, 'forge'), `#!/bin/sh\nenv | grep '^FOUNDRY_' | sort >> "${log}"\necho --- >> "${log}"\nexit 0\n`);
    chmodSync(join(bin, 'forge'), 0o755);
    const ref = join(d, 'ref.json');
    writeFileSync(ref, JSON.stringify({ entries: [{ kind: 'reused', chain: 11155111, name: 'a', address: ADDR(1), artifact: 'A.sol:A' }] }));
    const r = spawnSync(process.execPath, [SCRIPT, '--reference', ref, '--out', join(d, 'out')], {
      cwd: RACINE, encoding: 'utf8',
      env: { ...process.env, HOME: d, PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin`, FOUNDRY_REMAPPINGS: 'x/=y/', FOUNDRY_OPTIMIZER_RUNS: '1', FOUNDRY_PROFILE: 'default' },
    });
    const seen = readFileSync(log, 'utf8');
    assert.match(seen, /FOUNDRY_PROFILE=lz/);
    assert.ok(!/FOUNDRY_REMAPPINGS/.test(seen), 'a caller remapping reached the build');
    assert.ok(!/FOUNDRY_OPTIMIZER_RUNS=1\b/.test(seen), 'the caller optimizer setting reached the build');
    assert.match(r.stdout + r.stderr, /FOUNDRY_REMAPPINGS/);
    assert.match(r.stdout + r.stderr, /FOUNDRY_OPTIMIZER_RUNS/);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('an RPC value without a scheme is never printed either', async () => {
  const d = artifacts();
  try {
    const ref = join(d, 'ref.json');
    writeFileSync(ref, JSON.stringify({ entries: [{ kind: 'reused', chain: 11155111, name: 'a', address: ADDR(1), artifact: 'A.sol:A' }] }));
    const r = await run(['--reference', ref, '--out', join(d, 'out'), '--no-build'], { PC_RPC_11155111: `rpc.example.invalid/v2/${SECRET}` });
    assert.equal(r.status, 2);
    assert.ok(!(r.out + r.err).includes(SECRET), 'a scheme-less RPC value was printed');
  } finally { rmSync(d, { recursive: true, force: true }); }
});

// R2b-3 round 2 (F1, F1b): forge loads <root>/.env (its FOUNDRY_ and DAPP_ values reach the configuration, measured on
// forge 1.8.5) and merges $HOME/.foundry/foundry.toml into every project's configuration: the build refuses both before
// forge runs, and drops the caller's DAPP_ variables as it drops the FOUNDRY_ ones. The script runs from a copy in a
// tree of its own (its root is its parent folder), with a pinned dependency of its own so that
// fetch-corridor-deps --check passes offline, and a stand-in forge first on PATH that records its FOUNDRY_ and DAPP_
// variables and builds nothing.
const sha256 = (s) => createHash('sha256').update(s).digest('hex');
function ownTree() {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), 'corridor-tree-')));
  chmodSync(d, 0o700);
  mkdirSync(join(d, 'scripts'));
  for (const f of ['check-bytecode-corridor.mjs', 'fetch-corridor-deps.mjs']) copyFileSync(join(RACINE, 'scripts', f), join(d, 'scripts', f));
  // R2b-2h: both scripts name an unknown argument through examples/corridor-fx/shown.mjs, so the tree carries it too
  mkdirSync(join(d, 'examples', 'corridor-fx'), { recursive: true });
  copyFileSync(join(RACINE, 'examples', 'corridor-fx', 'shown.mjs'), join(d, 'examples', 'corridor-fx', 'shown.mjs'));
  // the digest follows the formula scripts/corridor-deps.json states: sha256 of the sorted lines "F <path> <sha256>"
  const content = 'a pinned dependency of the fixture\n';
  const tree = sha256(`F README.txt ${sha256(content)}`);
  const pinSha = sha256('fixture tarball');
  mkdirSync(join(d, 'lib', 'fixture-dep'), { recursive: true });
  writeFileSync(join(d, 'lib', 'fixture-dep', 'README.txt'), content);
  writeFileSync(join(d, 'lib', 'fixture-dep', '.pin.json'), JSON.stringify({ name: 'fixture-dep', sha256: pinSha, tree }));
  writeFileSync(join(d, 'scripts', 'corridor-deps.json'), JSON.stringify({
    dependencies: [{ name: 'fixture-dep', kind: 'npm', url: 'https://registry.example.invalid/fixture-dep.tgz', sha256: pinSha, tree, dest: 'lib/fixture-dep' }],
  }));
  const home = join(d, 'home');
  mkdirSync(home);
  const bin = join(d, 'bin');
  mkdirSync(bin);
  const log = join(d, 'forge-env.log');
  writeFileSync(join(bin, 'forge'), `#!/bin/sh\nenv | grep -E '^(FOUNDRY_|DAPP_)' | sort >> "${log}"\necho --- >> "${log}"\nexit 0\n`);
  chmodSync(join(bin, 'forge'), 0o755);
  const ref = join(d, 'ref.json');
  writeFileSync(ref, JSON.stringify({ entries: [{ kind: 'reused', chain: 11155111, name: 'a', address: ADDR(1), artifact: 'A.sol:A' }] }));
  return {
    d, home, log,
    run: (env = {}) => {
      rmSync(log, { force: true });
      return spawnSync(process.execPath, [join(d, 'scripts', 'check-bytecode-corridor.mjs'), '--reference', ref, '--out', join(d, 'out')], {
        cwd: d, encoding: 'utf8',
        env: { PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin`, HOME: home, ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}), ...env },
      });
    },
    forgeRan: () => existsSync(log),
    cleanup: () => rmSync(d, { recursive: true, force: true }),
  };
}

test('the build refuses a .env in its tree, whatever its type, before forge runs (F1)', () => {
  const t = ownTree();
  try {
    const control = t.run();
    assert.ok(t.forgeRan(), `fixture: without a .env the stand-in forge did not run, so the cases prove nothing: ${control.stdout}${control.stderr}`);
    const dotEnv = join(t.d, '.env');
    const target = join(t.d, 'elsewhere.env');
    writeFileSync(target, 'FOUNDRY_OPTIMIZER_RUNS=7\n');
    const kinds = [
      ['a regular .env', () => writeFileSync(dotEnv, 'DAPP_OPTIMIZER_RUNS=9\n')],
      ['a .env that is a link to a file', () => symlinkSync(target, dotEnv)],
      ['a .env that is a dangling link', () => symlinkSync(join(t.d, 'no-such-file'), dotEnv)],
      ['a .env that is a folder', () => mkdirSync(dotEnv)],
    ];
    for (const [label, make] of kinds) {
      make();
      const r = t.run();
      assert.ok(!t.forgeRan(), `${label}: forge ran with a .env in its tree`);
      assert.equal(r.status, 2, `${label}: exit ${r.status}\n${r.stdout}${r.stderr}`);
      assert.match(r.stderr, /\.env/, `${label}: the refusal does not name .env: ${r.stderr}`);
      rmSync(dotEnv, { recursive: true, force: true });
    }
  } finally { t.cleanup(); }
});

test('the build refuses a global foundry.toml in HOME, whatever its type, before forge runs (F1b)', () => {
  const t = ownTree();
  try {
    mkdirSync(join(t.home, '.foundry'));
    const control = t.run();
    assert.ok(t.forgeRan(), `fixture: without a global foundry.toml the stand-in forge did not run, so the cases prove nothing: ${control.stdout}${control.stderr}`);
    const toml = join(t.home, '.foundry', 'foundry.toml');
    const target = join(t.d, 'global.toml');
    writeFileSync(target, '[profile.lz]\noptimizer_runs = 7\n');
    const kinds = [
      ['a regular foundry.toml', () => writeFileSync(toml, '[profile.lz]\noptimizer_runs = 7\n')],
      ['a foundry.toml that is a link to a file', () => symlinkSync(target, toml)],
      ['a foundry.toml that is a dangling link', () => symlinkSync(join(t.d, 'no-such.toml'), toml)],
      ['a foundry.toml that is a folder', () => mkdirSync(toml)],
    ];
    for (const [label, make] of kinds) {
      make();
      const r = t.run();
      assert.ok(!t.forgeRan(), `HOME holds ${label}: forge ran`);
      assert.equal(r.status, 2, `HOME holds ${label}: exit ${r.status}\n${r.stdout}${r.stderr}`);
      assert.match(r.stderr, /foundry\.toml/, `HOME holds ${label}: the refusal does not name foundry.toml: ${r.stderr}`);
      rmSync(toml, { recursive: true, force: true });
    }
  } finally { t.cleanup(); }
});

test("the build drops the caller's DAPP_ settings as it drops the FOUNDRY_ ones, and names them (F1)", () => {
  const t = ownTree();
  try {
    const r = t.run({ DAPP_OPTIMIZER_RUNS: '9', DAPP_REMAPPINGS: 'x/=y/', FOUNDRY_OPTIMIZER_RUNS: '1' });
    assert.ok(t.forgeRan(), `fixture: the stand-in forge did not run: ${r.stdout}${r.stderr}`);
    const seen = readFileSync(t.log, 'utf8');
    assert.match(seen, /FOUNDRY_PROFILE=lz/);
    assert.ok(!/^DAPP_/m.test(seen), `a DAPP_ setting of the caller reached the build: ${seen}`);
    assert.ok(!/FOUNDRY_OPTIMIZER_RUNS=1\b/.test(seen), 'the caller optimizer setting reached the build');
    assert.match(r.stdout + r.stderr, /DAPP_OPTIMIZER_RUNS/, 'DAPP_OPTIMIZER_RUNS was dropped without being named');
    assert.match(r.stdout + r.stderr, /DAPP_REMAPPINGS/, 'DAPP_REMAPPINGS was dropped without being named');
  } finally { t.cleanup(); }
});

// R2b-2h, lead's ruling 7 (code review f250f574): an unknown argument was printed whole ("unknown argument: <a>"), so a
// key typed by mistake, or expanded by the shell from a variable, reached stderr and from there a log. It is named
// through shown() of examples/corridor-fx/shown.mjs: whole only when it has the shape of a name, withheld otherwise, an
// empty argument as "". The secrets are drawn at run time; for a hex value no run of 16 of its digits may be shown, for
// any other value no window of 12 of its characters. parseArgs refuses before anything is built or read.
const loadingShown = import('../examples/corridor-fx/shown.mjs');
const LETTERS = 'abcdefghijklmnopqrstuvwxyz';
const CAPITALS = LETTERS.toUpperCase();
const draw = (alphabet, n) => Array.from(randomBytes(n), (b) => alphabet[b % alphabet.length]).join('');
const noHexRun = (f) => { for (;;) { const v = f(); if (!/[0-9a-fA-F]{16}/.test(v)) return v; } };
const lowerUuid = () => {
  for (;;) {
    const h = randomBytes(16).toString('hex');
    const u = `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
    if (/^[a-f]/.test(u)) return u;
  }
};
// [what, draw returning [the argument, the value it must not show]]
const UNKNOWN_SECRETS = [
  ['an upper-case API key typed bare', () => { const k = noHexRun(() => draw(CAPITALS, 1) + draw(CAPITALS + '0123456789', 39)); return [k, k]; }],
  ['an upper-case API key after --', () => { const k = noHexRun(() => draw(CAPITALS, 1) + draw(CAPITALS + '0123456789', 39)); return [`--${k}`, k]; }],
  ['0x and 64 hex digits', () => { const k = `0x${randomBytes(32).toString('hex')}`; return [k, k]; }],
  ['a padded base64 after --', () => { const k = noHexRun(() => randomBytes(32).toString('base64')); return [`--${k}`, k]; }],
  ['a keyed URL given as --rpc-url=<url>', () => {
    const k = noHexRun(() => draw(LETTERS + CAPITALS + '0123456789', 32));
    return [`--rpc-url=https://${draw(LETTERS, 8)}.example.invalid/v2/${k}`, k];
  }],
  ['a twelve-word mnemonic joined by hyphens after --', () => { const k = Array.from({ length: 12 }, () => draw(LETTERS, 5)).join('-'); return [`--${k}`, k]; }],
  ['a lower-case UUID key starting with a letter', () => { const k = lowerUuid(); return [k, k]; }],
];
const isHexValue = (v) => /^(0x)?[0-9a-fA-F]+$/.test(v);
/** The parts of `value` that `text` shows: runs of 16 of its hex digits for a hex value, else windows of 12 characters. */
function partsOf(text, value) {
  if (isHexValue(value)) {
    const d = value.replace(/^0x/, '').toLowerCase();
    return Array.from({ length: d.length - 15 }, (_, i) => d.slice(i, i + 16)).filter((w) => text.toLowerCase().includes(w));
  }
  return Array.from({ length: value.length - 11 }, (_, i) => value.slice(i, i + 12)).filter((w) => text.includes(w));
}
const veiled = (text, value) => [value, ...partsOf(text, value)].reduce((t, w) => t.split(w).join('<part of the value>'), text);

test('an unknown argument is named through shown() (R2b-2h): a key typed or expanded by mistake (an upper-case API key, 0x and 64 hex digits, a padded base64, a keyed URL after --rpc-url=, a mnemonic, a lower-case UUID key), alone or after --no-build, is refused, exit 2, without showing it, "withheld" said; --bogus is still named whole', async () => {
  const { shown } = await loadingShown;
  for (const [what, drawArg] of UNKNOWN_SECRETS) {
    for (const [where, argsOf] of [['alone', (a) => [a]], ['after --no-build', (a) => ['--no-build', a]]]) {
      const [arg, value] = drawArg();
      const r = await run(argsOf(arg));
      const out = `${r.out}${r.err}`;
      assert.equal(r.status, 2, `${what}, ${where}: exit 2 (stderr: ${veiled(r.err, value)})`);
      assert.match(r.err, /unknown argument/, `${what}, ${where}: the refusal says the argument is unknown (stderr: ${veiled(r.err, value)})`);
      const parts = partsOf(out, value);
      assert.equal(parts.length, 0, `${what}, ${where}: stdout or stderr shows ${parts.length} part(s) of it: ${veiled(out, value)}`);
      assert.match(r.err, /withheld/i, `${what}, ${where}: the refusal says what it withholds (stderr: ${veiled(r.err, value)})`);
      assert.ok(r.err.includes(shown(arg)), `${what}, ${where}: the refusal carries shown()'s text ${veiled(shown(arg), value)} (stderr: ${veiled(r.err, value)})`);
    }
  }
  const bogus = await run(['--bogus']);
  assert.equal(bogus.status, 2, `control: --bogus, exit 2 (stderr: ${bogus.err})`);
  assert.ok(bogus.err.includes('--bogus'), `control: --bogus is named whole (stderr: ${bogus.err})`);
});

test('an empty argument is named as "" (R2b-2h, ruling 4): exit 2, "unknown argument" and "" said, nothing withheld', async () => {
  for (const args of [[''], ['--no-build', '']]) {
    const r = await run(args);
    assert.equal(r.status, 2, `${JSON.stringify(args)}: exit 2 (stderr: ${r.err})`);
    assert.match(r.err, /unknown argument/, `${JSON.stringify(args)}: the refusal says the argument is unknown (stderr: ${r.err})`);
    assert.ok(r.err.includes('""'), `${JSON.stringify(args)}: the empty argument is named as "" (stderr: ${r.err})`);
    assert.doesNotMatch(r.err, /withheld/i, `${JSON.stringify(args)}: nothing is withheld from an empty argument (stderr: ${r.err})`);
  }
});
