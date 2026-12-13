#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0
// Witness that the corridor contracts on Sepolia and Arbitrum Sepolia are the code this repository publishes in
// test-layerzero/. It builds that code under the `lz` profile (with the pinned third-party code fetched by
// scripts/fetch-corridor-deps.mjs), reads each address of deployments/corridor-reference.json on its chain, and
// compares the runtime code with the artifact, the CBOR metadata trace removed on both sides and the immutables
// (values written at deployment, such as an owner) masked where the compiler says they are.
//
// Each reference entry has a kind:
//   reused           a contract in service that the current generation keeps: must equal its artifact;
//   target           a contract of the current generation: must equal its artifact (no address yet: fails);
//   control-differs  a contract that must NOT equal the artifact: proves the witness can say no.
// An entry may carry optimizer_runs when it was built with another setting than the profile's (built apart).
//
//   node scripts/check-bytecode-corridor.mjs [--reference <file>] [--out <dir>] [--no-build]
//   RPCs: PC_RPC_11155111 and PC_RPC_421614, else a public endpoint. Exit 0 all as expected, 1 a difference, 2 an
//   error in the reference, the build or an RPC.
// A refusal never prints the value of --reference or --out: the reference is named through shownPath() of
// examples/corridor-fx/shown.mjs, an artifact by its reference, a failed build by its exit status, never its command
// line. --reference or --out given last, followed by another "--" argument, or given an empty value, is refused as
// needing a value. When a build runs, a --out whose last name holds a run of 16 hex digits or a character outside
// letters, digits, ".", "-" and "_" is refused before it, its value withheld: forge would make it a folder. A node's
// error text is printed through the one filter of the demo readers (scripts/demo/server-text.mjs), told both endpoints.
import { readFileSync, existsSync, lstatSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname, resolve, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { shown, shownPath } from '../examples/corridor-fx/shown.mjs';
import { textFilter } from './demo/server-text.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_RPC = {
  11155111: 'https://ethereum-sepolia-rpc.publicnode.com',
  421614: 'https://sepolia-rollup.arbitrum.io/rpc',
};
const KINDS = new Set(['reused', 'target', 'control-differs']);
const LONG_HEX = /[0-9a-fA-F]{16}/;

class Refusal extends Error {}

function parseArgs(argv) {
  const o = { reference: join(ROOT, 'deployments', 'corridor-reference.json'), out: join(ROOT, 'out-lz'), build: true };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--no-build') o.build = false;
    else if ((a === '--reference' || a === '--out') && (argv[i + 1] === undefined || argv[i + 1] === '' || argv[i + 1].startsWith('--'))) {
      throw new Refusal(`${a} needs a value: it is given last, empty or followed by another "--" argument, never taken as its value (withheld)`);
    } else if (a === '--reference') o.reference = resolve(argv[++i]);
    else if (a === '--out') o.out = resolve(argv[++i]);
    else throw new Refusal(`unknown argument: ${shown(a)}`); // a key typed by mistake must not reach a log
  }
  // forge makes --out a folder: a key typed as --out must not become a folder name
  if (o.build && (LONG_HEX.test(basename(o.out)) || !/^[A-Za-z0-9._-]+$/.test(basename(o.out)))) {
    throw new Refusal('--out is refused before the build: its last name holds a run of 16 hex digits or a character outside letters, digits, ".", "-" and "_" (withheld)');
  }
  return o;
}

// The artifacts of one optimizer setting live in their own folder: the profile's, or <out>-runs<n>.
const outFor = (out, runs) => (runs === undefined ? out : `${out}-runs${runs}`);

// The build reads only the repository's foundry.toml: a FOUNDRY_ or DAPP_ variable of the caller (a remapping, an
// optimizer setting left in the shell; forge reads both prefixes) would change what "the source" means without a word,
// so every one is dropped and named.
function buildEnv() {
  const env = {}, ignored = [];
  for (const [k, v] of Object.entries(process.env)) {
    if (k.startsWith('FOUNDRY_') || k.startsWith('DAPP_')) { if (!(k === 'FOUNDRY_PROFILE' && v === 'lz')) ignored.push(k); } else env[k] = v;
  }
  if (ignored.length) console.log(`ignored from the environment (the build takes its settings from the repository's foundry.toml, not from FOUNDRY_ or DAPP_ variables): ${ignored.sort().join(', ')}`);
  return { ...env, FOUNDRY_PROFILE: 'lz', PATH: `${process.env.HOME}/.foundry/bin:${process.env.PATH}` };
}

