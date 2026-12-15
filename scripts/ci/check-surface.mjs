#!/usr/bin/env node
// Surface gate of this public repository. Judges what is published, by blob id, never the working copy:
//   the tip   every entry of SURFACE_TREE (a commit) or, by default, of the index;
//   a range   with SURFACE_RANGE (rev-list arguments, for example "<before>..<tip>"), every commit of the range: its
//             author and committer (SURFACE_IDENTITY, default the public identity), its message, and every blob it
//             adds or changes, so a name added in one commit and removed in the next is still caught.
// Rules (scripts/ci/surface-rules.mjs, shared with the commit-msg hook, plus scripts/ci/surface-rules/*.mjs):
//   path rules (env, key and credential files, vLEI state, local environments), tracked symlinks, binaries outside
//   scripts/ci/surface-binaries.json (sha256 and licence), names in file and folder paths, and line rules (em dash,
//   tool traces, identity, partner, brand, fleet, secret), plus gitleaks, required unless SURFACE_GITLEAKS=0.
// Output: "REFUSED: <path or #index or commit>:<line> <rule>", never the matched text; a path that carries a refused
// name is shown by its index in the listing. Exit 1 on any refusal, 2 on a usage error.
//
// Baseline: scripts/ci/surface-baseline.json ([{ path, rule, count }]) tolerates measured old violations of the tip,
// refuses one more, refuses a stale entry, and refuses an entry absent from (or higher than) the baseline of
// SURFACE_BASELINE_REF (default origin/main; a reference without the file counts as an empty baseline; "none" skips
// the comparison and says so). Needles live in surface-rules.mjs, built from fragments.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadRules, lineHits, messageHits, NAME_RULE_NAMES } from './surface-rules.mjs';

const BASELINE_REL = 'scripts/ci/surface-baseline.json';
const BINARIES_REL = 'scripts/ci/surface-binaries.json';
const IDENTITY = process.env.SURFACE_IDENTITY ?? 'Aiko Academy <dev@aiko-academy.eu>';

function git(args, opts = {}) {
  return spawnSync('git', ['-C', ROOT, ...args], { maxBuffer: 1 << 30, ...opts });
}
const top = spawnSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' });
if (top.status !== 0) { console.error('check-surface: not inside a git work tree'); process.exit(2); }
const ROOT = top.stdout.trim();
const rules = await loadRules(dirname(fileURLToPath(import.meta.url)));
const nameRules = rules.line.filter((r) => NAME_RULE_NAMES.has(r.name));

/** Entries of a tree (`commit`) or of the index: [{ mode, sha, rel, valid }], paths kept as raw bytes until checked. */
function entries(commit) {
  const r = commit ? git(['ls-tree', '-r', '-z', '--full-tree', commit]) : git(['ls-files', '-s', '-z']);
  if (r.status !== 0) { console.error(`check-surface: cannot list ${commit ?? 'the index'}`); process.exit(2); }
  const out = [];
  let start = 0;
  const buf = r.stdout;
  for (let i = 0; i < buf.length; i++) {
    if (buf[i] !== 0) continue;
    const e = buf.subarray(start, i); start = i + 1;
    const tab = e.indexOf(9);
    const head = e.subarray(0, tab).toString('utf8').split(' ');
    const raw = e.subarray(tab + 1);
    const rel = raw.toString('utf8');
    out.push({ mode: head[0], sha: commit ? head[2] : head[1], rel, valid: Buffer.from(rel, 'utf8').equals(raw) });
  }
  return out;
}

/** Changed blobs of a commit against its first parent (all blobs for a root commit). */
function changed(commit) {
  const p = git(['rev-list', '--parents', '-n', '1', commit], { encoding: 'utf8' }).stdout.trim().split(' ');
  if (p.length < 2) return entries(commit);
  const r = git(['diff-tree', '-r', '-z', '--no-renames', p[1], commit]);
  const parts = r.stdout.toString('utf8').split('\0');
  const out = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    // ":<src mode> <dst mode> <src sha> <dst sha> <status>"
    const [, dstMode, , dstSha, status] = parts[i].split(/\s+/);
    if (status === 'D') continue;
    out.push({ mode: dstMode, sha: dstSha, rel: parts[i + 1], valid: true });
  }
  return out;
}

