// La sonde : ce que la coque affiche a cote du titre. Elle nomme le service, sa version et celle du
// pack, et mesure ce dont la demonstration depend : le noeud, le RPC Hoodi, le RPC du Shared Ledger.
// Une dependance qui ne repond pas rend `ok: false` avec l'erreur, jamais un silence.
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NOEUD } from './config.js';
import { publicError, publicText } from './public-error.js';

const RACINE = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const lire = (p: string) => JSON.parse(readFileSync(join(RACINE, p), 'utf8')) as { version: string };
const VERSION = lire('package.json').version;
const PACK = lire('sdk/package.json').version;

const HOODI = process.env.HOODI_RPC ?? 'https://rpc.hoodi.ethpandaops.io';
const SL = process.env.SL_RPC ?? 'https://rpc.shared-ledger.eu/shared-ledger-rpc';
const DELAI = Number(process.env.PC_PROBE_TIMEOUT_MS ?? 3000);

type Mesure = { ok: boolean; bloc?: number; detail?: string };

async function avecDelai<T>(p: Promise<T>): Promise<T> {
  let t: NodeJS.Timeout | undefined;
  const garde = new Promise<never>((_, rej) => { t = setTimeout(() => rej(new Error(`pas de reponse en ${DELAI} ms`)), DELAI); });
  try { return await Promise.race([p, garde]); } finally { if (t) clearTimeout(t); }
}

async function blocDe(rpc: string): Promise<Mesure> {
  try {
    const r = await avecDelai(fetch(rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_blockNumber', params: [] }) }));
    if (!r.ok) return { ok: false, detail: `HTTP ${r.status}` };
    const j = (await r.json()) as { result?: string; error?: { message: string } };
    if (!j.result) return { ok: false, detail: j.error?.message !== undefined ? publicText(j.error.message) : 'reponse sans result' };
    return { ok: true, bloc: parseInt(j.result, 16) };
  } catch (e) { return { ok: false, detail: publicError(e) }; }
}

async function noeud(): Promise<Mesure> {
  try {
    const r = await avecDelai(fetch(`${NOEUD}/api/health`, { headers: { accept: 'application/json' } }));
    return r.ok ? { ok: true } : { ok: false, detail: `HTTP ${r.status}` };
  } catch (e) { return { ok: false, detail: publicError(e) }; }
}

export async function sante() {
  const [n, h, s] = await Promise.all([noeud(), blocDe(HOODI), blocDe(SL)]);
  return { etat: 'ok', service: 'Programmable Compliance', version: VERSION, pack: PACK, noeud: n, hoodi: h, sharedLedger: s, date: new Date().toISOString() };
}