// Two files forge reads besides the repository's foundry.toml, refused before it runs, whatever their type (lstat: a
// link, even dangling, or a folder too): <root>/.env, whose FOUNDRY_ and DAPP_ values reach the configuration (measured
// on forge 1.8.5), and $HOME/.foundry/foundry.toml, which forge merges into every project's configuration.
function refuseForeignSettings() {
  const present = (p) => { try { lstatSync(p); return true; } catch (e) { return e.code !== 'ENOENT' && e.code !== 'ENOTDIR'; } };
  if (present(join(ROOT, '.env'))) {
    throw new Refusal('the build refuses: a .env lies at the top of the repository, and forge would load its FOUNDRY_ and DAPP_ values; move it out of the tree');
  }
  const global = join(homedir(), '.foundry', 'foundry.toml');
  if (present(global)) {
    throw new Refusal(`the build refuses: ${global} exists, and forge merges it into every project's configuration; move it away`);
  }
}

// A failed command is named by what it is and its exit status, never by its command line, which holds the --out value.
function runOrRefuse(what, file, args, options) {
  try { execFileSync(file, args, options); } catch (e) {
    const how = typeof e.status === 'number' ? `exited with status ${e.status}`
      : e.signal ? `was stopped by ${e.signal}` : `did not start (${e.code ?? 'no code'})`;
    throw new Refusal(`build failed: ${what} ${how}; fetch the dependencies first: node scripts/fetch-corridor-deps.mjs`);
  }
}

function build(out, runsSet) {
  refuseForeignSettings();
  const env = buildEnv();
  runOrRefuse('the dependency check (fetch-corridor-deps.mjs --check)', 'node', [join(ROOT, 'scripts', 'fetch-corridor-deps.mjs'), '--check'], { cwd: ROOT, stdio: 'inherit' });
  runOrRefuse('forge build', 'forge', ['build', '--silent', '--out', out], { cwd: ROOT, env, stdio: 'inherit' });
  for (const runs of runsSet) {
    runOrRefuse(`forge build with optimizer runs ${runs}`, 'forge', ['build', '--silent', '--out', outFor(out, runs), '--cache-path', `cache-lz-runs${runs}`],
      { cwd: ROOT, env: { ...env, FOUNDRY_OPTIMIZER_RUNS: String(runs) }, stdio: 'inherit' });
  }
}

// The build folder is never named: it is the --out value, or that value with -runs<n>.
function loadArtifact(dir, ref, runs) {
  const m = /^([A-Za-z0-9_.]+\.sol):([A-Za-z0-9_]+)$/.exec(ref ?? '');
  if (!m) throw new Refusal(`artifact ${JSON.stringify(ref)} is not File.sol:Contract`);
  const p = join(dir, m[1], `${m[2]}.json`);
  const where = `the build output${runs === undefined ? '' : ` of optimizer runs ${runs}`}`;
  if (!existsSync(p)) throw new Refusal(`artifact ${ref} not found in ${where}`);
  let a;
  try { a = JSON.parse(readFileSync(p, 'utf8')); } catch (e) { throw new Refusal(`artifact ${ref} in ${where} cannot be read (${e.code ?? 'not JSON'})`); }
  const hex = a.deployedBytecode?.object ?? '';
  if (!/^0x[0-9a-fA-F]{4,}$/.test(hex)) throw new Refusal(`artifact ${ref} has no runtime code`);
  return { code: Buffer.from(hex.slice(2), 'hex'), immutables: a.deployedBytecode.immutableReferences ?? {} };
}

/** Remove the trailing CBOR trace: its length sits in the last two bytes. */
function strip(b) {
  if (b.length < 2) return b;
  const len = b.readUInt16BE(b.length - 2);
  return len + 2 <= b.length ? b.subarray(0, b.length - len - 2) : b;
}

function mask(buf, immutables) {
  const b = Buffer.from(buf);
  for (const refs of Object.values(immutables)) {
    for (const { start, length } of refs) if (start + length <= b.length) b.fill(0, start, start + length);
  }
  return b;
}

// An endpoint is named by its host only: a keyed provider carries its key in the URL path or query.
const hostOf = (url) => { try { return new URL(url).host; } catch { return 'an unparsable URL'; } };
const endpointOf = (id) => process.env[`PC_RPC_${id}`] || DEFAULT_RPC[id];
// A node's text goes through the one filter of the demo readers, told both endpoints before any call (a node may echo
// the other chain's URL): each URL becomes its host, its path, query, segments and query values of 8 characters or more
// are withheld, then printable ASCII only. fetch's own error quotes a value that is not a URL, which the filter is not
// told: that value is replaced by its host first.
const FILTER = textFilter();
for (const id of Object.keys(DEFAULT_RPC)) FILTER.add(endpointOf(id));
const short = (s, url) => FILTER.printable(String(s ?? '').split(url).join(hostOf(url)), 160);

