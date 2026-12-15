// SPDX-License-Identifier: AGPL-3.0
// Witness of the french rule of the surface gate: this public tree is delivered in English, and a French word in a
// comment, a JSON value or an identifier is residue that must not return. The rule judges whole words (word mode) and
// the segments of every identifier (identifier mode: split at camelCase, acronym, snake_case, kebab-case and digit
// boundaries), so a French word glued into a name is refused like a French word in prose, while encoded data (a KERI
// digest, a base64 run, an EIP-55 address) is skipped whole. The refused fixtures are built from fragments so this
// file carries none of the strings it refuses, and the self-checks below prove it on the index. The dropped function
// words and English homographs are locked as never refused here, so a regression that adds one back fails this file.
// Run: node --test scripts/ci/surface-rules/language.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import rule, * as language from './language.mjs';
import { normalize } from '../surface-rules.mjs';

const f = (...p) => p.join('');
const refused = (line, rel = 'x.sol') => rule.line.some((r) => r.test(line, rel));

// French fixtures built from fragments (no whole refused word in this source, even case-insensitively).
const ARR = f('arri', 'vee');
const LIQ = f('liqui', 'dite');
// The function words dropped from the rule: short words that read as English, as code or as country codes.
const DROPPED = ['le', 'la', 'les', 'des', 'un', 'et', 'est', 'pour', 'sur', 'pas', 'car', 'ce', 'ces',
  'nous', 'vous', 'il', 'elle', 'fait', 'ont', 'aux', 'au', 'du', 'se', 'sa', 'son', 'ses', 'en',
  'par', 'vers', 'sans', 'entre', 'comme', 'tout'];

test('a French word is refused and its English equivalent passes', () => {
  assert.ok(refused(`the ${ARR} is late`), 'the French word is refused');
  assert.ok(!refused('the arrival is late'), 'the English equivalent passes');
  assert.ok(refused(`the ${LIQ} moved`), 'the French word is refused');
  assert.ok(!refused('the liquidity moved'), 'the English equivalent passes');
});

test('the rule is case-insensitive, so an uppercase French word is refused', () => {
  assert.ok(refused(`the ${ARR.toUpperCase()} is late`), 'the uppercase form is refused');
});

test('an accented French word is refused once normalized', () => {
  const accented = 'the arriv' + String.fromCharCode(0xe9) + 'e is late';
  assert.ok(!refused(accented), 'the raw accented form is not matched before normalization');
  assert.ok(rule.line.some((r) => r.test(normalize(accented), 'x.sol')), 'the normalized word is refused');
});

test('the dropped function words are never refused', () => {
  for (const w of DROPPED) assert.ok(!refused(w), `${w} must not be refused`);
});

test('the dropped words stay refused-free in their legitimate English sense', () => {
  assert.ok(!refused('the son and daughter left'), 'son is English');
  assert.ok(!refused('en route to the node'), 'en is English');
  assert.ok(!refused('a sans-serif font'), 'sans is English (the CSS keyword)');
  assert.ok(!refused('a transfer from FR to AU'), 'au is English (the country code)');
});

test('the rule skips the internal service paths and still refuses the exposure surface', () => {
  const home = f('Acc', 'ueil');
  const internal = [
    'server/src/config.ts',
    f('app/src/pages/', home, '.tsx'),
    'vlei/tools/lei.py',
    'zk/sanctions/tree.go',
  ];
  for (const rel of internal) {
    assert.ok(!refused(`the ${ARR} is late`, rel), `${rel} must not be refused`);
  }
  assert.ok(refused(`the ${ARR} is late`, 'docs/README.md'), 'the exposure surface is refused');
});

// Deferred names (owner ruling, 2026-12-14): the exact names of the deferred internal service (vlei/, zk/) and of the
// Unit B deployable renames pass; the same words in prose stay refused; a line that holds both stays refused.
const SORT = f('sor', 'ties'), PAY = f('pay', 'eur'), BEN = f('benefi', 'ciaire'), VERIF = f('verifica', 'teur');
const PRE = f('pre', 'uve'), RAC = f('rac', 'ine'), ATE = f('atel', 'ier'), DUR = f('dur', 'cie');

