// SPDX-License-Identifier: AGPL-3.0
// run-step's step table (plan R2b-12): the 29 keyed rows of the neutral-tag redeploy runbook, in its order, the six
// keyless WireLZ check() rows, RECORDED_TEST_SAFE, and the pure functions that turn a row and the recorded sources into
// what run-step needs before forge starts:
//   resolveEnv(row, ctx)      the exact environment the row's function reads, { NAME: string }
//   successorsUsed(row, ctx)  the pin successors the row uses, [{ chain, name }] (environment, checks, conduit mappings)
//   chainsRead(row)           the chains whose RPC the row reads
//   checksOf(row, ctx)        the chain reads to make before forge, [{ chain, kind, to, getter, arg, expect }]
//   readsOf(row, ctx)         the chain reads whose answers ctx.reads hands back, [{ chain, to, getter }] (handover only)
//   checksBeforeKey(row, ctx) the checks of checksOf that need no signer, made before any key (handover only: X4)
//   provenance(s, ctx)        P1 to P3 for one successor { chain, name }: recorded by update-tracker-set, the signer's CREATE
// The module names no module, reads no file, no variable and no network: run-step loads it after its tree check, so its
// bytes are proved equal to the index before it runs, and hands it parsed copies:
//   ctx = { pin, privateTracker, publicTracker, discovery (or null), reads, signer (absent until the key's address is
//           derived, and on a check row), address(a) (EIP-55 form, throws on a non-address), createAddress(from, nonce) }
//   reads = [{ chain, to, getter, value }]: the runner's chain answers; only the handover rows take a value from them.
// A refusal is a TableRefusal { component, reason }; the reason names pin names, rows, files and getters, never a value.
//
// Sources of a value (plan R2b-12 section 2), as the rows below write them:
//   P(name[, chain])   the pin's predecessor             N(name[, chain])  the pin's successor (P1 here, P2 and P3 by
//   L(value)           a literal of this table                                provenance, P4 and P5 by the runner)
//   T(path)            the private tracker               W(side, field)    the public tracker's wiring.<side>
//   D...               <PC_STEP_LOG_DIR>/discovery.json  R(of, getter)     a chain read the runner makes (handover only)
//   SIGNER             the derived address S             PEER(of)          an address as a 32-byte peer word
// A chain left out is the row's chain.
//
// A keyed row: { id, number, chain, script ('<path>:<Contract>'), sig ('<fn>()'), creates and control (CREATE rows, as
// update-tracker-set STEPS records them), env, checks (the section 6 probes and the section 7 X2 and X3 checks) }; the
// handover rows add reads (the owner read NEW_OWNER comes from), witness and settings (X4). A check row: { id, chain,
// script, sig, env }, no key, no probe.

const SEPOLIA = 11155111;
const ARBITRUM = 421614;
const OTHER = { [SEPOLIA]: ARBITRUM, [ARBITRUM]: SEPOLIA };
// the tracker side of each chain, and the LayerZero endpoint id a peer is set for
const SIDE = { [SEPOLIA]: 'source', [ARBITRUM]: 'destination' };
const CHAIN_OF_SIDE = { source: SEPOLIA, destination: ARBITRUM };
const EID = { [SEPOLIA]: 40161, [ARBITRUM]: 40231 };
// the pin name of each chain's adapter (plan section 6 rows 7 and 10): its predecessor is the wiring block's adapter
const ADAPTER = { [SEPOLIA]: 'SRC_ADAPTER_FX', [ARBITRUM]: 'RECV_ADAPTER_EUR' };
const ZERO_ADDRESS = /^0x0{40}$/i;
const GENERATION = 'neutral-tag';
// the record string scripts/demo/redeploy-parity.mjs --discover writes
const DISCOVERY_RECORD = 'discovery of what no getter gives (addresses only)';
const LZ_LABS = 'LayerZero Labs';
// the test Safe recorded at scripts/wiring/README.md (TEST_SAFE of test-layerzero/fork/PredecessorFacts.t.sol): the
// owner of the old adapters on both chains, and the new owner the handover rows hand the new adapters to
export const RECORDED_TEST_SAFE = '0x1C3467fa81202766C949433b1131f2f3eA41B8B7';
// the tracker key under which update-tracker-set records each replaced contract (its PINNED, replaced names only)
const RECORDED_AS = {
  [SEPOLIA]: {
    WRAP_SRC: 'wEURX_PolicyWrapper', SRC_ADAPTER_FX: 'SRC_ADAPTER_FX', RETURN_RECEIVER: 'RETURN_RECEIVER',
    BENEFICIARY_GATE: 'BeneficiaryMirrorGate', VLEI_POLICY_SRC: 'VleiAttestationPolicy',
  },
  [ARBITRUM]: {
    WRAP_SGD: 'wSGDX_delivery_PolicyWrapper', WRAP_EUR: 'wEURX_reception_PolicyWrapper', RECV_ADAPTER_EUR: 'RECV_ADAPTER_EUR',
    COMPOSER_ARBITRUM_FX: 'COMPOSER_ARBITRUM_FX', VLEI_POLICY_DST: 'VleiAttestationPolicy',
  },
};

export class TableRefusal extends Error {
  constructor(component, reason) {
    super(`${component}: ${reason}`);
    this.name = 'TableRefusal';
    this.component = component;
    this.reason = reason;
  }
}
const refuse = (component, reason) => { throw new TableRefusal(component, reason); };

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const BYTES32 = /^0x[0-9a-fA-F]{64}$/;
const DECIMAL = /^[0-9]+$/;
const lc = (v) => String(v).toLowerCase();
const isObject = (v) => v !== null && typeof v === 'object';

