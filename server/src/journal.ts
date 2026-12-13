// Les evidencing records que la CHAINE ecrit : les evenements des wrappers du pack (Administrative Control,
// wrap et unwrap, contexte pose) et du Policy Manager (configuration, evaluation), lus dans le journal depuis
// le bloc de deploiement et rendus dans la forme a six champs. Le service n'invente aucun record : ce qui
// vient d'ici porte le hash de sa transaction et l'acteur est l'emetteur de cette transaction.
import { Contract, Interface, formatUnits, type Log } from 'ethers';
import { CHAIN_ID, socle, wrappers, type Hex } from './config.js';
import { provider } from './chaine.js';

const WRAPPER_EVENTS = new Interface([
  'event TokenWrap(address indexed from, address indexed to, uint256 amount, address underlying)',
  'event TokenUnwrap(address indexed from, address indexed to, uint256 amount, address underlying)',
  'event AddressRestricted(address indexed account, bool restricted, string reason)',
  'event BalanceFrozen(address indexed account, uint256 amount, string reason)',
  'event ForcedTransfer(address indexed from, address indexed to, uint256 amount, string reason)',
  'event PolicyManagerSet(address indexed manager)',
  'event Paused(address indexed by)',
  'event Unpaused(address indexed by)',
]);
const MANAGER_EVENTS = new Interface([
  'event PolicyAdded(address indexed target, bytes4 indexed selector, address policy, uint256 position)',
  'event PolicyRemoved(address indexed target, bytes4 indexed selector, address policy)',
  'event ActivationSet(address indexed target, bytes4 indexed selector, bool active)',
  'event PolicyVersionBumped(address indexed target, uint64 version, string label)',
  'event PolicyRunComplete(address indexed sender, address indexed target, bytes4 indexed selector, uint64 version)',
  'event TargetAttached(address indexed target)',
]);

export interface RecordChaine {
  id: string; actionType: string; time: string; transactionOrEventId: string; affectedObject: string; actor: string; outcome: string; tx: Hex; chainId: number; block: number;
}

const cache = new Map<string, { bloc: number; records: RecordChaine[] }>();
const heures = new Map<number, string>();
async function heureDe(bloc: number): Promise<string> {
  if (!heures.has(bloc)) { const b = await provider.getBlock(bloc); heures.set(bloc, new Date(Number(b?.timestamp ?? 0) * 1000).toISOString()); }
  return heures.get(bloc)!;
}
const acteurs = new Map<string, string>();
async function acteurDe(tx: Hex): Promise<string> {
  if (!acteurs.has(tx)) { const t = await provider.getTransaction(tx); acteurs.set(tx, t?.from ?? 'unknown'); }
  return acteurs.get(tx)!;
}

/** Les records du journal, depuis le bloc du socle ; mis en cache par bloc, relus par tranches de 5 000 blocs. */
export async function recordsDuJournal(): Promise<RecordChaine[]> {
  const s = socle();
  if (!s) return [];
  const tete = await provider.getBlockNumber();
  const ws = wrappers();
  const cibles: { address: Hex; symbol: string; decimals: number; iface: Interface; objet: string; depuis: number }[] = [];
  for (const w of ws) {
    const dec = Number(await new Contract(w.PolicyWrapper, ['function decimals() view returns (uint8)'], provider).decimals());
    cibles.push({ address: w.PolicyWrapper, symbol: w.symbol, decimals: dec, iface: WRAPPER_EVENTS, objet: `Policy Wrapper ${w.symbol} ${w.PolicyWrapper}`, depuis: w.block });
  }
  cibles.push({ address: s.PolicyManager, symbol: '', decimals: 0, iface: MANAGER_EVENTS, objet: `Policy Manager ${s.PolicyManager}`, depuis: s.block });
  const out: RecordChaine[] = [];
  for (const c of cibles) {
    const k = c.address.toLowerCase();
    const prev = cache.get(k) ?? { bloc: c.depuis - 1, records: [] };
    for (let de = prev.bloc + 1; de <= tete; de += 5000) {
      const a = Math.min(de + 4999, tete);
      let logs: Log[] = [];
      try { logs = await provider.getLogs({ address: c.address, fromBlock: de, toBlock: a }); } catch { break; }
      for (const l of logs) {
        let ev; try { ev = c.iface.parseLog({ topics: [...l.topics], data: l.data }); } catch { continue; }
        if (!ev) continue;
        const r = await traduire(ev.name, ev.args as unknown as Record<string, unknown>, c, l);
        if (r) prev.records.push(r);
      }
      prev.bloc = a;
    }
    cache.set(k, prev);
    out.push(...prev.records);
  }
  return out.sort((x, y) => y.block - x.block);
}

