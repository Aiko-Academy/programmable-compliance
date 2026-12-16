// SPDX-License-Identifier: AGPL-3.0
// run-notes rule of the surface gate. Measured on 2026-12-16: five test files of this repository cited a working note
// that never left the machine where the change was made (a brief, a ledger, a state folder under the home), and four
// test comments cited a line number of the launcher, which moves with each edit. A reader of this repository can open
// neither: a test says the rule it pins in its own words.
//   run-notes       any tracked line naming such a note: a brief, a ledger, or the local state folder
//   launcher-line   a line of a test file citing examples/corridor-fx/live-pass-launcher.mjs by line number
import { f } from '../surface-rules.mjs';

const NOTES = new RegExp(f('(?<![A-Za-z0-9_-])(?:NE', 'ED|prog', 'ress)\\.md(?![A-Za-z0-9])|\\.loc', 'al/st', 'ate(?![A-Za-z0-9])'));
const TEST_FILE = /\.test\.(?:m?js|ts)$/;
const LAUNCHER_LINE = new RegExp(f('live-pass-laun', 'cher\\.mjs:\\d'));

export default {
  path: [],
  line: [
    { name: 'run-notes', test: (l) => NOTES.test(l) },
    { name: 'launcher-line', test: (l, rel) => TEST_FILE.test(rel) && LAUNCHER_LINE.test(l) },
  ],
};