// ── the sources ─────────────────────────────────────────────────────────────────────────────────────────────────────
const P = (name, chain) => ({ from: 'P', name, chain });
const N = (name, chain) => ({ from: 'N', name, chain });
const L = (value) => ({ from: 'L', value });
const T = (path) => ({ from: 'T', path });
const W = (side, field) => ({ from: 'W', side, field });
const R = (of, getter) => ({ from: 'R', of, getter });
const SIGNER = { from: 'SIGNER' };
const PEER = (of) => ({ from: 'PEER', of });
// the discovery lists: the conduits of one policy on one wrapper, mapped old:new; the verifiers of one vLEI policy; the
// keys and the thresholds of one mirror gate
const CONDUITS = (role, policy, subject) => ({ from: 'D', list: 'conduits', role, policy: P(policy), subject: P(subject) });
const VERIFIERS = (policy) => ({ from: 'D', list: 'vlei_verifiers', policy: P(policy) });
const GATE_KEYS = (gate) => ({ from: 'D', list: 'mirror_gates', field: 'keys', gate: P(gate) });
const GATE_THRESHOLDS = (gate) => ({ from: 'D', list: 'mirror_gates', field: 'thresholds', gate: P(gate) });

// ── the checks: a getter of `to` read on the chain of `to` (the row's unless named) ───────────────────────────────
const isAddress = (to, getter, expect, arg) => ({ kind: 'address', to, getter, arg, expect });
const owner = (to) => isAddress(to, 'owner()', SIGNER);
const relayer = (to) => isAddress(to, 'relayer()', SIGNER);
const hasCode = (to) => ({ kind: 'code', to });
const isZero = (to, getter) => ({ kind: 'zero', to, getter });
const isTrue = (to, getter, arg) => ({ kind: 'bool', to, getter, arg, expect: L(true) });
const ENDPOINT = T('lzEndpointV2');

// ── the rows ────────────────────────────────────────────────────────────────────────────────────────────────────────
const RI = 'test-layerzero/ReplaceIdentity.s.sol:ReplaceIdentity';
const RD = 'test-layerzero/RedeployDest.s.sol:RedeployDest';
const RS = 'test-layerzero/RedeploySource.s.sol:RedeploySource';
const CS = 'test-layerzero/CopySanctionsWrapper.s.sol:CopySanctionsWrapper';
const PV = 'test-layerzero/PoseVlei.s.sol:PoseVlei';
const WL = 'scripts/wiring/WireLZ.s.sol:WireLZ';
const GAS = { ENFORCED_LZRECEIVE_GAS: L('500000'), ENFORCED_COMPOSE_GAS: L('4500000') };

const row = (number, id, chain, script, sig, spec) => ({ id, number, chain, script, sig, ...spec });
// a CREATE row: what it creates and the getters that must answer the signer on it (update-tracker-set STEPS)
const creating = (name, control = ['owner()']) => ({ creates: name, control });

/** wire-src and wire-dest: WireLZ run() on the new pair; the endpoint of the local adapter is the tracker's and the
 *  signer is its delegate there. */
const wire = (number, id, chain, local, remote) => row(number, id, chain, WL, 'run()', {
  env: {
    LOCAL_ADAPTER: N(local), REMOTE_ADAPTER: N(remote, OTHER[chain]), EXTRA_REQUIRED_DVN: W(SIDE[chain], 'dvn'), ...GAS,
  },
  checks: [
    owner(N(local)),
    isAddress(N(local), 'endpoint()', ENDPOINT),
    isAddress(ENDPOINT, 'delegates(address)', SIGNER, N(local)),
  ],
});

/** handover-src and handover-dest: WireLZ handover() of the new local adapter to the owner of the old one (X4). */
function handover(number, id, chain, local, remote, settings) {
  const oldOwner = R(P(local), 'owner()');
  return row(number, id, chain, WL, 'handover()', {
    env: {
      LOCAL_ADAPTER: N(local), REMOTE_ADAPTER: N(remote, OTHER[chain]), EXTRA_REQUIRED_DVN: W(SIDE[chain], 'dvn'),
      NEW_OWNER: oldOwner, HANDOVER_CONFIRM: oldOwner,
    },
    checks: [owner(N(local))],
    reads: [oldOwner],
    // the witness of the owner read: the other chain's old adapter has the same owner, which holds code and is the old
    // adapter's delegate (it equals RECORDED_TEST_SAFE and is not the signer: see ownerRead)
    witness: [
      isAddress(P(remote, OTHER[chain]), 'owner()', oldOwner),
      hasCode(oldOwner),
      isAddress(ENDPOINT, 'delegates(address)', oldOwner, P(local)),
    ],
    // what the signer can no longer set once the new adapter is handed over
    settings: [
      { kind: 'bytes32', to: N(local), getter: 'peers(uint32)', arg: L(EID[OTHER[chain]]), expect: PEER(N(remote, OTHER[chain])) },
      ...settings,
    ],
  });
}

/** A keyless WireLZ check() row. */
const check = (id, chain, local, remote, receiveCount, requireOwner) => ({
  id, chain, script: WL, sig: 'check()',
  env: {
    LOCAL_ADAPTER: local, REMOTE_ADAPTER: remote, EXTRA_REQUIRED_DVN: W(SIDE[chain], 'dvn'), ...GAS,
    RECEIVE_OPTIONAL_DVN_COUNT: receiveCount, REQUIRE_CONTRACT_OWNER: L(requireOwner),
  },
});