/** Blob contents by id, through one `git cat-file --batch`; null for a missing object. */
function readBlobs(shas) {
  const uniq = [...new Set(shas)];
  const map = new Map();
  if (!uniq.length) return map;
  const r = git(['cat-file', '--batch'], { input: uniq.join('\n') + '\n' });
  const out = r.stdout;
  let pos = 0;
  for (const sha of uniq) {
    const nl = out.indexOf(10, pos);
    const head = out.subarray(pos, nl).toString('utf8').split(' ');
    pos = nl + 1;
    if (head[1] === 'missing' || head.length < 3) { map.set(sha, null); continue; }
    const size = Number(head[2]);
    map.set(sha, out.subarray(pos, pos + size));
    pos += size + 1;
  }
  return map;
}

const refusals = [];
const notes = [];
const gitleaksFiles = [];

/** Judges a list of entries; `prefix` names the commit for a range; `tolerated` maps "path\trule" to a count. */
function judge(list, { prefix = '', binaries, tolerated, hits = null }) {
  const blobs = readBlobs(list.filter((e) => e.mode !== '160000').map((e) => e.sha));
  list.forEach((e, i) => {
    if (e.mode === '160000') return; // a submodule is its own repository, with its own gate
    const pathHits = e.valid ? lineHits(e.rel, '', nameRules) : [];
    const label = e.valid && !pathHits.length ? e.rel : `tracked path #${i + 1}`;
    const say = (s) => refusals.push(`${prefix}${s}`);
    if (!e.valid) say(`${label} unreadable-path`);
    for (const h of pathHits) say(`${label} path-${h}`);
    const b = basename(e.rel);
    const pr = rules.path.find((r) => r.test(e.rel, b));
    if (pr) { say(`${label} path (${pr.name})`); return; }
    if (e.mode === '120000') { say(`${label} symlink`); return; }
    const buf = blobs.get(e.sha);
    if (!buf) { say(`${label} unreadable`); return; }
    if (buf.includes(0)) {
      const a = binaries[e.rel];
      if (!(a && a.licence && createHash('sha256').update(buf).digest('hex') === a.sha256)) say(`${label} binary`);
      return;
    }
    gitleaksFiles.push({ rel: `${prefix ? `range/${prefix.split(' ')[1]}/` : 'tip/'}${e.rel}`, buf, label: `${prefix}${label}` });
    const local = new Map();
    buf.toString('utf8').split('\n').forEach((l, n) => {
      for (const h of lineHits(l, e.rel, rules.line)) {
        const k = `${e.rel}\t${h}`;
        if (!local.has(k)) local.set(k, []);
        local.get(k).push(n + 1);
      }
    });
    for (const [k, lines] of local) {
      if (hits) hits.set(k, lines);
      const keep = tolerated.get(k) ?? 0;
      for (const n of lines.slice(keep)) say(`${label}:${n} ${k.split('\t')[1]}`);
    }
  });
}

function jsonAt(list, rel, fallback) {
  const e = list.find((x) => x.rel === rel);
  if (!e) return fallback;
  const b = readBlobs([e.sha]).get(e.sha);
  return b ? JSON.parse(b.toString('utf8')) : fallback;
}

// ---- the tip ------------------------------------------------------------------------------------------------------
const tipRef = process.env.SURFACE_TREE || null;
const tip = entries(tipRef);
const binaries = jsonAt(tip, BINARIES_REL, {});
const baseline = jsonAt(tip, BASELINE_REL, []);
const tolerated = new Map(baseline.map((e) => [`${e.path}\t${e.rule}`, e.count]));
const tipHits = new Map();
judge(tip, { binaries, tolerated, hits: tipHits });
for (const e of baseline) {
  const actual = (tipHits.get(`${e.path}\t${e.rule}`) ?? []).length;
  if (actual < e.count) refusals.push(`${BASELINE_REL} baseline-stale ${e.path} ${e.rule} (${e.count} listed, ${actual} found: lower the entry)`);
}

// ---- the baseline against its reference ---------------------------------------------------------------------------
const refName = process.env.SURFACE_BASELINE_REF ?? 'origin/main';
if (refName === 'none') notes.push('baseline growth not checked (SURFACE_BASELINE_REF=none)');
else if (git(['rev-parse', '--verify', '--quiet', `${refName}^{commit}`]).status !== 0) refusals.push(`${BASELINE_REL} baseline-ref-missing (${refName})`);
else {
  const shown = git(['show', `${refName}:${BASELINE_REL}`], { encoding: 'utf8' });
  const before = new Map((shown.status === 0 ? JSON.parse(shown.stdout) : []).map((e) => [`${e.path}\t${e.rule}`, e.count]));
  for (const e of baseline) {
    const was = before.get(`${e.path}\t${e.rule}`);
    if (was === undefined || e.count > was) refusals.push(`${BASELINE_REL} baseline-grew ${e.path} ${e.rule} (the baseline only shrinks against ${refName})`);
  }
}