test('a deferred exact name passes, the same word in prose is refused', () => {
  const deferred = [
    `const DIR = 'vlei/${SORT}/liaisons';`,
    `join(ROOT, 'vlei', '${SORT}', 'liaisons')`,
    `the proof of absence, vlei/${SORT}/${PRE}-lei-absents-gleif.json`,
    `join(VLEI, 'config-${VERIF}.json')`,
    `party: 'fi-fr-${PAY}', 'fi-sg1-${BEN}'`,
    `vm.parseJsonBytes32(rp, ".${RAC}"); const w = JSON.parse(x).${PRE};`,
    `require(msg.sender == owner, "${ATE}: not owner"); return "${ATE}";`,
    `string internal constant POSE_${DUR.toUpperCase()} = "x";`,
  ];
  for (const l of deferred) assert.ok(!refused(normalize(l)), `a deferred name is refused: ${l}`);
  const prose = [`the ${SORT} of the run`, `the ${PAY} sends`, `the ${BEN} receives`, `the ${VERIF} answers`,
    `the ${PRE} is valid`, `it ends with the ${RAC}.`, `the ${ATE} owns it`, `the policy is ${DUR}`];
  for (const l of prose) assert.ok(refused(l), `a French word in prose passes: ${l}`);
  assert.ok(refused(`party: 'fi-fr-${PAY}', and the ${PAY} sends`), 'a deferred name does not shield the prose beside it');
});

// The tracked tree as the index holds it (PLAN section 4, full-path trust): the top of this checkout found from this
// file's own folder, the entries listed by git ls-files -s -z, each blob read by its id through one git cat-file
// --batch; links and submodules skipped. An entry git cannot read fails the test, named by its index position.
const HERE = dirname(fileURLToPath(import.meta.url));
const RULE_FILES = ['scripts/ci/surface-rules.mjs', 'scripts/ci/surface-rules/language.mjs', 'scripts/ci/surface-rules/language.test.mjs'];
let indexCache = null;
function indexFiles() {
  if (indexCache) return indexCache;
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: HERE, encoding: 'utf8' }).trim();
  const listing = execFileSync('git', ['-C', root, 'ls-files', '-s', '-z'], { maxBuffer: 1 << 30 });
  const entries = [];
  for (let start = 0, i = 0; i < listing.length; i++) {
    if (listing[i] !== 0) continue;
    const rec = listing.subarray(start, i);
    start = i + 1;
    const tab = rec.indexOf(9);
    const [mode, id] = rec.subarray(0, tab).toString('utf8').split(' ');
    entries.push({ n: entries.length + 1, mode, id, rel: rec.subarray(tab + 1).toString('utf8') });
  }
  assert.ok(entries.length > 0, 'the index lists no entry');
  const files = entries.filter((e) => e.mode === '100644' || e.mode === '100755');
  const out = execFileSync('git', ['-C', root, 'cat-file', '--batch'], { input: files.map((e) => `${e.id}\n`).join(''), maxBuffer: 1 << 30 });
  let pos = 0;
  for (const e of files) {
    const nl = out.indexOf(10, pos);
    const head = nl < 0 ? [] : out.subarray(pos, nl).toString('utf8').split(' ');
    assert.ok(head.length === 3 && head[0] === e.id && head[1] === 'blob', `index entry #${e.n} is unreadable`);
    const size = Number(head[2]);
    e.buf = out.subarray(nl + 1, nl + 1 + size);
    assert.equal(e.buf.length, size, `index entry #${e.n} is cut short`);
    pos = nl + 1 + size + 1;
  }
  return (indexCache = files);
}

