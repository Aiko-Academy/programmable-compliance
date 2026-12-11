// Rehearsal rule of the surface gate (stage 1 of the owner's decision of 2026-12-11): what only ran on a local chain
// or on a fork does not belong to a repository whose transactions a reader can find on a public chain. Tests, test
// fixtures and the changelog's history are not rehearsal.
const NAME = 'rehearsal';
const f = (...p) => p.join('');
const EX = f('Example', 'Token'); const MV = f('Mock', 'V3'); const VR = f('vlei-', 'recherche'); const SF = f('simulate-repo-c-', 'on-forks');
const PATHS = [
  /(^|\/)examples\/(transfer|repo)\//,
  /(^|\/)examples\/corridor-fx\/run\.(sh|mjs)$/,
  /(^|\/)fixtures-[a-z-]*-live\.sh$/,
  /(^|\/)fixtures\/live-[^/]*\.json$/,
  new RegExp(`(^|/)(Deploy)?${EX}(\\.s)?\\.(sol|json)$`),
  new RegExp(`(^|/)${MV}(Dex|Router)\\.sol$`),
  new RegExp(`(^|/)${VR}(/|$)`),
  new RegExp(`(^|/)${SF}\\.sh$`),
];
const TEST_OR_FIXTURE = /(^|\/)test\/|\.t\.sol$|\.test\.(m?js|ts)$|(^|\/)fixtures(\.sh$|\/)|\.lock$/;
const NAMES = new RegExp(`\\b${EX}\\b|\\b${MV}(Dex|Router)\\b|${VR}|${SF}`);

export default {
  path: [{ name: NAME, test: (rel) => PATHS.some((re) => re.test(rel)) }],
  line: [
    { name: NAME, test: (l, rel) => rel.endsWith('.sh') && /^\s*anvil\s/.test(l) },
    { name: NAME, test: (l, rel) => /\b31337\b/.test(l) && !TEST_OR_FIXTURE.test(rel) },
    { name: NAME, test: (l, rel) => NAMES.test(l) && rel !== 'CHANGELOG.md' },
  ],
};
