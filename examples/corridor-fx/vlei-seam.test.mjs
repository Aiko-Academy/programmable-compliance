// SPDX-License-Identifier: AGPL-3.0
// Seam witness: examples/corridor-fx/live-pass.mjs calls vlei/attester/attester.mjs, and no other
// test checks that both sides name the same keys (vlei-pass.test.mjs imports only the ABIs; attester.test.mjs needs
// anvil, forge and the KERI ecosystem). This test reads both files as they are STAGED (the index blobs, never the working
// copy) and never imports the attester. Three contracts:
//   1. every key live-pass passes to attester() (in attestInCache, and through its `...args` spread in vleiPayer and
//      vleiBeneficiary) is a name attester() destructures in its parameter object (in `{ key: local }`, the key counts);
//   2. the keys live-pass reads on an attestation result (`signed`, `report`) are keys of every return of attester();
//   3. every name live-pass imports from the attester is an attester export.
// Full-path trust: the root comes from `git rev-parse --show-toplevel` run in this file's own folder (never the cwd, the
// environment or argv); entries from `git ls-files -s -z`; blobs by id through one `git cat-file --batch`; links (120000)
// and submodules (160000) are never read; an entry that cannot be read fails the test naming its path, never its content.
// git runs with PATH and HOME only from the caller, no global or system configuration, and no fsmonitor.
//
// The parser is one masking pass and a few regexes over the source text, not a JavaScript parser. Its limits; each makes
// the test fail loudly (a "beyond the seam parser" error, or a red naming a key) rather than pass:
//   - masking knows quotes, template literals (substitutions included), comments and regex literals; a regex literal is
//     told from a division by the character before it (after `)`, `]`, a name or a literal it is a division), so an odd
//     division or regex can mislead it;
//   - code inside a template substitution is read like other code; a comma operator at its top would split the item
//     that holds the template, so the property read there is refused;
//   - an argument passed to the attester must be one object literal; a spread in it must name a plain parameter of the
//     nearest enclosing `function` declaration (arrow functions are not seen), and every caller of that function must
//     pass an object literal at that position; a variable, a computed key or a spread of anything else is refused;
//   - the attester's local name and the spreading function may only be called, never passed around as values;
//   - attester()'s parameter must be one object pattern without a rest element;
//   - every `return` in attester()'s body counts, nested functions included, and must return an object literal with no
//     spread at its top;
//   - live-pass imports the attester by named imports only; a namespace, default, bare or dynamic import is refused;
//   - an export statement with several declarators counts its first name only (the others read as missing exports).
// Run: node --test examples/corridor-fx/vlei-seam.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { accessSync, statSync, constants } from 'node:fs';
import { join, dirname, delimiter, isAbsolute, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const LIVE_PASS = 'examples/corridor-fx/live-pass.mjs';
const ATTESTER = 'vlei/attester/attester.mjs';
/** The attester export live-pass calls for each attestation: attester(), whose one parameter is an object. */
const ATTEST_FN = 'attester';
/** The keys live-pass reads on an attestation result before anything else: `report`, the attester's report, and
 *  `signed`, whether a proof exists. Each must be a key of every return of attester(). */
const RESULT_KEYS = ['signed', 'report'];
/** The functions through which live-pass reaches attester() (attestInCache, called by vleiPayer and vleiBeneficiary):
 *  the walk back from the call must reach all. */
const CALLERS = ['attestInCache', 'vleiPayer', 'vleiBeneficiary'];

// ── reading the index ──────────────────────────────────────────────────────────────────────────────────────────
const GIT_OVERRIDES = ['-c', 'core.fsmonitor=false', '-c', 'core.excludesFile=/dev/null', '-c', 'core.attributesFile=/dev/null'];

function git(args, { cwd, input } = {}) {
  const bin = (process.env.PATH ?? '').split(delimiter).filter((d) => isAbsolute(d)).map((d) => join(d, 'git'))
    .find((p) => { try { accessSync(p, constants.X_OK); return statSync(p).isFile(); } catch { return false; } });
  if (!bin) throw new Error('no git in the absolute folders of PATH: the staged seam cannot be read');
  const env = { GIT_NO_LAZY_FETCH: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_OPTIONAL_LOCKS: '0' };
  for (const k of ['PATH', 'HOME']) if (process.env[k] !== undefined) env[k] = process.env[k];
  return spawnSync(bin, [...GIT_OVERRIDES, ...args], { cwd, input, env, maxBuffer: 1 << 28 });
}

/** The staged entries of the work tree this file lies in: { root, entries: [{ mode, id, stage, rel }] }. */
function index() {
  const top = git(['rev-parse', '--show-toplevel'], { cwd: HERE });
  if (top.status !== 0) throw new Error(`git rev-parse --show-toplevel failed in the folder of this test (${HERE})`);
  const root = top.stdout.toString('utf8').replace(/\n$/, '');
  const ls = git(['-C', root, 'ls-files', '-s', '-z']);
  if (ls.status !== 0) throw new Error(`git ls-files -s -z failed in ${root}`);
  const entries = [];
  for (const rec of ls.stdout.toString('utf8').split('\0')) {
    if (!rec) continue;
    const tab = rec.indexOf('\t');
    const [mode, id, stage] = rec.slice(0, tab).split(' ');
    entries.push({ mode, id, stage, rel: rec.slice(tab + 1) });
  }
  return { root, entries };
}

/** The staged text of each path in `rels`. Throws naming the path, never its content, when the entry is absent, a link,
 *  a submodule, in conflict, missing from the object store, not a blob, or binary (it holds a NUL). */
function stagedSources(rels) {
  const { root, entries } = index();
  const wanted = new Map();
  for (const rel of rels) {
    const own = entries.filter((e) => e.rel === rel);
    if (!own.length) throw new Error(`${rel}: not in the index of ${root}, so the seam cannot be read`);
    if (own.some((e) => e.stage !== '0')) throw new Error(`${rel}: in conflict in the index, so the seam cannot be read`);
    const [e] = own;
    if (e.mode === '120000') throw new Error(`${rel}: a link in the index (mode 120000), never read`);
    if (e.mode === '160000') throw new Error(`${rel}: a submodule in the index (mode 160000), never read`);
    wanted.set(rel, e.id);
  }
  const ids = [...new Set(wanted.values())];
  const r = git(['-C', root, 'cat-file', '--batch'], { input: ids.join('\n') + '\n' });
  const blobs = new Map();
  if (r.status === 0) {
    const out = r.stdout;
    let pos = 0;
    for (const id of ids) {
      const nl = out.indexOf(10, pos);
      if (nl < 0) break;
      const head = out.subarray(pos, nl).toString('utf8').split(' ');
      pos = nl + 1;
      if (head.length < 3) continue; // "<id> missing"
      const size = Number(head[2]);
      if (head[1] === 'blob') blobs.set(id, out.subarray(pos, pos + size));
      pos += size + 1;
    }
  }
  const texts = {};
  for (const [rel, id] of wanted) {
    const b = blobs.get(id);
    if (!b) throw new Error(`${rel}: its staged blob could not be read through git cat-file --batch`);
    if (b.includes(0)) throw new Error(`${rel}: its staged blob holds a NUL byte (binary), never read as source`);
    texts[rel] = b.toString('utf8');
  }
  return texts;
}

// ── the parser ─────────────────────────────────────────────────────────────────────────────────────────────────
class BeyondParser extends Error {}
const lineOf = (raw, at) => raw.slice(0, at).split('\n').length;
const where = (src, at) => `${src.rel}:${lineOf(src.raw, at)}`;
const beyond = (src, what, at) => new BeyondParser(`${at === undefined ? src.rel : where(src, at)}: ${what}; this is beyond `
  + 'the seam parser (its limits head examples/corridor-fx/vlei-seam.test.mjs), so the seam cannot be judged');
const NAME = '[A-Za-z_$][\\w$]*';
const OPEN = '([{', CLOSE = ')]}';
const REGEX_AFTER = new Set(['return', 'typeof', 'case', 'do', 'else', 'in', 'of', 'void', 'yield', 'await', 'delete', 'instanceof', 'new', 'throw']);
const escapeName = (n) => n.replace(/\$/g, '\\$');

/** The source with the same length, where comments and the inside of every string, template text and regex literal
 *  become spaces (newlines kept): brackets, commas and names left are code, at the same indexes as in `raw`. */
function source(rel, raw) {
  const src = { rel, raw };
  const out = raw.split('');
  const blank = (a, b) => { for (let k = a; k < b; k++) if (out[k] !== '\n') out[k] = ' '; };
  let i = 0;
  const quoted = (q) => { // from the opening quote; leaves i after the closing one
    const start = i;
    for (i++; i < raw.length; i++) {
      if (raw[i] === '\\') { i++; continue; }
      if (raw[i] === q) { blank(start + 1, i); i++; return; }
      if (raw[i] === '\n') break;
    }
    throw beyond(src, 'an unterminated string', start);
  };
  const regex = () => {
    const start = i;
    let inClass = false;
    for (i++; i < raw.length; i++) {
      const c = raw[i];
      if (c === '\\') { i++; continue; }
      if (c === '\n') break;
      if (c === '[') inClass = true;
      else if (c === ']') inClass = false;
      else if (c === '/' && !inClass) { blank(start + 1, i); i++; while (/[a-z]/.test(raw[i] ?? '')) i++; return; }
    }
    throw beyond(src, 'an unterminated regex literal (or a division read as one)', start);
  };
  const template = () => {
    const start = i;
    for (i++; i < raw.length;) {
      const c = raw[i];
      if (c === '\\') { blank(i, i + 2); i += 2; continue; }
      if (c === '`') { i++; return; }
      if (c === '$' && raw[i + 1] === '{') { blank(i, i + 2); i += 2; code(true); blank(i, i + 1); i++; continue; }
      blank(i, i + 1); i++;
    }
    throw beyond(src, 'an unterminated template literal', start);
  };
  function code(inSubstitution) { // returns at the `}` closing a template substitution, or at the end of the text
    let depth = 0, last = '', word = '';
    while (i < raw.length) {
      const c = raw[i];
      if (c === '/' && raw[i + 1] === '/') { let j = raw.indexOf('\n', i); if (j < 0) j = raw.length; blank(i, j); i = j; continue; }
      if (c === '/' && raw[i + 1] === '*') {
        const j = raw.indexOf('*/', i + 2);
        if (j < 0) throw beyond(src, 'an unterminated comment', i);
        blank(i, j + 2); i = j + 2; continue;
      }
      if (c === '\'' || c === '"') { quoted(c); last = 'x'; word = ''; continue; }
      if (c === '`') { template(); last = 'x'; word = ''; continue; }
      if (c === '/' && (word ? REGEX_AFTER.has(word) : !(last === 'x' || last === ')' || last === ']'))) { regex(); last = 'x'; word = ''; continue; }
      if (/[\w$]/.test(c)) { const j = /^[\w$]+/.exec(raw.slice(i, i + 200))[0].length; word = raw.slice(i, i + j); last = 'x'; i += j; continue; }
      if (inSubstitution && c === '{') depth++;
      if (inSubstitution && c === '}') { if (depth === 0) return; depth--; }
      if (!/\s/.test(c)) { last = c; word = ''; }
      i++;
    }
    if (inSubstitution) throw beyond(src, 'an unterminated template substitution', i - 1);
  }
  code(false);
  src.code = out.join('');
  return src;
}

/** The index of the bracket closing the one at `open`. */
function closing(src, open) {
  const stack = [];
  for (let i = open; i < src.code.length; i++) {
    const c = src.code[i], k = OPEN.indexOf(c);
    if (k >= 0) stack.push(CLOSE[k]);
    else if (CLOSE.includes(c)) {
      if (stack.pop() !== c) throw beyond(src, `an unbalanced ${c}`, i);
      if (!stack.length) return i;
    }
  }
  throw beyond(src, 'an unclosed bracket', open);
}

/** The comma-separated items between the brackets at `open` and `close`, as trimmed { from, to } ranges. */
function items(src, open, close) {
  const out = [];
  let depth = 0, from = open + 1;
  const push = (to) => {
    let a = from, b = to;
    while (a < b && /\s/.test(src.code[a])) a++;
    while (b > a && /\s/.test(src.code[b - 1])) b--;
    if (a < b) out.push({ from: a, to: b });
  };
  for (let i = open + 1; i < close; i++) {
    const c = src.code[i];
    if (OPEN.includes(c)) depth++;
    else if (CLOSE.includes(c)) depth--;
    else if (c === ',' && depth === 0) { push(i); from = i + 1; }
  }
  push(close);
  return out;
}

/** The properties of the object literal or pattern at `open`: [{ key, at }] or [{ spread, at }]. */
function properties(src, open) {
  if (src.code[open] !== '{') throw beyond(src, 'an object literal expected', open);
  return items(src, open, closing(src, open)).map(({ from, to }) => {
    const text = src.code.slice(from, to);
    let m;
    if ((m = new RegExp(`^\\.\\.\\.\\s*(${NAME})$`).exec(text))) return { spread: m[1], at: from };
    if ((m = new RegExp(`^(${NAME})\\s*(?::|=(?![=>])|$)`).exec(text))) return { key: m[1], at: from };
    if ((m = /^(['"])\s*\1\s*:/.exec(text))) { // a quoted key: blank in the code view, read in the raw text
      const key = src.raw.slice(from + 1, from + text.indexOf(m[1], 1));
      if (!key.includes('\\')) return { key, at: from };
    }
    throw beyond(src, text.startsWith('...') ? 'a spread of an expression' : 'a computed, numeric, escaped or method key', from);
  });
}

/** Every `function NAME(...) {...}` declaration: { name, pOpen, pClose, bOpen, bClose }. Arrow functions are not seen. */
function functions(src) {
  return [...src.code.matchAll(new RegExp(`\\bfunction\\b\\s*\\*?\\s*(${NAME})\\s*\\(`, 'g'))].map((m) => {
    const pOpen = m.index + m[0].length - 1, pClose = closing(src, pOpen);
    const body = /^\s*\{/.exec(src.code.slice(pClose + 1));
    if (!body) throw beyond(src, `function ${m[1]} without a body after its parameters`, pOpen);
    const bOpen = pClose + body[0].length;
    return { name: m[1], pOpen, pClose, bOpen, bClose: closing(src, bOpen) };
  });
}

/** Every direct call `name(...)`: [{ at, open, close }]. The declaration and the ranges in `except` are passed over;
 *  any other use of the name is refused. */
function calls(src, name, except = []) {
  const out = [];
  for (const m of src.code.matchAll(new RegExp(`(?<![\\w$.])${escapeName(name)}(?![\\w$])`, 'g'))) {
    if (except.some(([a, b]) => m.index >= a && m.index <= b)) continue;
    if (/\bfunction\s*\*?\s*$/.test(src.code.slice(Math.max(0, m.index - 40), m.index))) continue;
    const paren = /^\s*\(/.exec(src.code.slice(m.index + name.length));
    if (!paren) throw beyond(src, `${name} used other than by a direct call`, m.index);
    const open = m.index + name.length + paren[0].length - 1;
    out.push({ at: m.index, open, close: closing(src, open) });
  }
  return out;
}

/** The named imports of `target` in `src`: { list: [{ imported, local, at }], spans: [[open, close]] }. */
function importsOf(src, target) {
  const list = [], spans = [];
  const resolves = (q) => {
    const spec = src.raw.slice(q + 1, src.code.indexOf(src.code[q], q + 1));
    return spec.startsWith('.') && posix.normalize(posix.join(posix.dirname(src.rel), spec)) === target;
  };
  for (const m of src.code.matchAll(/\bfrom\s*(['"])/g)) {
    const q = m.index + m[0].length - 1;
    if (!resolves(q)) continue;
    const head = /\bimport\s*\{[^{}]*\}\s*from\s*['"]$/.exec(src.code.slice(Math.max(0, q - 4000), q + 1));
    if (!head) throw beyond(src, `an import of ${target} other than named imports`, m.index);
    const open = q + 1 - head[0].length + head[0].indexOf('{'), close = closing(src, open);
    spans.push([open, close]);
    for (const { from, to } of items(src, open, close)) {
      const n = new RegExp(`^(${NAME})(?:\\s+as\\s+(${NAME}))?$`).exec(src.code.slice(from, to));
      if (!n) throw beyond(src, `an import specifier the parser does not read`, from);
      list.push({ imported: n[1], local: n[2] ?? n[1], at: from });
    }
  }
  for (const m of src.code.matchAll(/\bimport\s*\(?\s*(['"])/g)) {
    if (resolves(m.index + m[0].length - 1)) throw beyond(src, `a dynamic or bare import of ${target}`, m.index);
  }
  return { list, spans };
}

/** The names `src` exports. Every `export` keyword must be one of the forms read here. */
function exportsOf(src) {
  const names = new Set();
  let read = 0;
  const decl = new RegExp(`\\bexport\\s+(?:default\\b|(?:async\\s+)?function\\b\\s*\\*?\\s*(${NAME})|class\\s+(${NAME})|(?:const|let|var)\\s+(${NAME})\\s*=)`, 'g');
  for (const m of src.code.matchAll(decl)) { names.add(m[1] ?? m[2] ?? m[3] ?? 'default'); read++; }
  for (const m of src.code.matchAll(/\bexport\s*\{/g)) {
    const open = m.index + m[0].length - 1;
    for (const { from, to } of items(src, open, closing(src, open))) {
      const n = new RegExp(`^(${NAME})(?:\\s+as\\s+(${NAME}))?$`).exec(src.code.slice(from, to));
      if (!n) throw beyond(src, 'an export specifier the parser does not read', from);
      names.add(n[2] ?? n[1]);
    }
    read++;
  }
  if (read !== [...src.code.matchAll(/\bexport\b/g)].length) throw beyond(src, 'an export form the parser does not read (export *, or a destructuring)');
  return names;
}

/** attester()'s side: the names its parameter destructures, and the keys of each of its returns. */
function attesterContract(src) {
  const decls = functions(src).filter((f) => f.name === ATTEST_FN);
  if (decls.length !== 1) throw beyond(src, `${decls.length} declarations of function ${ATTEST_FN}() where one is expected`);
  const [f] = decls;
  const params = items(src, f.pOpen, f.pClose);
  if (params.length !== 1 || src.code[params[0].from] !== '{') throw beyond(src, `${ATTEST_FN}() does not take one object pattern`, f.pOpen);
  const pattern = properties(src, params[0].from);
  const rest = pattern.find((p) => 'spread' in p);
  if (rest) throw beyond(src, `a rest element in the parameter of ${ATTEST_FN}()`, rest.at);
  const returns = [];
  for (const m of src.code.slice(f.bOpen, f.bClose).matchAll(/\breturn\b\s*/g)) {
    const at = f.bOpen + m.index, open = at + m[0].length;
    if (src.code[open] !== '{') throw beyond(src, `a return of ${ATTEST_FN}() that is not an object literal`, at);
    const props = properties(src, open);
    const spread = props.find((p) => 'spread' in p);
    if (spread) throw beyond(src, `a spread at the top of an object ${ATTEST_FN}() returns`, spread.at);
    returns.push({ at, keys: new Set(props.map((p) => p.key)) });
  }
  if (!returns.length) throw beyond(src, `no return in ${ATTEST_FN}()`, f.bOpen);
  return { at: f.pOpen, names: new Set(pattern.map((p) => p.key)), returns };
}

/** live-pass's side: every key it passes to the attester's local name, with the function it is written in. */
function passedKeys(src, local, importSpans) {
  const fns = functions(src);
  const enclosing = (at) => fns.filter((f) => f.bOpen < at && at < f.bClose).sort((a, b) => b.bOpen - a.bOpen)[0];
  const keys = [], reached = new Set();
  const walk = (open, depth) => {
    const fn = enclosing(open);
    if (fn) reached.add(fn.name);
    for (const p of properties(src, open)) {
      if (!('spread' in p)) { keys.push({ name: p.key, fn: fn ? fn.name : '(top level)', at: p.at }); continue; }
      if (!fn) throw beyond(src, `a spread of ${p.spread} outside any function declaration`, p.at);
      if (depth > 4) throw beyond(src, 'spreads nested more than four calls deep', p.at);
      const k = items(src, fn.pOpen, fn.pClose).map(({ from, to }) => src.code.slice(from, to)).indexOf(p.spread);
      if (k < 0) throw beyond(src, `a spread of ${p.spread}, which is not a plain parameter of ${fn.name}()`, p.at);
      const callers = calls(src, fn.name);
      if (!callers.length) throw beyond(src, `${fn.name}() spreads its parameter ${p.spread} but nothing calls it`, fn.pOpen);
      for (const c of callers) {
        const args = items(src, c.open, c.close);
        if (k >= args.length || src.code[args[k].from] !== '{') throw beyond(src, `a call of ${fn.name}() whose argument ${k + 1} is not an object literal`, c.at);
        walk(args[k].from, depth + 1);
      }
    }
  };
  const direct = calls(src, local, importSpans);
  if (!direct.length) throw beyond(src, `no call of ${local}(), the local name of ${ATTEST_FN}()`);
  for (const c of direct) {
    const args = items(src, c.open, c.close);
    if (args.length !== 1 || src.code[args[0].from] !== '{') throw beyond(src, `a call of ${local}() whose argument is not one object literal`, c.at);
    walk(args[0].from, 0);
  }
  return { keys, reached };
}

/** Both sides of the seam, from the two source texts. */
function seam(liveRaw, attesterRaw) {
  const live = source(LIVE_PASS, liveRaw), att = source(ATTESTER, attesterRaw);
  const imported = importsOf(live, ATTESTER);
  const fn = imported.list.find((n) => n.imported === ATTEST_FN);
  if (!fn) throw beyond(live, `no named import of ${ATTEST_FN} from ${ATTESTER}`);
  const exported = exportsOf(att);
  const contract = attesterContract(att);
  const { keys, reached } = passedKeys(live, fn.local, imported.spans);
  const resultMissing = [];
  for (const key of RESULT_KEYS) for (const r of contract.returns) if (!r.keys.has(key)) resultMissing.push({ name: key, at: r.at });
  return {
    live, att, contract, passed: keys, reached,
    reads: Object.fromEntries(RESULT_KEYS.map((k) => [k, [...live.code.matchAll(new RegExp(`\\.${k}\\b`, 'g'))].length])),
    passedMissing: keys.filter((k) => !contract.names.has(k.name)),
    resultMissing,
    importsMissing: imported.list.filter((n) => !exported.has(n.imported)).map((n) => ({ name: n.imported, at: n.at })),
  };
}

/** "name (place, place); name (place)" in first-seen order. */
function grouped(list, place) {
  const by = new Map();
  for (const x of list) by.set(x.name, [...(by.get(x.name) ?? []), place(x)]);
  return [...by].map(([n, ps]) => `${n} (${ps.join(', ')})`).join('; ');
}
const names = (list) => [...new Set(list.map((x) => x.name))];

/** The seam of the staged files, read once; a reading or parsing failure fails every test that needs it. */
let real;
function realSeam() {
  if (!real) {
    try {
      const texts = stagedSources([LIVE_PASS, ATTESTER]);
      real = { value: seam(texts[LIVE_PASS], texts[ATTESTER]) };
    } catch (error) { real = { error }; }
  }
  if (real.error) throw real.error;
  return real.value;
}

// ── the seam, over the staged files ────────────────────────────────────────────────────────────────────────────
test('every key live-pass passes to attester() is a name attester() destructures', () => {
  const s = realSeam();
  for (const fn of CALLERS) {
    assert.ok(s.reached.has(fn), `the walk back from the call of ${ATTEST_FN}() did not reach ${fn}() in ${LIVE_PASS}: the parser lost the seam`);
  }
  assert.deepEqual(names(s.passedMissing), [], `${ATTEST_FN}() at ${where(s.att, s.contract.at)} does not destructure `
    + `${names(s.passedMissing).length} key(s) live-pass passes to it: ${grouped(s.passedMissing, (k) => `${k.fn} at ${where(s.live, k.at)}`)}`);
});

test('the keys live-pass reads on an attestation result are keys of every return of attester()', () => {
  const s = realSeam();
  for (const key of RESULT_KEYS) {
    assert.ok(s.reads[key] > 0, `${LIVE_PASS} reads no .${key}: this test's RESULT_KEYS are stale`);
  }
  assert.deepEqual(names(s.resultMissing), [], `${ATTEST_FN}() at ${where(s.att, s.contract.at)} has returns without `
    + `${names(s.resultMissing).length} key(s) live-pass reads on its result: ${grouped(s.resultMissing, (r) => `missing in the return at ${where(s.att, r.at)}`)}`);
});

test('every name live-pass imports from the attester is an attester export', () => {
  const s = realSeam();
  assert.deepEqual(names(s.importsMissing), [], `${LIVE_PASS} imports names ${ATTESTER} does not export: `
    + grouped(s.importsMissing, (n) => where(s.live, n.at)));
});

// ── the parser on worked examples: it reads the real shapes, and it can say no ──────────────────────────────────
const LIVE_OK = [
  "import { attester as attest, PROOF_ABI, party as partyOf } from '../../vlei/attester/attester.mjs';",
  '// attest({ inComment: 1 }) is not a call',
  'async function cached(cache, id, args) {',
  "  if (!cache.has(id)) cache.set(id, await attest({ ...args, attesterKey: key('ATTESTER_KEY') }));",
  '  return cache.get(id);',
  '}',
  'async function payer(cache, uetr, { party = partyOf, amount = 5n } = {}) {',
  "  const r = await cached(cache, `payer|${party}|${uetr ? `u${uetr}` : '-'}`, {",
  "    name: party, uetr, amount, decimals: 18, assetSymbol: 'E,U}R', expectedLei: /[}'\"]/.test(uetr) ? `L${String(`E, I`)}` : null,",
  '  });',
  "  if (!r.signed) throw new Error(`refused: ${r.report.reasons.join(', ')}`);",
  '  return r.report.party;',
  '}',
].join('\n');
const ATTESTER_OK = [
  "export const PROOF_ABI = 'tuple(bytes16 uetr, address wallet)';",
  'export function party(id) { return { id }; }',
  "/** A doc comment with a brace }, a comma, and a return { signed } word. */",
  "export async function attester({ name: who, uetr, amount: value, decimals: places = 18, assetSymbol: symbol = 'E,U}R', attesterKey, expectedLei = null }) {",
  "  if (!who) return { signed: false, report: { reasons: ['no name, no attestation'] } };",
  '  const shown = `${value / 10n}/${places}`;',
  "  return { signed: true, proof: [uetr, shown, symbol, expectedLei, attesterKey], report: { party: who } };",
  '}',
].join('\n');

test('the parser reads a consistent seam of the real shape (spread through a cache, aliases, defaults, strings, regexes)', () => {
  const s = seam(LIVE_OK, ATTESTER_OK);
  assert.deepEqual(s.passed.map((k) => `${k.name}@${k.fn}`).sort(),
    ['amount@payer', 'assetSymbol@payer', 'attesterKey@cached', 'decimals@payer', 'expectedLei@payer', 'name@payer', 'uetr@payer']);
  assert.deepEqual([...s.contract.names].sort(), ['amount', 'assetSymbol', 'attesterKey', 'decimals', 'expectedLei', 'name', 'uetr']);
  assert.deepEqual(s.contract.returns.map((r) => [...r.keys]), [['signed', 'report'], ['signed', 'proof', 'report']]);
  assert.deepEqual([...s.reached].sort(), ['cached', 'payer']);
  assert.deepEqual([s.passedMissing, s.resultMissing, s.importsMissing], [[], [], []]);
});

test('the parser names every key, result key and import that does not cross the seam', () => {
  const att = [
    'export const PROOF_ABI = 1;',
    'export async function attester({ name: who, uetr, sum, key }) {',
    '  if (!who) return { signed: false, outcome: {} };',
    '  return { signed: true, proof: [uetr, sum, key], report: {} };',
    '}',
  ].join('\n');
  const s = seam(LIVE_OK, att);
  // the walk reads the spread first (the payer's literal), then the key written beside it
  assert.deepEqual(names(s.passedMissing), ['amount', 'decimals', 'assetSymbol', 'expectedLei', 'attesterKey']);
  assert.deepEqual(s.resultMissing.map((r) => `${r.name}@${lineOf(att, r.at)}`), ['report@3']);
  assert.deepEqual(s.importsMissing.map((n) => `${n.name}@${lineOf(LIVE_OK, n.at)}`), ['party@1']);
});

test('the parser refuses what it cannot judge, naming the place, rather than passing', () => {
  const imp = "import { attester as attest } from '../../vlei/attester/attester.mjs';\n";
  const att = 'export function attester({ name }) { return { signed: false, report: {} }; }';
  const cases = [
    ['empty sources', '', ''],
    ['an absurd text', '}}}{{{ ` unterminated', att],
    ['a rest element', `${imp}attest({ name: 1 });`, 'export function attester({ name, ...rest }) { return { signed: 1, report: rest }; }'],
    ['a return that is not an object literal', `${imp}attest({ name: 1 });`, 'export function attester({ name }) { const r = { signed: 1, report: name }; return r; }'],
    ['a variable argument', `${imp}const o = { name: 1 };\nattest(o);`, att],
    ['a computed key', `${imp}const k = 'name';\nattest({ [k]: 1 });`, att],
    ['a spread of a non-parameter', `${imp}function f() { const o = {}; return attest({ ...o }); }\nf();`, att],
    ['the attester passed as a value', `${imp}const g = attest;\ng({ name: 1 });`, att],
    ['a namespace import', "import * as a from '../../vlei/attester/attester.mjs';\na.attester({ name: 1 });", att],
    ['a dynamic import', "const { attester } = await import('../../vlei/attester/attester.mjs');\nattester({ name: 1 });", att],
    ['an unterminated string', `${imp}attest({ name: 'x });`, att],
  ];
  for (const [label, live, attester] of cases) {
    assert.throws(() => seam(live, attester), (e) => e instanceof BeyondParser && /beyond the seam parser/.test(e.message), label);
  }
});

test('an entry the index cannot give as source fails naming its path, never its content', () => {
  const absent = 'examples/corridor-fx/no-such-seam-file.mjs';
  assert.throws(() => stagedSources([LIVE_PASS, absent]), (e) => e.message.startsWith(`${absent}: not in the index`));
  const { entries } = index();
  const sub = entries.find((e) => e.mode === '160000');
  if (sub) assert.throws(() => stagedSources([sub.rel]), (e) => e.message === `${sub.rel}: a submodule in the index (mode 160000), never read`);
  const link = entries.find((e) => e.mode === '120000');
  if (link) assert.throws(() => stagedSources([link.rel]), (e) => e.message === `${link.rel}: a link in the index (mode 120000), never read`);
  const texts = stagedSources([LIVE_PASS]);
  assert.ok(texts[LIVE_PASS].includes(ATTESTER), `${LIVE_PASS} as staged names the attester's path`);
});