export const ROWS = [
  row(1, 'identity-source', SEPOLIA, RI, 'run()', {
    env: { ACCOUNT: T('parties.adresses.payeur'), IDENTITY_REGISTRY: P('IDS_SRC'), KYB_REGISTRY: P('CREDS_SRC') },
    checks: [owner(P('IDS_SRC')), owner(P('CREDS_SRC'))],
  }),
  row(2, 'identity-dest', ARBITRUM, RI, 'run()', {
    env: { ACCOUNT: T('parties.adresses.beneficiaire'), IDENTITY_REGISTRY: P('IDS_DST'), KYB_REGISTRY: P('CREDS_DST') },
    checks: [owner(P('IDS_DST')), owner(P('CREDS_DST'))],
  }),
  row(3, 'dest-wrap-sgd', ARBITRUM, RD, 'wrapper()', {
    ...creating('WRAP_SGD'),
    env: { MODEL_WRAP: P('WRAP_SGD'), POSE_NAME: L('WRAP_SGD') },
    checks: [owner(P('MANAGER_DST')), owner(P('WRAP_SGD'))],
  }),
  row(4, 'dest-wrap-eur', ARBITRUM, RD, 'wrapper()', {
    ...creating('WRAP_EUR'),
    env: { MODEL_WRAP: P('WRAP_EUR'), POSE_NAME: L('WRAP_EUR') },
    checks: [owner(P('MANAGER_DST')), owner(P('WRAP_EUR'))],
  }),
  row(5, 'dest-gate-sgd', ARBITRUM, RD, 'gate()', {
    env: { MODEL_WRAP: P('WRAP_SGD'), NEW_WRAP: N('WRAP_SGD'), COUNT: L('3') },
    checks: [owner(P('MANAGER_DST')), owner(N('WRAP_SGD'))],
  }),
  row(6, 'dest-gate-eur', ARBITRUM, RD, 'gate()', {
    env: { MODEL_WRAP: P('WRAP_EUR'), NEW_WRAP: N('WRAP_EUR'), COUNT: L('3') },
    checks: [owner(P('MANAGER_DST')), owner(N('WRAP_EUR'))],
  }),
  row(7, 'dest-adapter', ARBITRUM, RD, 'adapter()', {
    ...creating('RECV_ADAPTER_EUR'),
    env: { MODEL_ADAPTER: P('RECV_ADAPTER_EUR'), NEW_WRAP: N('WRAP_EUR'), POSE_NAME: L('RECV_ADAPTER_EUR') },
    // the model adapter is the Safe's: never probed
    checks: [owner(P('MANAGER_DST')), owner(N('WRAP_EUR'))],
  }),
  row(8, 'src-wrap', SEPOLIA, RS, 'wrapper()', {
    ...creating('WRAP_SRC'),
    env: { MODEL_WRAP: P('WRAP_SRC'), POSE_NAME: L('WRAP_SRC') },
    checks: [owner(P('MANAGER_SRC')), owner(P('WRAP_SRC'))],
  }),
  row(9, 'src-gate', SEPOLIA, RS, 'gate()', {
    env: { MODEL_WRAP: P('WRAP_SRC'), NEW_WRAP: N('WRAP_SRC'), COUNT: L('3') },
    checks: [owner(P('MANAGER_SRC')), owner(N('WRAP_SRC'))],
  }),
  row(10, 'src-adapter', SEPOLIA, RS, 'adapter()', {
    ...creating('SRC_ADAPTER_FX'),
    env: { MODEL_ADAPTER: P('SRC_ADAPTER_FX'), NEW_WRAP: N('WRAP_SRC'), POSE_NAME: L('SRC_ADAPTER_FX') },
    checks: [owner(P('MANAGER_SRC')), owner(N('WRAP_SRC'))],
  }),
  row(11, 'src-receiver', SEPOLIA, RS, 'returnReceiver()', {
    ...creating('RETURN_RECEIVER'),
    env: {
      MODEL_RETURN_RECEIVER: P('RETURN_RECEIVER'), NEW_ADAPTER: N('SRC_ADAPTER_FX'), NEW_WRAP: N('WRAP_SRC'),
      POSE_NAME: L('RETURN_RECEIVER'),
    },
    checks: [owner(P('RETURN_RECEIVER')), owner(N('SRC_ADAPTER_FX'))],
  }),
  row(12, 'src-admit-receiver', SEPOLIA, RS, 'admit()', {
    env: { ADAPTER: N('SRC_ADAPTER_FX'), COMPOSER: N('RETURN_RECEIVER') },
    checks: [owner(N('SRC_ADAPTER_FX'))],
  }),
  row(13, 'src-sanctions', SEPOLIA, CS, 'run()', {
    env: {
      MODEL_WRAP: P('WRAP_SRC'), NEW_WRAP: N('WRAP_SRC'), CONDUITS: CONDUITS('sanctions', 'ZK_POLICY_SRC', 'WRAP_SRC'),
    },
    checks: [owner(P('ZK_POLICY_SRC')), owner(P('MANAGER_SRC')), owner(N('WRAP_SRC'))],
  }),
  row(14, 'src-mirror-gate', SEPOLIA, RS, 'mirrorGate()', {
    ...creating('BENEFICIARY_GATE', ['relayer()']),
    env: {
      MODEL_BENEFICIARY_GATE: P('BENEFICIARY_GATE'), NEW_WRAP_SGD: N('WRAP_SGD', ARBITRUM), POSE_NAME: L('BENEFICIARY_GATE'),
    },
    checks: [relayer(P('BENEFICIARY_GATE'))],
  }),
  row(15, 'src-mirror-keys', SEPOLIA, RS, 'mirrorKeys()', {
    env: {
      MODEL_BENEFICIARY_GATE: P('BENEFICIARY_GATE'), NEW_BENEFICIARY_GATE: N('BENEFICIARY_GATE'),
      KEYS: GATE_KEYS('BENEFICIARY_GATE'), THRESHOLDS: GATE_THRESHOLDS('BENEFICIARY_GATE'),
    },
    checks: [relayer(P('BENEFICIARY_GATE')), relayer(N('BENEFICIARY_GATE'))],
  }),
  row(16, 'src-gate-on-adapter', SEPOLIA, RS, 'beneficiaryGate()', {
    env: {
      NEW_ADAPTER: N('SRC_ADAPTER_FX'), NEW_BENEFICIARY_GATE: N('BENEFICIARY_GATE'), NEW_WRAP_SGD: N('WRAP_SGD', ARBITRUM),
    },
    checks: [owner(N('SRC_ADAPTER_FX')), relayer(N('BENEFICIARY_GATE'))],
  }),
  wire(17, 'wire-src', SEPOLIA, 'SRC_ADAPTER_FX', 'RECV_ADAPTER_EUR'),
  wire(18, 'wire-dest', ARBITRUM, 'RECV_ADAPTER_EUR', 'SRC_ADAPTER_FX'),
  row(19, 'dest-composer', ARBITRUM, RD, 'composer()', {
    ...creating('COMPOSER_ARBITRUM_FX', ['operator()', 'complianceAdmin()']),
    env: {
      MODEL_COMPOSER: P('COMPOSER_ARBITRUM_FX'), MODEL_RECV: P('RECV_ADAPTER_EUR'), NEW_ADAPTER: N('RECV_ADAPTER_EUR'),
      NEW_WRAP_EUR: N('WRAP_EUR'), NEW_WRAP_SGD: N('WRAP_SGD'), NEW_RETURN_RECEIVER: N('RETURN_RECEIVER', SEPOLIA),
      POSE_NAME: L('COMPOSER_ARBITRUM_FX'),
    },
    checks: [
      owner(P('MANAGER_DST')), owner(N('RECV_ADAPTER_EUR')), owner(N('WRAP_SGD')), owner(N('WRAP_EUR')),
      isAddress(P('COMPOSER_ARBITRUM_FX'), 'operator()', SIGNER), isAddress(P('COMPOSER_ARBITRUM_FX'), 'complianceAdmin()', SIGNER),
      // X2: the return receiver the composer is built for is still unbound, and is the new source pair's
      isZero(N('RETURN_RECEIVER', SEPOLIA), 'trustedComposer()'),
      isAddress(N('RETURN_RECEIVER', SEPOLIA), 'adapter()', N('SRC_ADAPTER_FX', SEPOLIA)),
      isAddress(N('RETURN_RECEIVER', SEPOLIA), 'wrapper()', N('WRAP_SRC', SEPOLIA)),
    ],
  }),
  row(20, 'dest-admit-composer', ARBITRUM, RD, 'admit()', {
    env: { ADAPTER: N('RECV_ADAPTER_EUR'), COMPOSER: N('COMPOSER_ARBITRUM_FX') },
    checks: [owner(N('RECV_ADAPTER_EUR'))],
  }),
  row(21, 'dest-sanctions', ARBITRUM, CS, 'run()', {
    env: {
      MODEL_WRAP: P('WRAP_SGD'), NEW_WRAP: N('WRAP_SGD'), CONDUITS: CONDUITS('sanctions', 'ZK_POLICY_DST', 'WRAP_SGD'),
    },
    checks: [owner(P('ZK_POLICY_DST')), owner(P('MANAGER_DST')), owner(N('WRAP_SGD'))],
  }),
  row(22, 'dest-reserve', ARBITRUM, RD, 'reserve()', {
    env: { MODEL_ADAPTER: P('RECV_ADAPTER_EUR'), NEW_ADAPTER: N('RECV_ADAPTER_EUR') },
    checks: [owner(N('RECV_ADAPTER_EUR'))],
  }),
  row(23, 'src-bind', SEPOLIA, RS, 'bind()', {
    env: {
      MODEL_RETURN_RECEIVER: P('RETURN_RECEIVER'), NEW_RETURN_RECEIVER: N('RETURN_RECEIVER'), NEW_ADAPTER: N('SRC_ADAPTER_FX'),
      NEW_WRAP: N('WRAP_SRC'), NEW_COMPOSER: N('COMPOSER_ARBITRUM_FX', ARBITRUM),
    },
    checks: [
      owner(N('RETURN_RECEIVER')), owner(P('RETURN_RECEIVER')),
      // X3: bindComposer can be called once, and the composer's return receiver is immutable
      hasCode(N('COMPOSER_ARBITRUM_FX', ARBITRUM)),
      isAddress(N('COMPOSER_ARBITRUM_FX', ARBITRUM), 'returnReceiver()', N('RETURN_RECEIVER')),
      isAddress(N('COMPOSER_ARBITRUM_FX', ARBITRUM), 'adapter()', N('RECV_ADAPTER_EUR', ARBITRUM)),
      isTrue(N('RECV_ADAPTER_EUR', ARBITRUM), 'composers(address)', N('COMPOSER_ARBITRUM_FX', ARBITRUM)),
      isAddress(N('COMPOSER_ARBITRUM_FX', ARBITRUM), 'wrapperSgd()', N('WRAP_SGD', ARBITRUM)),
      isAddress(N('COMPOSER_ARBITRUM_FX', ARBITRUM), 'wrapperEur()', N('WRAP_EUR', ARBITRUM)),
      isAddress(N('COMPOSER_ARBITRUM_FX', ARBITRUM), 'operator()', SIGNER),
      isAddress(N('COMPOSER_ARBITRUM_FX', ARBITRUM), 'complianceAdmin()', SIGNER),
      isAddress(N('BENEFICIARY_GATE'), 'arrivalWrapper()', N('WRAP_SGD', ARBITRUM)),
      isZero(N('RETURN_RECEIVER'), 'trustedComposer()'),
    ],
  }),
  row(24, 'dest-vlei-deploy', ARBITRUM, PV, 'deployPolicy()', {
    ...creating('VLEI_POLICY_DST'),
    env: { MODEL_WRAP: P('WRAP_SGD'), MODEL_POLICY: P('VLEI_POLICY_DST'), NEW_WRAP: N('WRAP_SGD') },
    // never a probe of the old policy (another account's)
    checks: [owner(P('MANAGER_DST')), owner(N('WRAP_SGD'))],
  }),
  row(25, 'dest-vlei-configure', ARBITRUM, PV, 'configurePolicy()', {
    env: {
      MODEL_WRAP: P('WRAP_SGD'), MODEL_POLICY: P('VLEI_POLICY_DST'), NEW_WRAP: N('WRAP_SGD'), NEW_POLICY: N('VLEI_POLICY_DST'),
      VERIFIERS: VERIFIERS('VLEI_POLICY_DST'), CONDUITS: CONDUITS('vlei', 'VLEI_POLICY_DST', 'WRAP_SGD'),
    },
    checks: [owner(P('MANAGER_DST')), owner(N('WRAP_SGD')), owner(N('VLEI_POLICY_DST'))],
  }),
  row(26, 'src-vlei-deploy', SEPOLIA, PV, 'deployPolicy()', {
    ...creating('VLEI_POLICY_SRC'),
    env: { MODEL_WRAP: P('WRAP_SRC'), MODEL_POLICY: P('VLEI_POLICY_SRC'), NEW_WRAP: N('WRAP_SRC') },
    checks: [owner(P('MANAGER_SRC')), owner(N('WRAP_SRC'))],
  }),
  row(27, 'src-vlei-configure', SEPOLIA, PV, 'configurePolicy()', {
    env: {
      MODEL_WRAP: P('WRAP_SRC'), MODEL_POLICY: P('VLEI_POLICY_SRC'), NEW_WRAP: N('WRAP_SRC'), NEW_POLICY: N('VLEI_POLICY_SRC'),
      VERIFIERS: VERIFIERS('VLEI_POLICY_SRC'), CONDUITS: CONDUITS('vlei', 'VLEI_POLICY_SRC', 'WRAP_SRC'),
    },
    checks: [owner(P('MANAGER_SRC')), owner(N('WRAP_SRC')), owner(N('VLEI_POLICY_SRC'))],
  }),
  handover(28, 'handover-src', SEPOLIA, 'SRC_ADAPTER_FX', 'RECV_ADAPTER_EUR', [
    isAddress(N('SRC_ADAPTER_FX'), 'beneficiaryGate()', N('BENEFICIARY_GATE')),
    isTrue(N('SRC_ADAPTER_FX'), 'composers(address)', N('RETURN_RECEIVER')),
  ]),
  handover(29, 'handover-dest', ARBITRUM, 'RECV_ADAPTER_EUR', 'SRC_ADAPTER_FX', [
    isTrue(N('RECV_ADAPTER_EUR'), 'composers(address)', N('COMPOSER_ARBITRUM_FX')),
  ]),
];