test('every deferred entry still names a tracked line of the exposure surface, so an entry whose rename landed comes off', () => {
  assert.ok(Array.isArray(language.DEFERRED) && language.DEFERRED.length > 0, 'language.mjs exports its deferred list');
  const lines = [];
  for (const e of indexFiles()) {
    // The rule files are left out: a deferred form named in one of their comments would keep a stale entry alive.
    if (/^(?:server|app|vlei|zk|lib)\//.test(e.rel) || RULE_FILES.includes(e.rel) || e.buf.includes(0)) continue;
    lines.push(...normalize(e.buf.toString('utf8')).split('\n'));
  }
  assert.ok(lines.length > 1000, 'the exposure surface was read');
  for (const re of language.DEFERRED) {
    const probe = new RegExp(re.source, re.flags.replace('g', ''));
    assert.ok(lines.some((l) => probe.test(l)), `stale deferred entry, no tracked line holds it: ${re.source}`);
  }
});

// ---------------------------------------------------------------------------------------------------------------------
// Identifier mode (U2.EN-ids, PLAN section 3.1). The French words of the fixtures, each built from fragments.
const W = {
  provider: f('fourn', 'isseur'), node: f('noe', 'ud'), balances: f('sol', 'des'), panels: f('pann', 'eaux'),
  chains: f('chai', 'nes'), chain: f('chai', 'ne'), step: f('eta', 'pe'), block: f('bl', 'oc'), bridge: f('po', 'nt'),
  back: f('ret', 'our'), deposit: f('dep', 'ot'), gap: f('eca', 'rt'), state: f('et', 'at'), key: f('cl', 'e'),
  since: f('dep', 'uis'), workshop: f('atel', 'ier'), hardened: f('dur', 'cie'), path: f('chem', 'in'),
  file: f('fich', 'ier'), error: f('err', 'eur'), target: f('cib', 'le'),
};
const cap = (w) => w[0].toUpperCase() + w.slice(1);
const UP = (w) => w.toUpperCase();
// identifierHits is looked up on the module namespace, so its absence fails an assertion, never the import.
const idHits = (line) => {
  assert.equal(typeof language.identifierHits, 'function', 'language.mjs exports identifierHits(line)');
  const h = language.identifierHits(line);
  assert.ok(Array.isArray(h), 'identifierHits returns an array');
  return h;
};
// [English line, the same line with a French segment glued in, rel]
const twoSided = (pairs) => {
  for (const [en, fr, rel = 'x.sol'] of pairs) {
    assert.ok(!refused(en, rel), `the English identifier is refused: ${en}`);
    assert.ok(refused(fr, rel), `a French segment glued into an identifier passes: ${fr}`);
  }
};

test('the identifier mode lives in the same rule: one line rule named french, no path rule', () => {
  assert.equal(rule.line.length, 1, 'one line rule');
  assert.equal(rule.line[0].name, 'french', 'the rule keeps its name');
  assert.deepEqual(rule.path, [], 'no path rule');
});

test('camelCase: a French segment glued into an identifier is refused where its English equivalent passes', () => {
  twoSided([
    ['const provider = providerFor(chainId);', `const provider = ${W.provider}For(chainId);`],
    ["import { providerX, sendTx } from './txutil.mjs';", `import { ${W.provider}X, sendTx } from './txutil.mjs';`],
    ['class ProviderCache {}', `class ${cap(W.provider)}Cache {}`],
    ['const nodeId = op.preValidationId;', `const ${W.node}Id = op.preValidationId;`],
    ['const s = getNodeStatus(op);', `const s = get${cap(W.node)}Status(op);`],
    ['if (cfg.showNode) render(op);', `if (cfg.show${cap(W.node)}) render(op);`],
  ]);
});

test('snake_case: a French segment is refused where its English equivalent passes', () => {
  twoSided([
    ['const balances_before = await readBalances(holders);', `const ${W.balances}_before = await readBalances(holders);`],
    ['print(pc_balances_after)', `print(pc_${W.balances}_after)`],
    ['  "balances_before": {', `  "${W.balances}_before": {`, 'examples/corridor-fx/live-result-500.json'],
  ]);
});

test('kebab-case: a French segment is refused where its English equivalent passes', () => {
  twoSided([
    ['<div id="side" class="panels-grid">', `<div id="side" class="${W.panels}-grid">`, 'docs/concept.html'],
    ['.panels-grid{display:grid;gap:8px}', `.${W.panels}-grid{display:grid;gap:8px}`, 'docs/concept.html'],
    ["document.getElementById('side-panels').hidden = true;", `document.getElementById('side-${W.panels}').hidden = true;`, 'docs/flow.html'],
  ]);
});

test('UPPER_SNAKE: a French segment is refused where its English equivalent passes', () => {
  twoSided([
    ['export const CHAINS = {', `export const ${UP(W.chains)} = {`],
    ["const { rpcUrls, CHAINS } = await import('./txutil.mjs');", `const { rpcUrls, ${UP(W.chains)} } = await import('./txutil.mjs');`],
    ['const DEFAULT_CHAINS_BY_ID = new Map();', `const DEFAULT_${UP(W.chains)}_BY_ID = new Map();`],
  ]);
});

test('English words that share a prefix with a lexicon word pass, alone and as identifier segments', () => {
  for (const w of ['nominal', 'blocked', 'listed', 'contract', 'chainId', 'barrel', 'bandwidth', 'pontoon']) {
    for (const l of [w, `${w}Value`, `is${cap(w)}`, `${UP(w)}_VALUE`, `the ${w} one`]) assert.ok(!refused(l), `${l} must pass`);
  }
});

test('each dropped function word also passes as an identifier segment', () => {
  for (const w of DROPPED) {
    for (const l of [`${w}Value`, `value_${w}`, `${UP(w)}_VALUE`, `data-${w}-value`]) assert.ok(!refused(l), `${l} must pass`);
  }
});

test('the English homographs the plan keeps out of the lexicon pass, alone and as identifier segments', () => {
  // The contracts of the verifier family keep their English name; the folder of the map and its URL are out of scope.
  const verifier = f('Verif', 'ier'), map = f('car', 'te');
  const lines = [
    `contract SanctionsGroth16${verifier} {`, `const v = new HolderKycGroth16${verifier}();`, `the ${verifier.toLowerCase()} answers`,
    `${verifier.toLowerCase()}Value`, `node --test docs/${map}/run.test.mjs`, `fetch('/concept/${map}/')`,
    `import { reduce } from './docs/${map}/reducer.js';`,
  ];
  for (const l of lines) assert.ok(!refused(l), `${l} must pass`);
});

// The second round of the lexicon (2026-12-15) dropped six candidates: four read as English words, two as technical
// names. Each is locked as never refused, alone, as an identifier segment and in its legitimate sense, so a regression
// that adds one back to the lexicon fails this file.
const DROPPED_ROUND2 = ['communes', 'pastilles', 'poses', 'sous', 'libre', 'dispo'];

test('the round-2 dropped words are never refused, alone and as identifier segments', () => {
  for (const w of DROPPED_ROUND2) {
    for (const l of [w, cap(w), UP(w), `${w}Value`, `value${cap(w)}`, `value_${w}`, `${UP(w)}_VALUE`, `data-${w}-value`]) {
      assert.ok(!refused(l), `${l} must pass`);
    }
  }
});

test('the round-2 dropped words pass in their English or technical sense', () => {
  const lines = [
    'the rural communes of the region', 'a tin of mint pastilles', 'the model poses a question',
    'the sous-chef runs the kitchen', 'export the deck with LibreOffice', 'free and libre software',
    'the dispo flag of the record',
  ];
  for (const l of lines) assert.ok(!refused(l), `${l} must pass`);
});

test('encoded data passes even with a lexicon word in it as a camel segment: a KERI identifier, a base64 run, an EIP-55 address', () => {
  // A KERI AID of this tree (scripts/demo/record-generation.test.mjs), a French word written over 5 of its 44 characters.
  const AID = 'EE5Cp9A0qLhGiRnD8E1xwkudKZKMLzhyzwnHmp7Zgkpu';
  const aid = AID.slice(0, 11) + cap(W.node) + AID.slice(16);
  assert.ok(aid.length === 44 && aid.startsWith('E'), 'the KERI fixture keeps its shape');
  // An npm integrity of this tree's lock (sha512, base64), a French word written over 6 characters of its longest run.
  const SRI = 'sha512-gbKGcRUYIjA3/zCCNaWDciTMFI0dCkvou3TL8Zmy5Nc7sJ47a0jtOeZoTaMxkuqRo9cRhjOdZJXegxYE5FN/xw==';
  const at = SRI.indexOf('Nc7sJ4');
  const sri = SRI.slice(0, at) + cap(W.balances) + SRI.slice(at + 6);
  assert.equal(sri.length, SRI.length, 'the base64 fixture keeps its length');
  // An EIP-55 address of this tree (deployments/11155111-sanctions-wrapper.json), its checksum verified with ethers'
  // getAddress. Hex digits spell no lexicon word, so it holds none: it locks addresses as never refused.
  const ADDR = '0x9b4Abe496A3F387d2D7723915844C9bEF96C7a26';
  const lines = [
    `    holderAid: '${aid}',`,
    `<script src="vendor/qrcode.js" integrity="${sri}" crossorigin="anonymous"></script>`,
    `  "policyManager": "${ADDR}",`,
  ];
  for (const l of lines) assert.ok(!refused(l), `encoded data is refused: ${l}`);
  // Controls: the same words in short tokens are refused, so the passes above are the skip, not a missing word.
  assert.ok(refused(`    holderAid: '${aid.slice(8, 20)}',`), 'the word of the KERI fixture, in a short token, passes');
  assert.ok(refused(`const v = '${sri.slice(at - 4, at + 9)}';`), 'the word of the base64 fixture, in a short token, passes');
  for (const l of lines) assert.deepEqual(idHits(l), [], `identifierHits reads encoded data: ${l}`);
});

test('a code identifier carrying digits is not encoded data: a French segment in it is refused', () => {
  twoSided([
    ['contract ERC20TransferExtractor {', `contract ERC20${cap(W.provider)}Extractor {`],
    ['bytes32[] memory r = vm.parseJsonBytes32Array(raw, key);', `bytes32[] memory r = vm.parse${cap(W.balances)}Bytes32Array(raw, key);`],
    ['interface ILayerZeroEndpointV2 {', `interface ILayerZero${cap(W.node)}EndpointV2 {`],
  ]);
});

test('the identifier mode skips the internal service paths, and judges the exposure surface and commit messages', () => {
  const line = `const ${W.node}Id = ${W.provider}For(chainId);`;
  for (const rel of ['server/src/config.ts', 'app/src/pages/Home.tsx', 'vlei/attester/attester.mjs', 'zk/sanctions/tree.go']) {
    assert.ok(!refused(line, rel), `${rel} must not be refused`);
  }
  assert.ok(refused(line, 'examples/corridor-fx/txutil.mjs'), 'the exposure surface is refused');
  assert.ok(refused(`refactor(txutil): rename ${W.provider}X to providerFor`, ''), 'a commit message is judged');
});

// The six groups of exact forms the owner added to the deferred list (2026-12-15): each exact form passes, and the same
// French word glued anywhere else stays refused (for example a local nodeId or a chain target in French).
test('owner group 1, the Unit B names: the workshop prefix before a capital and the three Unit B helpers pass; the words elsewhere are refused', () => {
  const A = cap(W.workshop);
  const exact = [
    `      "artifact": "${A}Policies.sol:${A}Ids"`,
    `contract ${A}ZkSanctionsWrapperPolicy is IPolicy {`,
    `import {I${A}Identity} from "./I${A}Identity.sol";`,
    `// the legacy Pose${cap(W.hardened)} step ids left this list, the script no longer taking them.`,
    `import { ${W.path}Sur } from '../../scripts/with-key.mjs';`,
    `  try { real = ${W.path}Sur(given); } catch (e) { refuse(e.message); }`,
    `  try { file = ${W.file}Sur(join(ROOT, MODULES_RECORD)); } catch (e) { throw e; }`,
  ];
  for (const l of exact) assert.ok(!refused(l), `an exact form of group 1 is refused: ${l}`);
  const glued = [
    `const owner${A} = deployments.owner;`,
    `const ${W.hardened}Policy = true;`,
    `const ${W.path}From = (folder) => folder;`,
    `const ${W.file}Path = join(ROOT, name);`,
  ];
  for (const l of glued) assert.ok(refused(l), `a group 1 word glued elsewhere passes: ${l}`);
});

test('owner group 2, the key helper of Unit B: its exact name passes; its two words glued elsewhere are refused', () => {
  const name = `${W.key}${cap(W.since)}`;
  const exact = [
    `import { ${name} } from "./examples/corridor-fx/key-file.mjs";`,
    `export function ${name}(spec) {`,
    `import { ${name} as keyFromAttester } from '../../vlei/attester/attester.mjs';`,
  ];
  for (const l of exact) assert.ok(!refused(l), `the exact form of group 2 is refused: ${l}`);
  for (const l of [`export function ${W.key}FromFile(spec) {`, `const ${W.since}Block = 0;`]) {
    assert.ok(refused(l), `a group 2 word glued elsewhere passes: ${l}`);
  }
});

test('owner group 3, the vLEI state folder: as a path and as a quoted path component it passes; the word elsewhere is refused', () => {
  const dir = `.${W.state}`;
  const exact = [
    `[ -d vlei/${dir} ] && [ ! -L vlei/${dir} ] || refuse "vlei/${dir} is not a directory"`,
    `const localRoot = readJson(join(VLEI, '${dir}', 'keys.json'))?.aids || null;`,
    `  mkdirSync(join(t, 'vlei', '${dir}'), { mode: 0o700 });`,
  ];
  for (const l of exact) assert.ok(!refused(l), `an exact form of group 3 is refused: ${l}`);
  for (const l of [`const ${W.state}Dir = join(VLEI, 'keys');`, `const ${W.state}_file = 'keys.json';`]) {
    assert.ok(refused(l), `a group 3 word glued elsewhere passes: ${l}`);
  }
});

test('owner group 4, the service keys read as properties: the exact forms pass; the words glued elsewhere, or on another object, are refused', () => {
  const exact = [
    `if (op && op.${W.node}) out.push(op.${W.node}.preValidationId);`,
    `const chainName = (x) => (x && x.${W.chain}) || CHAINS[x && x.chainId];`,
    `if (!m || typeof m !== 'object' || typeof m.${W.step} !== 'string') return [];`,
    `    seq: ++seq, kind, source: { type: raw.${W.step}, raw },`,
    `const head = health.hoodi?.${W.block} ?? '?';`,
    `const head = health.hoodi.${W.block};`,
  ];
  for (const l of exact) assert.ok(!refused(l), `an exact form of group 4 is refused: ${l}`);
  const glued = [
    `const ${W.node}Id = op.preValidationId;`,
    `const ${W.chain}${cap(W.target)} = 6565;`,
    `const ${W.step}Index = 0;`,
    `const ${W.block}Height = 0;`,
    `const id = op.${W.node}Id;`,
    `const head = health.sepolia.${W.block};`,
  ];
  for (const l of glued) assert.ok(refused(l), `a group 4 word glued elsewhere passes: ${l}`);
});

test('owner group 5, the settlement node keys: as property access, object key and quoted key they pass; the words glued elsewhere are refused', () => {
  const [P, R, D] = [W.bridge, W.back, W.deposit];
  const exact = [
    `for (const side of [legs.${P}, legs.${P}Dest]) {`,
    `if (!b || !b.${D}Tx) continue;`,
    `if (legs.${P}?.${R}?.${D}Tx) push(legs.${P}.${R}.${D}Tx, legs.${P}.${R}.${D}${cap(W.block)});`,
    `const legs = { ${P}: { ${D}Tx: H1, ${D}${cap(W.block)}: 2074052 }, ${P}Dest: { ${R}: { ${D}Tx: H2 }, ${R}${cap(W.error)}: 'transaction execution reverted' } };`,
    `const back = dir === '${R}';`,
    `const leg = side['${R}'];`,
    `  "${P}Dest": { "${R}": { "${D}Tx": "0x01" } },`,
  ];
  for (const l of exact) assert.ok(!refused(l), `an exact form of group 5 is refused: ${l}`);
  const glued = [
    `const ${P}Fee = 1n;`,
    `let ${R}Count = 0;`,
    `const ${D}Hash = b.hash;`,
    `const src = legs.${P}Src;`,
  ];
  for (const l of glued) assert.ok(refused(l), `a group 5 word glued elsewhere passes: ${l}`);
});

test('owner group 6, the quoted verdict value: it passes; the word glued elsewhere is refused', () => {
  const exact = `        if (d.verdict === '${UP(W.gap)}') return [make(d.runId, e.at, 'refusal', label, { outcome: 'failed' }, e)];`;
  assert.ok(!refused(exact), 'the exact form of group 6 is refused');
  for (const l of [`  const COLUMN=265, MARGIN=22, ${UP(W.gap)}_MAX=320;`, `let ${W.gap}Min = 22;`]) {
    assert.ok(refused(l), `a group 6 word glued elsewhere passes: ${l}`);
  }
});

test('empty, separator-only and oversized lines: judged quickly, a French segment found at the far end', () => {
  for (const l of ['', ' ', '_-_-__--', '0123456789', '()[]{};', '0x', 'x']) assert.ok(!refused(l), `${JSON.stringify(l)} must pass`);
  assert.ok(refused(`__${W.node}__`), 'a French segment between separators is refused');
  const started = Date.now();
  const big = 'providerFor(chainId) + balances_before; '.repeat(25000); // one million characters, a minified line
  assert.ok(!refused(big), 'a long English line passes');
  assert.ok(refused(big + `${W.provider}X`), 'a French segment at the end of a long line is refused');
  assert.ok(!refused('aB3xY9'.repeat(50000)), 'one token of 300000 characters shaped like encoded data passes');
  assert.ok(!refused('ProviderFor'.repeat(30000)), 'one camelCase token of 330000 characters passes');
  assert.ok(Date.now() - started < 10000, 'the long lines are judged within ten seconds');
});

test('an accented or zero-width-split French identifier is refused once normalized', () => {
  const accented = `const ${String.fromCharCode(0xe9)}${W.step.slice(1)}Id = 1;`;
  const split = `const ${W.provider.slice(0, 5)}${String.fromCharCode(0x200b)}${W.provider.slice(5)}X = 1;`;
  assert.ok(refused(normalize(accented)), 'the accented segment is refused once normalized');
  assert.ok(refused(normalize(split)), 'the zero-width-split segment is refused once normalized');
});

test('identifierHits(line) returns the lexicon words found in the identifiers of a line', () => {
  assert.deepEqual(idHits(`const ${W.provider}X = 1;`), [W.provider], 'one glued word, lower-cased');
  const h = idHits(`const ${W.node}Id = ${W.balances}_before + ${UP(W.chains)}.length; // .${W.panels}-grid`);
  for (const w of [W.node, W.balances, W.chains, W.panels]) assert.ok(h.includes(w), `identifierHits misses a word of ${w.length} letters`);
  assert.deepEqual(idHits('const nodeId = balances_before + CHAINS.length; // .panels-grid'), [], 'English identifiers hold no word');
  assert.deepEqual(idHits(''), [], 'an empty line holds no word');
});

test('self-check: the french rule, both modes, refuses no line of the index blobs of its own files', () => {
  const files = indexFiles().filter((e) => RULE_FILES.includes(e.rel));
  assert.deepEqual(files.map((e) => e.rel).sort(), [...RULE_FILES].sort(), 'the three rule files are in the index');
  const found = [];
  for (const e of files) {
    assert.ok(!e.buf.includes(0), `${e.rel} is text`);
    normalize(e.buf.toString('utf8')).split('\n').forEach((l, i) => { if (refused(l, e.rel)) found.push(`${e.rel}:${i + 1}`); });
  }
  assert.deepEqual(found, [], 'lines the french rule refuses in its own files (path:line)');
});

test('self-check: identifierHits finds no lexicon word, deferred forms included, in the index blobs of this file and surface-rules.mjs', () => {
  const files = indexFiles().filter((e) => e.rel === RULE_FILES[0] || e.rel === RULE_FILES[2]);
  assert.equal(files.length, 2, 'both files are in the index');
  const found = [];
  for (const e of files) {
    normalize(e.buf.toString('utf8')).split('\n').forEach((l, i) => { const n = idHits(l).length; if (n) found.push(`${e.rel}:${i + 1} (${n})`); });
  }
  assert.deepEqual(found, [], 'lines holding a lexicon word (path:line, count)');
});
