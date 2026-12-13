#!/usr/bin/env node
// Prints the NON-SECRET addresses that the FX corridor's Foundry scripts read, taken from the tracer (single source):
// never from a stale environment variable (BENEFICIARY, COMPOSER_ARBITRUM_FX in .env have already lied). No key is
// printed. Usage, so that a refusal stops the shell before the eval (an eval of an empty substitution returns 0 and
// would run on with whatever the shell held):
//   out=$(node examples/corridor-fx/corridor-env.mjs ...) && eval "$out"
//   --extra NAME=value   adds or replaces a variable (e.g. RETURN_RECEIVER=0x...)
//   --redeploy            prints instead, from the pin file test-layerzero/deployments-leg/redeploy-neutral-tag.json,
//                        MODEL_<NAME> for every predecessor and NEW_<NAME> for every successor recorded. Refused, with
//                        nothing printed, when the pin file is absent, a name is pinned on both chains, or a value is
//                        not an address.
// Any other flag (the plan's old --reprise among them), and before --extra any argument that is not one of the two
// flags, is refused, exit 2 with nothing printed: a silent fallback to the tracker's exports would let the eval run on
// with the wrong set. After --extra (given once, with at least one pair) every argument but --redeploy is NAME=value,
// NAME matching [A-Z][A-Z0-9_]* and the value an address; anything else is refused, naming it.
// A refusal names an argument by the rule of ./shown.mjs (a key typed by mistake, or expanded by the shell from a
// variable, must not reach a log): an empty argument as ""; a bare word as typed only when it is kebab without a digit,
// an environment name holding an underscore, or one of this script's own names without an underscore (PAYER,
// BENEFICIARY: OWN_NAMES below); a pair NAME=value as typed when NAME has one of these shapes and the value is empty or
// an address, "NAME"=<value withheld> when NAME has one of these shapes and the value is not; the mixed shape is
// /^[A-Za-z]+(?:[_-][A-Za-z]+)+$/ (letters only in each segment, 40 characters at most); a part before "=" of the mixed
// shape only and an address after it: the pair as typed; a part before "=" of the mixed shape only and a value that is
// empty or not an address after it: the pair withheld whole; anything else is withheld, saying why. A shape is no proof
// that a word holds no secret.
// What is printed goes to eval: every value printed is an address (0x and 40 hex digits). A tracker value that is not
// one is refused, naming its variable; an absent or null tracker value is not printed.
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { shown } from './shown.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const PIN_REL = 'test-layerzero/deployments-leg/redeploy-neutral-tag.json';
const TRACKER_REL = 'test-layerzero/deployments-leg/fx-corridor.json';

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
  const tr = JSON.parse(readFileSync(join(here, '..', '..', ...TRACKER_REL.split('/')), 'utf8'));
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

// --redeploy anywhere; after --extra, every other argument is a NAME=value pair. Before --extra, any other argument (a
// word, a flag typed with an en or em dash, a NAME=value pair, an empty argument) is refused: ignored, it would let the
// eval run on with the tracker's set. After --extra, a bare word or "NAME=" dropped would leave a variable unexported
// without a word, and a name that is not a variable name, or a value that is not an address, would reach an export line.
const USAGE = 'usage: corridor-env.mjs [--redeploy] [--extra NAME=0x<40 hex digits> ...]';
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const VARIABLE = /^[A-Z][A-Z0-9_]*$/;
// The names this script exports that hold no underscore, which shown() alone withholds: tracker()'s two parties (every
// other name it exports, MODEL_<NAME> and NEW_<NAME> included, holds one). A refusal names them as typed.
const OWN_NAMES = ['PAYER', 'BENEFICIARY'];
const named = (a) => shown(a, OWN_NAMES);
for (const a of args) if (a.startsWith('-') && a !== '--redeploy' && a !== '--extra') refuse(`unknown flag: ${named(a)}; ${USAGE}`);
const i = args.indexOf('--extra');
if (i >= 0 && args.indexOf('--extra', i + 1) >= 0) refuse(`--extra is given twice (one --extra, then every NAME=value pair); ${USAGE}`);
for (const a of i >= 0 ? args.slice(0, i) : args) {
  if (a !== '--redeploy') refuse(`before --extra, ${named(a)} is not a known flag (a NAME=value pair goes after --extra); ${USAGE}`);
}
const extra = [];
for (const a of i >= 0 ? args.slice(i + 1) : []) {
  if (a === '--redeploy') continue;
  const eq = a.indexOf('=');
  const [k, val] = eq < 0 ? [a, ''] : [a.slice(0, eq), a.slice(eq + 1)];
  if (eq < 0 || !VARIABLE.test(k) || val === '') {
    refuse(`after --extra, ${named(a)} is not NAME=value (NAME matching [A-Z][A-Z0-9_]*, the value not empty); ${USAGE}`);
  }
  if (!ADDRESS.test(val)) refuse(`after --extra, ${named(a)}: the value is not an address (0x and 40 hex digits); ${USAGE}`);
  extra.push([k, val]);
}
if (i >= 0 && !extra.length) refuse(`--extra with no NAME=value pair after it; ${USAGE}`);
const v = args.includes('--redeploy') ? redeploy() : tracker();
for (const [k, val] of extra) v[k] = val;
for (const [k, val] of Object.entries(v)) {
  if (val === undefined || val === null) continue;
  if (typeof val !== 'string' || !ADDRESS.test(val)) refuse(`${k} is not an address (0x and 40 hex digits) in the tracker ${TRACKER_REL}; nothing printed`);
}
for (const [k, val] of Object.entries(v)) if (val !== undefined && val !== null) console.log(`export ${k}=${val}`);
