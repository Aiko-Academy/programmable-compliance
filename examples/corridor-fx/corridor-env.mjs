#!/usr/bin/env node
// Prints, for `eval "$(node examples/corridor-fx/corridor-env.mjs)"`, the NON-SECRET addresses that the FX
// corridor's Foundry scripts read, taken from the tracer (single source): never from a stale
// environment variable (BENEFICIARY, COMPOSER_ARBITRUM_FX in .env have already lied). No key is printed.
//   --extra NAME=value   adds or replaces a variable (e.g. RETURN_RECEIVER=0x...)
//   --redeploy            prints instead, from the pin file test-layerzero/deployments-leg/redeploy-neutral-tag.json,
//                        MODEL_<NAME> for every predecessor and NEW_<NAME> for every successor recorded. Refused, with
//                        nothing printed, when the pin file is absent, a name is pinned on both chains, or a value is
//                        not an address.
// Any other flag (the plan's old --reprise among them), and before --extra any argument that is not one of the two
// flags, is refused, exit 2 with nothing printed: a silent fallback to the tracker's exports would let eval "$(...)" run
// on with the wrong set.
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const PIN_REL = 'test-layerzero/deployments-leg/redeploy-neutral-tag.json';

function refuse(reason) {
  console.error(`corridor-env: refused: ${reason}`);
  process.exit(2);
}

/** MODEL_<NAME> and NEW_<NAME> from the pin file; a name serves one chain only. */
function redeploy() {
  let pin;
  try { pin = JSON.parse(readFileSync(join(here, '..', '..', ...PIN_REL.split('/')), 'utf8')); } catch (e) {
    refuse(e.code === 'ENOENT' ? `${PIN_REL} is absent (written by update-tracker-set.mjs pin --execute)` : `${PIN_REL} cannot be read as JSON`);
  }
  const v = {};
  for (const [prefix, part] of [['MODEL_', pin?.predecessor], ['NEW_', pin?.successor]]) {
    if (!part || typeof part !== 'object') refuse(`${PIN_REL} has no ${prefix === 'MODEL_' ? 'predecessor' : 'successor'}`);
    const chainOf = new Map();
    for (const [chain, names] of Object.entries(part)) {
      for (const [n, a] of Object.entries(names ?? {})) {
        if (!/^[A-Z][A-Z0-9_]*$/.test(n)) refuse(`the pinned name ${JSON.stringify(n)} is not a variable name`);
        if (chainOf.has(n)) refuse(`the name ${n} is pinned on chains ${chainOf.get(n)} and ${chain}`);
        chainOf.set(n, chain);
        if (a === null && prefix === 'NEW_') continue;
        if (typeof a !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(a)) refuse(`${prefix}${n} is not an address`);
        v[prefix + n] = a;
      }
    }
  }
  return v;
}

function tracker() {
  const tr = JSON.parse(readFileSync(join(here, '..', '..', 'test-layerzero', 'deployments-leg', 'fx-corridor.json'), 'utf8'));
  const s = tr.source.contracts, d = tr.destination.contracts, uni = tr.destination.uniswapV3Canonical;
  return {
    LZ_ENDPOINT_V2: tr.lzEndpointV2,
    SRC_ADAPTER_FX: s.SRC_ADAPTER_FX, RETURN_RECEIVER: s.RETURN_RECEIVER, WRAP_SRC: s.wEURX_PolicyWrapper, EURX_SEPOLIA: s.EURX_TokenRep,
    ZK_POLICY_SRC: s.AtelierZkSanctionsWrapperPolicy, SEAL_SRC: s.TestSeal,
    RECV_ADAPTER_EUR: d.RECV_ADAPTER_EUR, WRAP_EUR: d.wEURX_reception_PolicyWrapper, WRAP_SGD: d.wSGDX_delivery_PolicyWrapper,
    WRAP_DST: d.wSGDX_delivery_PolicyWrapper, EURX_ARBITRUM: d.EURX_reception_TokenRep, SGDX_ARBITRUM: d.SGDX_delivery_TokenRep,
    USDX_ARBITRUM: d.USDX_pivot_TokenRep, COMPOSER_ARBITRUM_FX: d.COMPOSER_ARBITRUM_FX,
    ZK_POLICY_DST: d.AtelierZkSanctionsWrapperPolicy, SEAL_DST: d.TestSeal,
    SWAP_ROUTER: uni.SwapRouter02 || uni.SwapRouter, PAYER: tr.parties.adresses.payeur, BENEFICIARY: tr.parties.adresses.beneficiaire,
  };
}

// --redeploy anywhere; after --extra, every argument that is not a flag is a NAME=value pair. Before --extra, any other
// argument (a word, a flag typed with an en or em dash, a NAME=value pair, an empty argument) is refused: ignored, it
// would let eval "$(...)" run on with the tracker's set.
const USAGE = 'usage: corridor-env.mjs [--redeploy] [--extra NAME=value ...]';
for (const a of args) if (a.startsWith('-') && a !== '--redeploy' && a !== '--extra') refuse(`unknown flag ${a}; ${USAGE}`);
const i = args.indexOf('--extra');
for (const a of i >= 0 ? args.slice(0, i) : args) {
  if (a !== '--redeploy') refuse(`unexpected argument ${JSON.stringify(a)} before --extra (a NAME=value pair goes after --extra); ${USAGE}`);
}
const v = args.includes('--redeploy') ? redeploy() : tracker();
if (i >= 0) for (const kv of args.slice(i + 1)) { if (kv.startsWith('--')) continue; const [k, ...r] = kv.split('='); v[k] = r.join('='); }
for (const [k, val] of Object.entries(v)) if (val) console.log(`export ${k}=${val}`);
