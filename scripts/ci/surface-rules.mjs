// The one source of the surface rules, loaded by the gate (check-surface.mjs) and by the commit-msg hook
// (check-message.mjs), so that a file, a path and a commit message are judged by the same list.
// Needles are built from fragments, so this file carries none of the strings it refuses.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const f = (...p) => p.join('');

/** Lines and paths are judged after compatibility decomposition, without combining marks or zero-width characters,
 *  so that a diacritic, a ligature or an invisible separator cannot hide a name. */
export function normalize(s) {
  return s.normalize('NFKD').replace(/\p{M}+/gu, '').replace(/[​-‍⁠﻿­]/g, '');
}

const KEY_FILE = /^(id_(rsa|dsa|ecdsa|ed25519)|nodekey|key)$/;
export const PATH_RULES = [
  { name: 'env-file', test: (rel, b) => (/^\.env/.test(b) || /\.env$/.test(b)) && !/\.(example|sample|template)$/.test(b) },
  { name: 'key-file', test: (rel, b) => /\.(pem|key|p12|pfx|keystore)$/i.test(b) || KEY_FILE.test(b) || /^UTC--/.test(b) },
  { name: 'credentials-file', test: (rel, b) => b === f('.', 'npmrc') || b === f('.', 'netrc') },
  { name: 'vlei-state', test: (rel) => new RegExp(f('(^|/)\\.', 'et', 'at', '(/|$)')).test(rel) },
  { name: 'local-environment', test: (rel) => /(^|\/)(\.venv|\.deps|\.cache|\.sources)(\/|$)/.test(rel) },
];

const TRACES = [f('Co-', 'Authored-', 'By'), f('Clau', 'de'), f('Anthro', 'pic'), f('Generated ', 'with'), f('Cop', 'ilot')];
const IDENTITY = [
  new RegExp(f('\\bKh', 'ai\\b')),
  new RegExp(f('\\bPh', 'am\\b'), 'i'),
  new RegExp(f('ku', 'ph', 'am'), 'i'),
  new RegExp(f('hap', 'ham92'), 'i'),
  new RegExp(f('aiko', '[- ]?kap', 'ital'), 'i'),
];
const PARTNER = [
  new RegExp(f('\\bI', 'BM\\b'), 'i'), new RegExp(f('\\bB', 'IS\\b')), new RegExp(f('\\bB', 'RI\\b')), new RegExp(f('\\bM', 'AS\\b')),
  new RegExp(f('man', 'dala'), 'i'), new RegExp(f('sym', 'phonia|sim', 'fonia'), 'i'), new RegExp(f('Oliver ', 'Wyman'), 'i'),
  new RegExp(f('\\bPala', 'din\\b')), new RegExp(f('\\bU', 'BS\\b')), new RegExp(f('u', 'mint'), 'i'),
  new RegExp(f('Bank for International ', 'Settlements'), 'i'), new RegExp(f('Monetary Authority of ', 'Singapore'), 'i'),
  new RegExp(f('Banque de ', 'France'), 'i'), new RegExp(f('\\bB', 'dF\\b')),
];
const BRAND = new RegExp(f('g', 'l1'), 'i');
const BRAND_IN_LOCK = new RegExp(f('(?<![A-Za-z0-9])g', 'l1(?![A-Za-z0-9])'), 'i');
const FLEET = [
  new RegExp(f('azure', 'user'), 'i'), new RegExp(f('prividium', '-vm'), 'i'), new RegExp(f('mini', 'academy'), 'i'),
  new RegExp(f('vm-', 'cloud'), 'i'), new RegExp(f('vm-?', 'azure'), 'i'),
  new RegExp(f('\\bV', 'M[1-5]\\b')),
  new RegExp(f('\\b10', '0\\.(6[4-9]|[7-9]\\d|1[01]\\d|12[0-7])\\.\\d{1,3}\\.\\d{1,3}\\b')),
  new RegExp(f('\\b1', '0\\.\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}\\b')),
  new RegExp(f('\\b17', '2\\.(1[6-9]|2\\d|3[01])\\.\\d{1,3}\\.\\d{1,3}\\b')),
  new RegExp(f('\\b19', '2\\.168\\.\\d{1,3}\\.\\d{1,3}\\b')),
];
const SECRET = [
  /(private[_-]?key|secret|mnemonic|api[_-]?key|token|password)\w*["']?\s*[=:]\s*["']?(0x)?[0-9a-fA-F]{64}\b/i,
  new RegExp(f('-----BEGIN (RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE ', 'KEY-----')),
  /https?:\/\/[^\s"']*\/v[23]\/[0-9a-zA-Z_-]{24,}/,
  /[?&](api[-_]?key|apikey|token|key)=[0-9a-zA-Z_-]{16,}/i,
  /\b(ghp|gho|ghs|github_pat)_[0-9A-Za-z_]{20,}/,
  /\bsk-[0-9a-zA-Z]{32,}/,
];
const DASH = String.fromCharCode(0x2014);
export const LOCK = /(^|\/)(go\.sum|package-lock\.json|yarn\.lock|pnpm-lock\.yaml|Cargo\.lock|poetry\.lock)$|\.lock$/;

/** Rules on a line of text; `rel` is the file path, or '' for a commit message. */
export const LINE_RULES = [
  { name: 'em-dash', test: (l) => l.includes(DASH) },
  { name: 'tool-trace', test: (l) => TRACES.some((t) => l.includes(t)) },
  { name: 'identity', test: (l) => IDENTITY.some((re) => re.test(l)) },
  { name: 'partner', test: (l) => PARTNER.some((re) => re.test(l)) },
  { name: 'brand', test: (l, rel) => (LOCK.test(rel) ? BRAND_IN_LOCK : BRAND).test(l) },
  { name: 'fleet', test: (l) => FLEET.some((re) => re.test(l)) },
  { name: 'secret', test: (l) => SECRET.some((re) => re.test(l)) },
];
/** The rules a file or folder name is judged by. */
export const NAME_RULE_NAMES = new Set(['identity', 'partner', 'brand', 'fleet', 'tool-trace']);

/** Extra rules from scripts/ci/surface-rules/*.mjs (default export { line: [{ name, test }], path: [{ name, test }] }). */
export async function loadRules(ciDir) {
  const line = [...LINE_RULES]; const path = [...PATH_RULES];
  const dir = join(ciDir, 'surface-rules');
  if (existsSync(dir)) {
    for (const n of readdirSync(dir).filter((x) => x.endsWith('.mjs') && !x.endsWith('.test.mjs')).sort()) {
      const m = (await import(pathToFileURL(join(dir, n)).href)).default;
      line.push(...(m.line ?? [])); path.push(...(m.path ?? []));
    }
  }
  return { line, path };
}

/** Rule names a line breaks, judged on its normalized form. */
export function lineHits(line, rel, rules) {
  const n = normalize(line);
  return rules.filter((r) => r.test(n, rel)).map((r) => r.name);
}

/** Rule names a commit message breaks. `editor` drops the comment lines and the scissors part git adds to the file
 *  it hands the commit-msg hook; a stored message is judged whole. */
export function messageHits(text, rules, { editor = false } = {}) {
  let lines = text.split('\n');
  if (editor) {
    const cut = lines.findIndex((l) => /^# -+ >8 -+$/.test(l));
    if (cut >= 0) lines = lines.slice(0, cut);
    lines = lines.filter((l) => !l.startsWith('#'));
  }
  const hits = new Set();
  for (const l of lines) for (const h of lineHits(l, '', rules)) hits.add(h);
  return [...hits];
}