export const CHECKS = [
  // the old pair before phase 0: its receive count as the public tracker records it
  check('check-wire-old-src', SEPOLIA, P('SRC_ADAPTER_FX'), P('RECV_ADAPTER_EUR', ARBITRUM), W('source', 'receiveCount'), 'true'),
  check('check-wire-old-dest', ARBITRUM, P('RECV_ADAPTER_EUR'), P('SRC_ADAPTER_FX', SEPOLIA), W('destination', 'receiveCount'), 'true'),
  // the new pair: read back after wire-src and wire-dest (still the signer's), then after the handover
  check('check-wire-src', SEPOLIA, N('SRC_ADAPTER_FX'), N('RECV_ADAPTER_EUR', ARBITRUM), L('255'), 'false'),
  check('check-wire-dest', ARBITRUM, N('RECV_ADAPTER_EUR'), N('SRC_ADAPTER_FX', SEPOLIA), L('255'), 'false'),
  check('check-handover-src', SEPOLIA, N('SRC_ADAPTER_FX'), N('RECV_ADAPTER_EUR', ARBITRUM), L('255'), 'true'),
  check('check-handover-dest', ARBITRUM, N('RECV_ADAPTER_EUR'), N('SRC_ADAPTER_FX', SEPOLIA), L('255'), 'true'),
];

