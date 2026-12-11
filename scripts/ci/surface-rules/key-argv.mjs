// key-argv rule of the surface gate: a command line is readable by every user of the machine (the process list), so
// no tracked file may show a private key or a mnemonic passed on one. A script signs through scripts/with-key.mjs,
// which hands Foundry an encrypted keystore and a password file through the environment (trust rule F).
const NAME = 'key-argv';
const f = (...p) => p.join('');
const FLAGS = new RegExp(f('--priv', 'ate-keys?\\b|--mne', 'monics?\\b'));

export default {
  path: [],
  line: [{ name: NAME, test: (l) => FLAGS.test(l) }],
};