async function rpc(url, method, params) {
  let r;
  try {
    r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(30000) });
  } catch (e) { throw new Refusal(`RPC ${hostOf(url)} unreachable: ${short(e.message, url)}`); }
  if (!r.ok) throw new Refusal(`RPC ${hostOf(url)} answered HTTP ${r.status} to ${method}`);
  let j;
  try { j = await r.json(); } catch { throw new Refusal(`RPC ${hostOf(url)} answered ${method} with something else than JSON`); }
  if (j.error) throw new Refusal(`RPC ${hostOf(url)} ${method}: ${short(j.error.message, url)}`);
  return j.result;
}

/** The reference's entries; the file is named through shownPath() only, never its folder. */
function readEntries(p) {
  let text;
  try { text = readFileSync(p, 'utf8'); } catch (e) { throw new Refusal(`the reference ${shownPath(p)} cannot be read (${e.code ?? 'no code'})`); }
  let doc;
  try { doc = JSON.parse(text); } catch { throw new Refusal(`the reference ${shownPath(p)} is not JSON`); }
  const entries = doc?.entries;
  if (!Array.isArray(entries) || entries.length === 0) throw new Refusal(`no entry in the reference ${shownPath(p)}`);
  return entries;
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  const entries = readEntries(o.reference);
  for (const e of entries) {
    if (!KINDS.has(e.kind)) throw new Refusal(`entry ${e.name}: unknown kind ${JSON.stringify(e.kind)}`);
    if (!DEFAULT_RPC[e.chain]) throw new Refusal(`entry ${e.name}: unknown chain ${e.chain}`);
    if (e.address === null ? e.kind !== 'target' : !/^0x[0-9a-fA-F]{40}$/.test(e.address ?? '')) {
      throw new Refusal(`entry ${e.name}: address ${JSON.stringify(e.address)} (only a target may have none yet)`);
    }
    if (e.optimizer_runs !== undefined && !(Number.isInteger(e.optimizer_runs) && e.optimizer_runs > 0)) {
      throw new Refusal(`entry ${e.name}: optimizer_runs must be a positive integer`);
    }
  }
  const runsSet = [...new Set(entries.map((e) => e.optimizer_runs).filter((r) => r !== undefined))];
  if (o.build) build(o.out, runsSet);
  const arts = entries.map((e) => loadArtifact(outFor(o.out, e.optimizer_runs), e.artifact, e.optimizer_runs));

  // One RPC per chain, its chain id checked, and one block per chain for every read. The block sits a few blocks
  // behind the head: a public endpoint is several nodes, and the one that answers the read may lag the one that gave
  // the head.
  const chains = {};
  for (const id of [...new Set(entries.map((e) => e.chain))]) {
    const url = endpointOf(id);
    const said = Number.parseInt(await rpc(url, 'eth_chainId', []), 16);
    if (said !== id) throw new Refusal(`the RPC for chain ${id} (${hostOf(url)}) answers chain ${said}`);
    const block = Math.max(0, Number.parseInt(await rpc(url, 'eth_blockNumber', []), 16) - 8);
    chains[id] = { url, block: '0x' + block.toString(16) };
    console.log(`chain ${id}: block ${block}, read from ${hostOf(url)}`);
  }

  let identical = 0, different = 0, failed = 0;
  for (const [i, e] of entries.entries()) {
    const art = arts[i];
    let same = false, hasCode = false, note = '';
    if (e.address === null) note = 'not deployed yet';
    else {
      const hex = await rpc(chains[e.chain].url, 'eth_getCode', [e.address, chains[e.chain].block]);
      if (!hex || hex === '0x') note = 'no code at this address';
      else {
        hasCode = true;
        const onchain = mask(strip(Buffer.from(hex.slice(2), 'hex')), art.immutables);
        const local = mask(strip(art.code), art.immutables);
        same = onchain.length === local.length && onchain.equals(local);
        note = `${onchain.length} bytes`;
      }
    }
    same ? identical++ : different++;
    // a control proves the check can say no only when there is code to compare
    const ok = e.kind === 'control-differs' ? hasCode && !same : same;
    if (!ok) failed++;
    const verdict = e.kind === 'control-differs' ? (same ? 'matches, but a control must differ' : 'differs, as it must') : (same ? 'equals the source' : 'differs from the source');
    console.log(`${ok ? 'OK ' : 'KO '} ${e.kind.padEnd(15)} ${String(e.chain).padEnd(9)} ${e.name.padEnd(40)} ${e.address ?? '-'.padEnd(42)} ${e.artifact}${e.optimizer_runs ? ` (runs ${e.optimizer_runs})` : ''}: ${e.address === null || note.startsWith('no code') ? note : `${verdict}, ${note}`}`);
  }
  console.log(`${identical} identical, ${different} different; ${entries.length - failed} as expected, ${failed} not`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(e instanceof Refusal ? e.message : `check-bytecode-corridor: ${e.stack ?? e.message}`);
  process.exit(2);
});