const freeze = (v) => {
  if (isObject(v) && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const x of Object.values(v)) freeze(x);
  }
  return v;
};
freeze(ROWS);
freeze(CHECKS);
const BY_ID = new Map([...ROWS, ...CHECKS].map((r) => [r.id, r]));

// ── reading the context ─────────────────────────────────────────────────────────────────────────────────────────────

/** The table's own row of that id: a row is never taken from the caller. */
function tableRow(row) {
  const r = BY_ID.get(row?.id);
  if (!r) refuse('step', 'the table has no such row');
  return r;
}

function checkContext(ctx) {
  if (!isObject(ctx) || typeof ctx.address !== 'function') refuse('step', 'the table is called without its context');
  if (!isObject(ctx.pin) || ctx.pin.generation !== GENERATION) refuse('pin', `the pin is not of generation ${GENERATION}`);
}

/** value in EIP-55 form, or a refusal that names `what` and never the value. */
function addressOf(ctx, value, component, what) {
  if (typeof value !== 'string' || !ADDRESS.test(value)) refuse(component, `${what} is not an address`);
  try {
    return ctx.address(value);
  } catch {
    return refuse(component, `${what} is not an address (its checksum fails)`);
  }
}

const signerOf = (ctx) => {
  if (ctx.signer === undefined || ctx.signer === null) refuse('step', 'the signer is not derived yet');
  return addressOf(ctx, ctx.signer, 'step', 'the signer');
};

const predecessor = (ctx, chain, name) =>
  addressOf(ctx, ctx.pin.predecessor?.[chain]?.[name], 'pin', `the pin's predecessor ${chain} ${name}`);

const creatorOf = (chain, name) => ROWS.find((r) => r.creates === name && r.chain === chain);

