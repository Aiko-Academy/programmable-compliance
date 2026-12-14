// Witness of non-drift of the TWO route agents, on the chain: `choose-route.mjs` (ethers, guard, --force-route)
// and `scripts/demo/route-agent.mjs` (no dependency, what the counterparty reads). Both quote the
// SAME block, through the SAME RPC, and must return the same quotes to the wei, the same choice and the same floor.
// The dependency-free agent CARRIES THE TRUTH (it is what the outside reads); choose-route.mjs adds to it the shared guard and the
// forced route.
// LIVE test (network): it is not picked up by `node --test examples/corridor-fx/`, we run it on demand:
//   ARBITRUM_SEPOLIA_RPC_URL=... node --test examples/corridor-fx/route-agent-derive.live.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { fournisseur } from './txutil.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const publicAgent = join(here, '..', '..', 'scripts', 'demo', 'route-agent.mjs');

function read(output) {
  const l = output.split('\n').filter((x) => x.startsWith('PC_FX_ROUTE=')).pop();
  assert.ok(l, 'no PC_FX_ROUTE line in the output');
  return JSON.parse(l.slice('PC_FX_ROUTE='.length));
}

test('the two agents return the same quotes, the same choice and the same floor on the same block', { skip: !process.env.ARBITRUM_SEPOLIA_RPC_URL ? 'ARBITRUM_SEPOLIA_RPC_URL absent : drift NOT measured' : !existsSync(publicAgent) ? `public agent absent (${publicAgent})` : false }, async () => {
  const rpc = process.env.ARBITRUM_SEPOLIA_RPC_URL;
  const block = (await fournisseur('arbitrum').getBlockNumber()) - 3;
  const priv = read(execFileSync('node', [join(here, 'choose-route.mjs'), '--amount', '50', '--block', String(block)], { env: process.env, encoding: 'utf8' }));
  const publ = read(execFileSync('node', [publicAgent, '--amount', '50', '--block', String(block), '--rpc-arbitrum', rpc], { encoding: 'utf8' }));
  for (const k of ['amountIn', 'route', 'convertAmount', 'minOut']) assert.equal(String(priv[k]), String(publ[k]), `${k} differs at block ${block}`);
  assert.deepEqual(
    priv.quotes.map((q) => ({ route: q.route, out: q.out, gas: q.gas })),
    publ.quotes.map((q) => ({ route: q.route, out: q.out, gas: q.gas })),
    `the quotes differ at block ${block}`,
  );
  assert.equal(publ.quotes.length, 2, 'both routes are quoted (a test with a single route proves nothing)');
  assert.ok(publ.quotes.every((q) => q.out !== null), 'both routes quote');
});
