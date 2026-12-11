// Temoin de non-derive des DEUX agents de route, sur la chaine : `choose-route.mjs` (ethers, garde, --force-route)
// et `scripts/demo/route-agent.mjs` (sans dependance, ce que lit la contrepartie). Les deux cotent le
// MEME bloc, par le MEME RPC, et doivent rendre les memes cotations au wei, le meme choix et le meme plancher.
// L'agent sans dependance FAIT FOI (c'est lui que lit l'exterieur) ; choose-route.mjs y ajoute la garde partagee et la route
// forcee.
// Test VIVANT (reseau) : il n'est pas ramasse par `node --test examples/corridor-fx/`, on le lance a la demande :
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

function lire(sortie) {
  const l = sortie.split('\n').filter((x) => x.startsWith('PC_FX_ROUTE=')).pop();
  assert.ok(l, 'aucune ligne PC_FX_ROUTE dans la sortie');
  return JSON.parse(l.slice('PC_FX_ROUTE='.length));
}

test('les deux agents rendent les memes cotations, le meme choix et le meme plancher sur le meme bloc', { skip: !process.env.ARBITRUM_SEPOLIA_RPC_URL ? 'ARBITRUM_SEPOLIA_RPC_URL absente : derive NON mesuree' : !existsSync(publicAgent) ? `agent public absent (${publicAgent})` : false }, async () => {
  const rpc = process.env.ARBITRUM_SEPOLIA_RPC_URL;
  const bloc = (await fournisseur('arbitrum').getBlockNumber()) - 3;
  const prive = lire(execFileSync('node', [join(here, 'choose-route.mjs'), '--amount', '50', '--block', String(bloc)], { env: process.env, encoding: 'utf8' }));
  const publi = lire(execFileSync('node', [publicAgent, '--amount', '50', '--block', String(bloc), '--rpc-arbitrum', rpc], { encoding: 'utf8' }));
  for (const k of ['amountIn', 'route', 'convertAmount', 'minOut']) assert.equal(String(prive[k]), String(publi[k]), `${k} differe au bloc ${bloc}`);
  assert.deepEqual(
    prive.quotes.map((q) => ({ route: q.route, out: q.out, gas: q.gas })),
    publi.quotes.map((q) => ({ route: q.route, out: q.out, gas: q.gas })),
    `les cotations different au bloc ${bloc}`,
  );
  assert.equal(publi.quotes.length, 2, 'les deux routes sont cotees (un test a une seule route ne prouve rien)');
  assert.ok(publi.quotes.every((q) => q.out !== null), 'les deux routes cotent');
});