/** P1: the pin's successor is recorded and is an address. */
function successor(ctx, chain, name) {
  const maker = creatorOf(chain, name);
  if (!maker) refuse('successor', `no row creates ${chain} ${name}`);
  const v = ctx.pin.successor?.[chain]?.[name];
  if (v === null || v === undefined) {
    refuse('successor', `the successor ${chain} ${name} is not recorded: row ${maker.id} creates it, update-tracker-set records it`);
  }
  return addressOf(ctx, v, 'successor', `the pin's successor ${chain} ${name}`);
}

function trackerAddress(ctx, path) {
  let v = ctx.privateTracker;
  for (const k of path.split('.')) v = isObject(v) && Object.hasOwn(v, k) ? v[k] : undefined;
  return addressOf(ctx, v, 'tracker', `the private tracker's ${path}`);
}

/** A value of the public tracker's wiring.<side>, once the block is the pin's old pair on the side's chain (the check
 *  scripts/demo/record-generation.mjs makes): chainId the side's chain, adapter the pin's predecessor adapter of that
 *  chain, remoteAdapter the other chain's, compared without regard to case. */
function wiring(ctx, side, field) {
  const w = ctx.publicTracker?.wiring?.[side];
  if (!isObject(w)) refuse('tracker', `the public tracker has no wiring.${side}`);
  const chain = CHAIN_OF_SIDE[side];
  if (w.chainId !== chain) refuse('tracker', `the public tracker's wiring.${side}.chainId is not ${chain}`);
  for (const [f, c] of [['adapter', chain], ['remoteAdapter', OTHER[chain]]]) {
    if (typeof w[f] !== 'string' || lc(w[f]) !== lc(predecessor(ctx, c, ADAPTER[c]))) {
      refuse('tracker', `the public tracker's wiring.${side}.${f} is not the pin's predecessor ${ADAPTER[c]} of chain ${c}`);
    }
  }
  if (field === 'receiveCount') {
    // absent on the old source pair today: WireLZ check() then reads 255
    const n = w.receiveOptionalDVNCount;
    if (n === undefined) return '255';
    if (!Number.isInteger(n) || n < 0 || n > 255) {
      refuse('tracker', `the public tracker's wiring.${side}.receiveOptionalDVNCount is not a whole number from 0 to 255`);
    }
    return String(n);
  }
  const dvns = w.requiredDVNs;
  const names = w.requiredDVNNames;
  if (!Array.isArray(dvns) || !Array.isArray(names) || dvns.length !== names.length) {
    refuse('tracker', `the public tracker's wiring.${side} has no requiredDVNs and requiredDVNNames of one length`);
  }
  // WireLZ.s.sol reads a zero EXTRA_REQUIRED_DVN as no second DVN, and the check rows read the same record
  dvns.forEach((v, i) => {
    if (typeof v === 'string' && ZERO_ADDRESS.test(v)) {
      refuse('tracker', `the public tracker's wiring.${side}.requiredDVNs[${i}] is the zero address: WireLZ would wire one required DVN`);
    }
  });
  const others = names.flatMap((n, i) => (n === LZ_LABS ? [] : [i]));
  if (others.length !== 1) {
    refuse('tracker', `the public tracker's wiring.${side} has ${others.length} required DVNs not named ${LZ_LABS}; one is expected`);
  }
  return addressOf(ctx, dvns[others[0]], 'tracker', `the public tracker's wiring.${side}.requiredDVNs[${others[0]}]`);
}

/** The discovery file's lists of `chain`, once the file is redeploy-parity's record of the pin's generation and holds
 *  both chains. */
function discoveryOf(ctx, chain) {
  const d = ctx.discovery;
  if (!isObject(d)) refuse('discovery', 'the row reads the discovery file, and there is none');
  if (d.record !== DISCOVERY_RECORD) refuse('discovery', 'the discovery file is not the record redeploy-parity --discover writes');
  if (typeof d.generation !== 'string' || d.generation !== ctx.pin.generation) {
    refuse('discovery', `the discovery file is not of the pin's generation ${GENERATION}`);
  }
  for (const c of [SEPOLIA, ARBITRUM]) if (!isObject(d.chains?.[c])) refuse('discovery', `the discovery file has no chain ${c}`);
  return d.chains[chain];
}

/** The one entry of a discovery list that `match` names. */
function namedEntry(ctx, chain, list, what, match) {
  const all = discoveryOf(ctx, chain)[list];
  if (!Array.isArray(all)) refuse('discovery', `the discovery file's ${list} of chain ${chain} is not a list`);
  const found = all.filter((e) => isObject(e) && match(e));
  if (found.length !== 1) refuse('discovery', `the discovery file holds ${found.length} ${what} on chain ${chain}; one is expected`);
  return found[0];
}

/** The old conduits of one policy on one wrapper, in the file's order, each the predecessor of a replaced contract of
 *  the chain: [{ old, name }]. */
function conduitsOf(ctx, row, d) {
  const chain = row.chain;
  const policy = lc(predecessor(ctx, chain, d.policy.name));
  const subject = lc(predecessor(ctx, chain, d.subject.name));
  const what = `${d.role} conduit entries of ${d.policy.name} on ${d.subject.name}`;
  const e = namedEntry(ctx, chain, 'conduits', what, (x) => x.role === d.role && lc(x.policy) === policy && lc(x.subject) === subject);
  if (!Array.isArray(e.conduits)) refuse('discovery', `the ${d.role} conduit entry of ${d.subject.name} on chain ${chain} has no conduits list`);
  if (d.role === 'sanctions' && e.conduits.length === 0) {
    refuse('discovery', `the sanctions CONDUITS of ${d.subject.name} on chain ${chain} is empty: the discovery found no conduit`);
  }
  const replaced = ROWS.filter((r) => r.creates && r.chain === chain).map((r) => r.creates);
  return e.conduits.map((v, i) => {
    const where = `conduit ${i + 1} of the ${d.role} entry of ${d.subject.name} on chain ${chain}`;
    const old = addressOf(ctx, v, 'discovery', where);
    const name = replaced.find((n) => lc(predecessor(ctx, chain, n)) === lc(old));
    if (!name) refuse('discovery', `${where} is the predecessor of no replaced contract: the copy needs the owner`);
    return { old, name };
  });
}

