// SPDX-License-Identifier: AGPL-3.0
// Witness of the runner's own mode check (live-pass.mjs run as a script): a mode is one of its own listed modes, never a
// name inherited from Object.prototype. An object lookup lets constructor, __proto__, toString or hasOwnProperty pass
// the check and reach ctx(), which loads the keys; the rule is that an unlisted mode prints the usage line on stderr and
// exits 2 before anything else, so no key variable is ever read. A listed mode is not this file's business.
// Offline and keyless: the runner is spawned with PATH, HOME, TMPDIR and PC_ENV_DIR at an empty temp folder (no key
// file is read), so a mode that slips through stops at the first key it asks for, by name.
// Run: node --test examples/corridor-fx/live-pass-modes.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');
const RUNNER = join('examples', 'corridor-fx', 'live-pass.mjs');

/** Runs `node examples/corridor-fx/live-pass.mjs ...args` from the repository root, with a minimal environment. */
function runner(t, args) {
  const envDir = mkdtempSync(join(tmpdir(), 'pc-modes-env-'));
  t.after(() => rmSync(envDir, { recursive: true, force: true }));
  const env = { PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH || ''}`, PC_ENV_DIR: envDir };
  if (process.env.HOME) env.HOME = process.env.HOME;
  if (process.env.TMPDIR) env.TMPDIR = process.env.TMPDIR;
  const r = spawnSync(process.execPath, [RUNNER, ...args], { cwd: ROOT, env, encoding: 'utf8', timeout: 60000 });
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '' };
}
const brief = (s) => (s.length > 300 ? `${s.slice(0, 300)}...` : s);

/** The runner refused `args[0]` as unlisted: exit 2, its usage line on stderr, and no key variable asked for. */
function assertUnlisted(out, label) {
  const all = `${out.stdout}${out.stderr}`;
  assert.ok(!/variable/.test(all), `${label}: no key variable is read before the refusal; the runner printed: ${brief(all.trim())}`);
  assert.equal(out.status, 2, `${label}: exit 2 (usage); got ${out.status}: ${brief(all.trim())}`);
  const usage = out.stderr.split('\n').find((l) => l.startsWith('usage : '));
  assert.ok(usage, `${label}: stderr holds the usage line: ${brief(out.stderr.trim())}`);
  const listed = usage.replace(/^usage : /, '').split(' ')[0].split('|');
  assert.ok(listed.includes('funds') && listed.includes('compliant'), `${label}: the usage line lists the modes: ${usage}`);
}

test('control: an unlisted plain word gets the usage line and exit 2', (t) => {
  assertUnlisted(runner(t, ['nonsense']), 'nonsense');
});

for (const mode of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
  test(`an Object prototype name is not a mode: ${mode} gets the usage line and exit 2, before any key is read`, (t) => {
    assertUnlisted(runner(t, [mode]), mode);
  });
}

test('an Object prototype name is not a mode, with --execute either: constructor --execute gets the usage line and exit 2', (t) => {
  assertUnlisted(runner(t, ['constructor', '--execute']), 'constructor --execute');
});