// ---- the range ------------------------------------------------------------------------------------------------------
const range = process.env.SURFACE_RANGE ? process.env.SURFACE_RANGE.split(/\s+/).filter(Boolean) : null;
let commitsRead = 0;
if (range) {
  const rl = git(['rev-list', '--reverse', ...range], { encoding: 'utf8' });
  if (rl.status !== 0) { console.error(`check-surface: bad range ${range.join(' ')}`); process.exit(2); }
  for (const c of rl.stdout.split('\n').filter(Boolean)) {
    commitsRead++;
    const short = c.slice(0, 10);
    const meta = git(['log', '-1', '--format=%an <%ae>%x00%cn <%ce>%x00%B', c], { encoding: 'utf8' }).stdout.split('\0');
    if (meta[0] !== IDENTITY) refusals.push(`commit ${short} identity-author`);
    if (meta[1] !== IDENTITY) refusals.push(`commit ${short} identity-committer`);
    for (const h of messageHits(meta[2] ?? '', rules.line)) refusals.push(`commit ${short} message ${h}`);
    judge(changed(c), { prefix: `commit ${short} `, binaries, tolerated });
  }
}

// ---- gitleaks --------------------------------------------------------------------------------------------------------
let gitleaksState = 'skipped (SURFACE_GITLEAKS=0)';
if (process.env.SURFACE_GITLEAKS !== '0') {
  if (spawnSync('gitleaks', ['version']).error) { refusals.push('gitleaks-absent (install it, or set SURFACE_GITLEAKS=0 knowingly)'); gitleaksState = 'absent'; }
  else {
    const d = mkdtempSync(join(tmpdir(), 'surface-gitleaks-'));
    try {
      const byRel = new Map();
      for (const x of gitleaksFiles) { const p = join(d, x.rel); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, x.buf); byRel.set(x.rel, x.label); }
      // Exemptions anchored to the whole line: a KERI identifier (44 characters starting with E) or a line that is
      // only a public address or a bytes32 credential identifier under its key. A secret elsewhere on such a line
      // is not exempted.
      writeFileSync(join(d, '.gitleaks-surface.toml'), `[extend]
useDefault = true
[[allowlists]]
description = "KERI identifiers are public digests"
regexes = ['''\\bE[A-Za-z0-9_-]{43}\\b''']
[[allowlists]]
description = "a line that only holds a bytes32 credential id or a public address under its key"
regexTarget = "line"
regexes = ['''^\\s*"[A-Za-z]*Said"\\s*:\\s*"0x[0-9a-fA-F]{64}",?\\s*$''', '''^\\s*"[A-Za-z_]+"\\s*:\\s*"0x[0-9a-fA-F]{40}",?\\s*$''']
[[allowlists]]
description = "a finding whose secret is only the name of a key variable (NAME_KEY=OTHER_KEY names a key, holds none)"
regexTarget = "secret"
regexes = ['''^[A-Z][A-Z0-9_]*_KEY$''']
`);
      const report = join(d, '.report.json');
      const r = spawnSync('gitleaks', ['detect', '--no-git', '--source', d, '--config', join(d, '.gitleaks-surface.toml'),
        '--no-banner', '--redact', '--report-format', 'json', '--report-path', report], { encoding: 'utf8' });
      gitleaksState = 'ran';
      if (r.status !== 0) {
        const found = existsSync(report) ? JSON.parse(readFileSync(report, 'utf8')) : [];
        if (!found.length) refusals.push(`gitleaks exit ${r.status} without a report`);
        for (const x of found) {
          const rel = x.File.slice(d.length + 1);
          refusals.push(`${byRel.get(rel) ?? 'a file'}:${x.StartLine} secret (gitleaks ${x.RuleID})`);
        }
      }
    } finally { rmSync(d, { recursive: true, force: true }); }
  }
}

for (const r of refusals) console.error(`  REFUSED: ${r}`);
const kept = [...tipHits].reduce((s, [k, l]) => s + Math.min(l.length, tolerated.get(k) ?? 0), 0);
console.log(`check-surface: ${tipRef ? `tree ${tipRef.slice(0, 10)}` : 'index'}, ${tip.length} entries, ${range ? `${commitsRead} commit(s) of the range read, ` : ''}` +
  `${refusals.length} refusal(s), ${kept} baseline occurrence(s) tolerated; gitleaks ${gitleaksState}${notes.length ? `; ${notes.join('; ')}` : ''}`);
process.exit(refusals.length ? 1 : 0);