function discovered(ctx, row, d) {
  const chain = row.chain;
  if (d.list === 'conduits') return conduitsOf(ctx, row, d).map((c) => `${c.old}:${successor(ctx, chain, c.name)}`).join(',');
  if (d.list === 'vlei_verifiers') {
    const policy = lc(predecessor(ctx, chain, d.policy.name));
    const e = namedEntry(ctx, chain, 'vlei_verifiers', `vlei_verifiers entries of ${d.policy.name}`, (x) => lc(x.policy) === policy);
    if (!Array.isArray(e.verifiers) || e.verifiers.length === 0) {
      refuse('discovery', `VERIFIERS: the discovery file lists no verifier of ${d.policy.name} on chain ${chain}`);
    }
    return e.verifiers.map((v, i) => addressOf(ctx, v, 'discovery', `verifier ${i + 1} of ${d.policy.name} on chain ${chain}`)).join(',');
  }
  const gate = lc(predecessor(ctx, chain, d.gate.name));
  const e = namedEntry(ctx, chain, 'mirror_gates', `mirror_gates entries of ${d.gate.name}`, (x) => lc(x.address) === gate);
  const list = e[d.field];
  const orgId = (v, where) => {
    if (typeof v !== 'string' || !BYTES32.test(v)) refuse('discovery', `the orgId of ${where} is not 32 bytes in hex`);
    return v;
  };
  if (d.field === 'keys') {
    if (!Array.isArray(list) || list.length === 0) refuse('discovery', `KEYS: the discovery file lists no key of ${d.gate.name} on chain ${chain}`);
    return list.map((k, i) => {
      const where = `key ${i + 1} of ${d.gate.name} on chain ${chain}`;
      return `${orgId(k?.orgId, where)}:${addressOf(ctx, k?.key, 'discovery', where)}`;
    }).join(',');
  }
  // thresholds: set, and possibly empty
  if (!Array.isArray(list)) refuse('discovery', `the thresholds of ${d.gate.name} on chain ${chain} are not a list`);
  return list.map((t, i) => {
    const where = `threshold ${i + 1} of ${d.gate.name} on chain ${chain}`;
    if (typeof t?.threshold !== 'string' || !DECIMAL.test(t.threshold)) refuse('discovery', `${where} is not a decimal number`);
    return `${orgId(t.orgId, where)}:${t.threshold}`;
  }).join(',');
}

/** The handover rows' owner read, P(adapter).owner() on the step chain, as the runner answered it: one answer, an
 *  address, RECORDED_TEST_SAFE, and not the signer. */
function ownerRead(ctx, row, d) {
  const to = lc(predecessor(ctx, row.chain, d.of.name));
  const what = `${d.getter} of the predecessor ${d.of.name} on chain ${row.chain}`;
  const found = (Array.isArray(ctx.reads) ? ctx.reads : [])
    .filter((x) => isObject(x) && x.chain === row.chain && typeof x.to === 'string' && lc(x.to) === to && x.getter === d.getter);
  if (found.length !== 1) refuse('owner', `${found.length} reads of ${what}; one is expected`);
  const o = addressOf(ctx, found[0].value, 'owner', what);
  if (o !== ctx.address(RECORDED_TEST_SAFE)) refuse('owner', `${what} is not RECORDED_TEST_SAFE (scripts/wiring/README.md)`);
  if (ctx.signer !== undefined && ctx.signer !== null && o === signerOf(ctx)) refuse('owner', `${what} is the signer`);
  return o;
}

/** The value of a source for `row`. */
function valueOf(ctx, row, d) {
  switch (d.from) {
    case 'P': return predecessor(ctx, d.chain ?? row.chain, d.name);
    case 'N': return successor(ctx, d.chain ?? row.chain, d.name);
    case 'L': return d.value;
    case 'T': return trackerAddress(ctx, d.path);
    case 'W': return wiring(ctx, d.side, d.field);
    case 'D': return discovered(ctx, row, d);
    case 'R': return ownerRead(ctx, row, d);
    case 'SIGNER': return signerOf(ctx);
    case 'PEER': return `0x${'0'.repeat(24)}${valueOf(ctx, row, d.of).slice(2).toLowerCase()}`;
    default: return refuse('step', `row ${row.id} holds a source the table does not know`);
  }
}

const checkSpecs = (row) => [...(row.checks ?? []), ...(row.witness ?? []), ...(row.settings ?? [])];
const chainOfCheck = (row, c) => c.to.chain ?? row.chain;

/** Every source a row names, nested ones included. */
function sourcesOf(row) {
  const out = [];
  const visit = (d) => {
    if (!isObject(d) || typeof d.from !== 'string') return;
    out.push(d);
    for (const v of Object.values(d)) visit(v);
  };
  for (const d of Object.values(row.env)) visit(d);
  for (const c of checkSpecs(row)) for (const k of ['to', 'arg', 'expect']) visit(c[k]);
  for (const d of row.reads ?? []) visit(d);
  return out;
}

// ── the functions run-step calls ────────────────────────────────────────────────────────────────────────────────────

/** The environment of the row's function. SIGNER on a keyed row once ctx.signer is given, never on a check row. */
export function resolveEnv(row, ctx) {
  const r = tableRow(row);
  checkContext(ctx);
  const env = {};
  for (const [name, d] of Object.entries(r.env)) env[name] = valueOf(ctx, r, d);
  if (!r.id.startsWith('check-') && ctx.signer !== undefined && ctx.signer !== null) env.SIGNER = signerOf(ctx);
  return env;
}

