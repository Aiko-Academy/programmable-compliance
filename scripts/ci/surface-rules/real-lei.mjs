// real-lei rule of the surface gate: this public tree names no institution (owner decision Q1, 2026-12-11), and an LEI
// is an institution's identifier as soon as GLEIF has issued it. A string of 20 characters whose ISO 17442 check digits
// are valid is therefore refused, unless the tree itself records GLEIF's 404 for it: the vLEI test ecosystem's proof
// of absence (vlei/sorties/preuve-lei-absents-gleif.json), or fictional-leis.json beside this file for a demonstration
// LEI the ecosystem does not issue. The positive control of that proof (an LEI GLEIF must answer) is allowed by name.
// A missing or unreadable allowlist allows nothing: the rule fails closed.
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const NAME = 'real-lei';
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..', '..');
const SHAPE = /(?<![A-Za-z0-9])[A-Z0-9]{18}[0-9]{2}(?![A-Za-z0-9])/g;

/** ISO 17442 check digits (ISO 7064 mod 97-10): letters become 10 to 35, and the whole number is 1 modulo 97. */
export function checkDigitsValid(s) {
  if (!/^[A-Z0-9]{18}[0-9]{2}$/.test(s)) return false;
  let r = 0;
  for (const ch of s) {
    const v = Number.parseInt(ch, 36);
    for (const d of String(v)) r = (r * 10 + Number(d)) % 97;
  }
  return r === 1;
}

function readJson(p) {
  try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return null; }
}

// The absence proof's positive control must be an LEI GLEIF answers: GLEIF's own, and no other value of that field.
const GLEIF_OWN_LEI = '506700GE1G29325QX363';

/** The allowlist from a proof of absence and the extra list: 404 records only, and GLEIF's own LEI as the control. */
export function allowedFrom(proof, extra) {
  const s = new Set();
  for (const e of proof?.fictionalLeis ?? []) if (e && e.absentFromGleif === true && e.httpStatus === 404) s.add(e.lei);
  if (proof?.positiveControl?.lei === GLEIF_OWN_LEI) s.add(GLEIF_OWN_LEI);
  for (const e of extra?.leis ?? []) if (e && e.httpStatus === 404) s.add(e.lei);
  return s;
}

let cache = null;
/** The LEIs this tree has proved absent from GLEIF, plus the proof's positive control. */
export function allowed() {
  if (!cache) cache = allowedFrom(readJson(join(ROOT, 'vlei', 'sorties', 'preuve-lei-absents-gleif.json')), readJson(join(HERE, 'fictional-leis.json')));
  return cache;
}

function hits(line) {
  const ok = allowed();
  for (const m of line.matchAll(SHAPE)) if (checkDigitsValid(m[0]) && !ok.has(m[0])) return true;
  return false;
}

export default {
  path: [],
  line: [{ name: NAME, test: (l) => hits(l) }],
};
