// SPDX-License-Identifier: AGPL-3.0
import { f } from '../surface-rules.mjs';

const NAME = 'french';
const INTERNAL = /^(?:server|app|vlei|zk)\//;
const FRAGMENTS = [
  ['arri','vee'], ['ree','lle'], ['rep','rise'], ['introu','vable'], ['propre','ment'],
  ['ech','oue'], ['epu','ise'], ['nett','oyer'], ['per','ime'], ['per','imes'],
  ['cl','es'], ['enf','ant'], ['sort','ies'], ['verifica','teur'], ['pre','uve'],
  ['pos','ee'], ['ret','iree'], ['rempla','cee'], ['desen','registre'], ['erro','nee'],
  ['dec','ale'], ['ec','rit'], ['ec','rase'], ['manq','uant'], ['jet','ons'],
  ['liquid','ite'], ['rela','ncer'], ['cre','er'], ['pos','er'], ['ri','en'],
  ['cl','e'], ['sui','vi'], ['nou','veau'], ['mod','ele'], ['rac','ine'],
  ['enre','gistre'], ['attest','eur'], ['fic','tif'], ['fraic','heur'], ['even','ement'],
  ['recept','eur'], ['pay','eur'], ['benefi','ciaire'], ['rem','ise'], ['chem','in'],
  ['fourch','ette'], ['pali','er'], ['gar','de'], ['atel','ier'], ['dur','cie'],
  ['recad','rage'], ['dep','art'], ['mont','ant'], ['moi','tie'], ['dess','ous'],
  ['dess','us'], ['per','imee'],
  ['u','ne'], ['s','ont'], ['a','vec'], ['d','ans'], ['q','ue'],
  ['qu','i'], ['m','ais'], ['d','onc'], ['c','ette'], ['i','ls'],
  ['e','lles'], ['to','us'], ['t','oute'], ['t','outes'],
];
const WORDS = FRAGMENTS.map((p) => f(...p));
const RE = new RegExp(`(?<![A-Za-z0-9])(?:${WORDS.join('|')})(?![A-Za-z0-9])`, 'i');

// Deferred names (owner ruling, 2026-12-14): exact names that live in the deferred internal service (vlei/, zk/) or
// that are Unit B deployable renames (the AtelierPolicies contracts and their revert strings, the PoseDurcie script), and that
// the exposure surface still has to name to reach them. Each is cut out of the line before it is judged, so the same
// words in prose stay refused. Review: each entry comes off when its rename lands (Unit B, then the backend wave);
// language.test.mjs fails on an entry that no longer matches any tracked line. Blast radius: only these exact forms.
export const DEFERRED = [
  f('vlei/sor', 'ties'), // the vLEI output folder, as a path
  f("(['\"])sor", 'ties\\1'), // the same folder, as a quoted path component of a join
  f('pre', 'uve-lei-absents-gleif'), // the vLEI proof-of-absence file
  f('config-verifica', 'teur'), // the vLEI verifier configuration file
  f('fi-fr-pay', 'eur'), // the vLEI record of the payer
  f('fi-sg1-benefi', 'ciaire'), // the vLEI record of the beneficiary
  f('\\.(?:rac', 'ine|pre', 'uve)(?![A-Za-z0-9])'), // the keys of the zk prover's and the vLEI state's JSON output
  f("(['\"])atel", 'ier(?=\\1|:)'), // the AtelierPolicies revert prefix and version label (deployed bytecode)
  f('POSE_DUR', 'CIE'), // the constant naming the PoseDurcie script
].map((s) => new RegExp(s, 'gi'));
const strip = (line) => DEFERRED.reduce((l, re) => l.replace(re, ' '), line);
const hits = (line) => RE.test(strip(line));
const shouldCheck = (rel) => !INTERNAL.test(rel || '');

export default { path: [], line: [{ name: NAME, test: (l, rel) => shouldCheck(rel) && hits(l) }] };