async function traduire(nom: string, a: Record<string, unknown>, c: { symbol: string; decimals: number; objet: string }, l: Log): Promise<RecordChaine | null> {
  const base = { time: await heureDe(l.blockNumber), actor: await acteurDe(l.transactionHash as Hex), tx: l.transactionHash as Hex, chainId: CHAIN_ID, block: l.blockNumber, affectedObject: c.objet, id: `CH-${l.blockNumber}-${l.index}` };
  const montant = (v: unknown) => `${formatUnits(v as bigint, c.decimals)} ${c.symbol}`;
  switch (nom) {
    case 'TokenWrap': return { ...base, actionType: 'wrap', transactionOrEventId: `wrap:${l.transactionHash}`, outcome: `${montant(a.amount)} issued to ${a.to}, underlying locked` };
    case 'TokenUnwrap': return { ...base, actionType: 'unwrap', transactionOrEventId: `unwrap:${l.transactionHash}`, outcome: `${montant(a.amount)} burnt, underlying released to ${a.to}` };
    case 'AddressRestricted': return { ...base, actionType: 'administrative-control:restrict', transactionOrEventId: `restrict:${a.account}`, outcome: `${a.account} ${a.restricted ? 'restricted' : 'freed'}: ${a.reason}` };
    case 'BalanceFrozen': return { ...base, actionType: 'administrative-control:freeze', transactionOrEventId: `freeze:${a.account}`, outcome: `${montant(a.amount)} frozen at ${a.account}: ${a.reason}` };
    case 'ForcedTransfer': return { ...base, actionType: 'administrative-control:forced-transfer', transactionOrEventId: `forced:${l.transactionHash}`, outcome: `${montant(a.amount)} moved from ${a.from} to ${a.to}: ${a.reason}` };
    case 'Paused': return { ...base, actionType: 'administrative-control:pause', transactionOrEventId: `pause:${l.transactionHash}`, outcome: 'wrapper paused: no wrap, unwrap or transfer until unpause' };
    case 'Unpaused': return { ...base, actionType: 'administrative-control:unpause', transactionOrEventId: `pause:${l.transactionHash}`, outcome: 'wrapper running again' };
    case 'PolicyManagerSet': return { ...base, actionType: 'policy-manager-attached', transactionOrEventId: `attach:${l.transactionHash}`, outcome: `attached to Policy Manager ${a.manager}` };
    case 'PolicyAdded': return { ...base, actionType: 'policy-configuration', transactionOrEventId: `policy:${a.target}`, outcome: `policy ${a.policy} added at position ${a.position} on ${a.selector} for ${a.target}` };
    case 'PolicyRemoved': return { ...base, actionType: 'policy-configuration', transactionOrEventId: `policy:${a.target}`, outcome: `policy ${a.policy} removed from ${a.selector} for ${a.target}` };
    case 'ActivationSet': return { ...base, actionType: 'policy-activation', transactionOrEventId: `policy:${a.target}`, outcome: `${a.selector} on ${a.target} ${a.active ? 'activated' : 'suspended'}` };
    case 'PolicyVersionBumped': return { ...base, actionType: 'policy-version', transactionOrEventId: `policy:${a.target}`, outcome: `version ${a.version}${a.label ? ` (${a.label})` : ''} for ${a.target}` };
    case 'PolicyRunComplete': return { ...base, actionType: 'compliance-enforcement', transactionOrEventId: `run:${l.transactionHash}`, outcome: `${a.selector} on ${a.target} by ${a.sender} allowed under policy version ${a.version}` };
    case 'TargetAttached': return { ...base, actionType: 'policy-manager-attached', transactionOrEventId: `attach:${a.target}`, outcome: `${a.target} attached` };
    default: return null;
  }
}
