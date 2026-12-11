// key-argv rule of the surface gate: a command line is readable by every user of the machine (the process list), so
// no tracked file may show a private key, a mnemonic or a keystore password passed on one, nor a key given as the
// argument of the command that derives its address. A script signs through scripts/with-key.mjs,
// which hands Foundry an encrypted keystore and a password file through the environment (trust rule F).
const NAME = 'key-argv';
const f = (...p) => p.join('');
const FLAGS = new RegExp(f('--priv', 'ate-keys?\\b|--mne', 'monics?\\b|--pass', 'word(?![-\\w])'));
// the command that derives an address takes the key as its argument: only its flag forms are allowed
const ADDRESS_OF = /\bcast\s+wallet\s+addr(ess)?\s+(?!-)[^\s)]/;

export default {
  path: [],
  line: [{ name: NAME, test: (l) => FLAGS.test(l) || ADDRESS_OF.test(l) }],
};