/** The pin successors the row uses, each once: in its environment, its checks and its conduit mappings. */
export function successorsUsed(row, ctx) {
  const r = tableRow(row);
  checkContext(ctx);
  const out = [];
  const add = (chain, name) => {
    if (!out.some((u) => u.chain === chain && u.name === name)) out.push({ chain, name });
  };
  for (const d of sourcesOf(r)) {
    if (d.from === 'N') add(d.chain ?? r.chain, d.name);
    if (d.from === 'D' && d.list === 'conduits') for (const c of conduitsOf(ctx, r, d)) add(r.chain, c.name);
  }
  return out;
}

/** The chains the row reads: its own, the chain of every successor it uses (P4, P5) and of every check, and both for a
 *  CREATE row (C4: no code at the predicted address on the other chain). */
export function chainsRead(row) {
  const r = tableRow(row);
  const chains = new Set([r.chain]);
  if (r.creates) chains.add(OTHER[r.chain]);
  for (const d of sourcesOf(r)) if (d.from === 'N') chains.add(d.chain ?? r.chain);
  for (const c of checkSpecs(r)) chains.add(chainOfCheck(r, c));
  return [...chains];
}

/** The chain reads to make before forge, resolved: the section 6 probes and the X2, X3 and X4 checks. A check row has
 *  none. kind code: code at `to`; address: getter(arg) is `expect`; zero: getter(arg) is the zero address; bool:
 *  getter(arg) is `expect`; bytes32: getter(arg) is the word `expect`. */
export function checksOf(row, ctx) {
  const r = tableRow(row);
  checkContext(ctx);
  return checkSpecs(r).map((c) => resolvedCheck(ctx, r, c));
}

/** One check of `row`, resolved as checksOf returns it. */
const resolvedCheck = (ctx, row, c) => ({
  chain: chainOfCheck(row, c),
  kind: c.kind,
  to: valueOf(ctx, row, c.to),
  getter: c.getter ?? null,
  arg: c.arg === undefined ? null : valueOf(ctx, row, c.arg),
  expect: c.expect === undefined ? null : valueOf(ctx, row, c.expect),
});

/** The chain reads the runner makes before any key, resolved: [{ chain, to, getter }], the handover rows' owner read
 *  R(of, getter) on the step chain, none for another row. The runner hands their answers back in ctx.reads. */
export function readsOf(row, ctx) {
  const r = tableRow(row);
  checkContext(ctx);
  return (r.reads ?? []).map((d) => ({ chain: r.chain, to: valueOf(ctx, r, d.of), getter: d.getter }));
}

/** X4 before any key: the handover rows' witness, then their settings, resolved as checksOf resolves them, from
 *  ctx.reads and without the signer (none of them names it; ownerRead leaves its signer check to resolveEnv once the
 *  signer is derived). checksOf returns them again, after the row's checks. None for another row. */
export function checksBeforeKey(row, ctx) {
  const r = tableRow(row);
  checkContext(ctx);
  return [...(r.witness ?? []), ...(r.settings ?? [])].map((c) => resolvedCheck(ctx, r, c));
}

/** P1 to P3 for one successor { chain, name }: the pin records it (P1); the private tracker holds exactly one
 *  generations entry of its CREATE row that records it alone, and its contracts hold it (P2); that entry is the signer's
 *  and one of its nonces gives it as the signer's CREATE (P3). Returns the successor in EIP-55 form. */
export function provenance(s, ctx) {
  checkContext(ctx);
  const chain = Number(s?.chain);
  const name = s?.name;
  if (!Object.hasOwn(SIDE, chain) || typeof name !== 'string' || !Object.hasOwn(RECORDED_AS[chain], name)) {
    refuse('successor', 'provenance is asked for a contract no row creates');
  }
  const value = successor(ctx, chain, name);
  const maker = creatorOf(chain, name);
  const key = `${SIDE[chain]}.${RECORDED_AS[chain][name]}`;
  const generations = ctx.privateTracker?.generations;
  if (!Array.isArray(generations)) refuse('successor', `the private tracker has no generations list to prove ${chain} ${name} by`);
  const entries = generations.filter((g) => isObject(g) && g.generation === GENERATION && g.step === maker.id && g.chainId === chain);
  if (entries.length !== 1) {
    refuse('successor', `the private tracker holds ${entries.length} generations entries of row ${maker.id} on chain ${chain} for ${name}; one is expected`);
  }
  const [g] = entries;
  const keys = isObject(g.successor) ? Object.keys(g.successor) : [];
  if (keys.length !== 1 || keys[0] !== key) refuse('successor', `the generations entry of row ${maker.id} does not record ${name} alone under ${key}`);
  if (typeof g.successor[key] !== 'string' || lc(g.successor[key]) !== lc(value)) {
    refuse('successor', `the generations entry of row ${maker.id} records another ${name} than the pin`);
  }
  const held = ctx.privateTracker[SIDE[chain]]?.contracts?.[RECORDED_AS[chain][name]];
  if (typeof held !== 'string' || lc(held) !== lc(value)) refuse('successor', `the private tracker's ${key} is not the pin's successor ${name}`);
  const signer = signerOf(ctx);
  if (typeof g.signer !== 'string' || lc(g.signer) !== lc(signer)) {
    refuse('successor', `the generations entry of row ${maker.id} (${name}) is not the signer's`);
  }
  const txs = Array.isArray(g.txs) ? g.txs : [];
  const made = txs.some((t) => Number.isSafeInteger(t?.nonce) && t.nonce >= 0 && lc(ctx.createAddress(signer, t.nonce)) === lc(value));
  if (!made) refuse('successor', `no nonce of the generations entry of row ${maker.id} gives ${name} as the signer's CREATE`);
  return value;
}
