// SPDX-License-Identifier: AGPL-3.0
// Contract between what the corridor runners print and what the served map reads. The service relays the runners'
// lines to the page (server/src/lz-pass.ts, translate and its STEPS), and the map reads words in the relayed text
// (docs/carte/run-view.js): a word changed in a runner's print can move the beat the map lights, or make it report a
// compliance refusal, and no gate sees it. Each case takes the runner's real text (its exported function, looked up at
// run time so a missing export fails an assertion; or its source as the git index holds it when the printer is not
// exported), relays it through translate, and pins the map's reading.
// Run: node --test examples/corridor-fx/runner-map-contract.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { register } from 'tsx/esm/api';
import { Wallet } from 'ethers';
import { verifyKey } from './reset-plan.mjs';
import * as livePass from './live-pass.mjs';
import { beatOf, storyRefusal } from '../../docs/carte/run-view.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');
register();
const { translate } = await import(pathToFileURL(join(ROOT, 'server', 'src', 'lz-pass.ts')).href);

// The corridor map reads with its own beats (docs/carte/scene-corridor.js, a browser script that sets
// window.STORY.corridor): loaded here in a sandbox, so a change of that layout is the layout this contract judges.
const sandbox = { window: {} };
vm.runInNewContext(readFileSync(join(ROOT, 'docs', 'carte', 'scene-corridor.js'), 'utf8'), sandbox);
const CORRIDOR = (sandbox.window.STORY?.corridor?.variants || []).find((v) => v.book === 'corridor');
const beatIndex = (kind) => (CORRIDOR ? CORRIDOR.beats.indexOf(CORRIDOR.beatAt[kind]) : -2);
const IDENTITY = beatIndex('identity'), RULES = beatIndex('rules'); // -1 is no beat
const read = (text) => { const lines = [{ text, ok: true }]; return { beat: beatOf({ lines }, CORRIDOR), refusal: storyRefusal(lines) }; };

test('the corridor map names an identity beat and a rules beat, distinct', () => {
  assert.ok(CORRIDOR, 'scene-corridor.js sets a variant whose book is corridor');
  assert.ok(IDENTITY >= 0 && RULES >= 0 && IDENTITY !== RULES, `identity ${IDENTITY}, rules ${RULES} in ${CORRIDOR && CORRIDOR.beats}`);
});

/** The text of `examples/corridor-fx/<file>` as the git index holds it: the root from `git rev-parse --show-toplevel` run
 *  in this file's folder, the entry from `git ls-files -s -z`, the bytes by id through `git cat-file --batch`. A link, a
 *  submodule, a blob holding a NUL byte or an unreadable entry fails, naming the index it was listed in. */
function source(file) {
  const rel = `examples/corridor-fx/${file}`;
  const top = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd: HERE, encoding: 'utf8' });
  assert.equal(top.status, 0, `git rev-parse --show-toplevel fails in ${HERE}: ${top.stderr}`);
  const root = top.stdout.trim();
  const ls = spawnSync('git', ['-C', root, 'ls-files', '-s', '-z'], { maxBuffer: 1 << 28 });
  assert.equal(ls.status, 0, `git ls-files -s -z fails in ${root}: ${ls.stderr}`);
  const entry = ls.stdout.toString('utf8').split('\0').map((e) => /^(\d{6}) ([0-9a-f]+) (\d)\t(.*)$/s.exec(e)).find((m) => m && m[4] === rel);
  assert.ok(entry, `the index of ${root} lists no ${rel}`);
  const [, mode, id] = entry;
  assert.ok(mode !== '120000' && mode !== '160000', `${rel} is a regular file in the index of ${root} (mode ${mode})`);
  const cat = spawnSync('git', ['-C', root, 'cat-file', '--batch'], { input: `${id}\n`, maxBuffer: 1 << 28 });
  const nl = cat.stdout ? cat.stdout.indexOf(10) : -1;
  const head = nl < 0 ? '' : cat.stdout.subarray(0, nl).toString('latin1');
  const m = /^([0-9a-f]+) blob (\d+)$/.exec(head);
  assert.ok(cat.status === 0 && m && m[1] === id && cat.stdout.length >= nl + 1 + Number(m[2]),
    `git cat-file --batch cannot read ${rel} (${id}), listed in the index of ${root}: ${head || cat.stderr}`);
  const bytes = cat.stdout.subarray(nl + 1, nl + 1 + Number(m[2]));
  assert.ok(!bytes.includes(0), `${rel} is text in the index of ${root}`);
  return bytes.toString('utf8');
}

test('the KYC verdict a runner prints reaches the map as an identity check, never as a compliance refusal', () => {
  assert.equal(typeof livePass.kycLine, 'function', 'live-pass.mjs exports kycLine, the KYC_CP formatter showKyc prints');
  const entry = {
    presented_lei: 'DEMO00FIFRPAYER00119', expected_lei: 'DEMO00FIFRPAYER00119', role: 'OOR', roleTitle: 'Head of Operations', telStatus: 'revoked',
  };
  const lines = [[true, 'fi-fr-agent-mandate', []], [false, 'fi-fr-ancien-revoque', ['revoked']]]
    .map(([verdict, party, reasons]) => livePass.kycLine({ ...entry, party, verdict, reasons }));
  assert.notEqual(lines[0].split(' ')[0], lines[1].split(' ')[0], `the KYC verdict is one word per outcome: ${lines.join(' | ')}`);
  for (const line of lines) {
    const word = line.split(' ')[0];
    const page = translate(`KYC_CP by FI SG1 on FI FR : ${line}`, 'refusal-vlei');
    assert.ok(page && page.startsWith('vLEI · '), `the service relays the ${word} verdict: ${page}`);
    assert.deepEqual(read(page), { beat: IDENTITY, refusal: null }, `the ${word} verdict, as the map reads it: ${page}`);
  }
});

test('a stale key at the reset reaches the map as an error, never as a compliance refusal', () => {
  assert.match(source('reset.mjs'), /console\.error\('Fatal:', e\.message \|\| e\)/, 'reset.mjs prints its error as « Fatal: <message> »');
  let message = null;
  try { verifyKey(Wallet.createRandom().privateKey, `0x${'9'.repeat(40)}`, 'the payer'); } catch (e) { message = e.message; }
  assert.ok(message, 'verifyKey refuses a key that derives another address');
  const page = translate(`Fatal: ${message}`, 'compliant');
  assert.ok(page && page.startsWith('error · '), `the service relays the reset error: ${page}`);
  assert.deepEqual(read(page), { beat: -1, refusal: null }, `the reset error, as the map reads it: ${page}`);
});

test('control: a compliance refusal is read as one, which is why a relayed word must not take its form', () => {
  assert.notEqual(read('M3 · REFUSED · SAN01 FAIL').refusal, null, 'a refusal at evaluation');
  assert.equal(read('M3 · REFUSED · SAN01 FAIL').beat, RULES);
  const relayed = read('vLEI · FI SG1 on FI FR: REFUSED (fi-fr-ancien-revoque, OOR Head of Operations, TEL revoked)');
  assert.notEqual(relayed.refusal, null, 'a KYC verdict written REFUSED would read as a compliance refusal');
  assert.equal(relayed.beat, RULES, 'and would move the beat to the corridor map’s rules beat');
});
