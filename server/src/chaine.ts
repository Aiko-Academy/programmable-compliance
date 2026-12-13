// La lecture de la chaine : ce que les ecrans montrent vient d'ici, a chaque affichage, jamais d'une copie.
import { Contract, JsonRpcProvider, keccak256, toUtf8Bytes, formatUnits } from 'ethers';
import { CHAIN_ID, rpcDe, socle, wrappers, parties, explorateurAdresse, type Hex, type PartieConfig, type JeuDePortefeuilles } from './config.js';
import { fournisseurPour } from './gaz.js';

/** Un fournisseur par chaine : la chaine servie (Hoodi) par defaut, le Shared Ledger pour le cash du cas 2C. */
const fournisseurs = new Map<number, JsonRpcProvider>();
export function providerDe(chainId: number = CHAIN_ID): JsonRpcProvider {
  let p = fournisseurs.get(chainId);
  if (!p) {
    const url = rpcDe(chainId);
    if (!url) throw new Error(`no RPC for chain ${chainId} (PC_RPC_${chainId})`);
    // another ledger than the served chain: a zero-fee one signs at gas price 0 (gaz.ts)
    p = chainId === CHAIN_ID ? new JsonRpcProvider(url, undefined, { cacheTimeout: -1 }) : fournisseurPour(url, chainId);
    fournisseurs.set(chainId, p);
  }
  return p;
}
export const provider = providerDe(CHAIN_ID);
export const KYB = keccak256(toUtf8Bytes('common.kyb')) as Hex;
export const TRANSFER = '0xa9059cbb' as Hex;
export const TRANSFER_FROM = '0x23b872dd' as Hex;

const ABI = {
  ids: ['function getIdentity(address) view returns (bytes32)', 'function getAccounts(bytes32) view returns (address[])', 'function owner() view returns (address)'],
  creds: ['function validate(bytes32,bytes32) view returns (bool)', 'function credentialData(bytes32,bytes32) view returns (bytes)', 'function dataValidator(bytes32) view returns (address)', 'function owner() view returns (address)'],
  manager: ['function getPolicies(address,bytes4) view returns (address[])', 'function policyVersion(address) view returns (uint64)', 'function policyVersionLabel(address) view returns (string)',
    'function policyDescriptor(address,bytes4) view returns (bytes32)', 'function isActive(address,bytes4) view returns (bool)', 'function scopeOf(address) view returns (bytes4[])', 'function isAttached(address) view returns (bool)', 'function owner() view returns (address)'],
  required: ['function requiredChecks(address) view returns (string[])', 'function owner() view returns (address)'],
  binding: ['function binding(address) view returns (tuple(bool enabled,uint32 ttl,uint32 skew,bool singleUse))', 'function owner() view returns (address)'],
  identityGated: ['function gate(address) view returns (tuple(bool enabled,bytes32 credentialType))', 'function isExempt(address,address) view returns (bool)', 'function owner() view returns (address)'],
  validator: ['function institutionVerifier() view returns (address)', 'function teeVerifier() view returns (address)', 'function owner() view returns (address)'],
  wrapper: ['function symbol() view returns (string)', 'function name() view returns (string)', 'function decimals() view returns (uint8)', 'function totalSupply() view returns (uint256)',
    'function underlying() view returns (address)', 'function balanceOf(address) view returns (uint256)', 'function paused() view returns (bool)', 'function isRestricted(address) view returns (bool)',
    'function frozenOf(address) view returns (uint256)', 'function policyManager() view returns (address)', 'function hasRole(bytes32,address) view returns (bool)'],
  erc20: ['function symbol() view returns (string)', 'function decimals() view returns (uint8)', 'function balanceOf(address) view returns (uint256)'],
  keys: ['function keysOf(bytes32) view returns (tuple(bytes32 qx,bytes32 qy,bool active)[])'],
  zk: ['function verifierOf(bytes32) view returns (address)'],
  adapter: ['function verifier() view returns (address)', 'function selector() view returns (bytes4)'],
  tee: ['function isTrusted(bytes32) view returns (bool)'],
};
const ZERO32 = ('0x' + '00'.repeat(32)) as Hex;
const c = (a: Hex, abi: string[], chainId: number = CHAIN_ID) => new Contract(a, abi, providerDe(chainId));

/**
 * THE BINDING DOMAIN IS READ ON THE POLICY INSTALLED ON THE WRAPPER, never assumed (2026-10-26). The SDK's
 * constant says `LegBinding/v2`, the stack renamed on 2026-10-12; the stablecoin and repo wrappers still carry
 * the policy deployed before (0xa7E805b6, `settlementLegBinding/v2`), so every digest signed with the constant was
 * refused "not bound to this transfer" (repo since 2026-10-09 at least). One read per wrapper, kept for the
 * process; `undefined` (no binding policy found) leaves the SDK's constant.
 */
const domaines = new Map<string, Hex | undefined>();
export async function domaineDeLiaison(wrapper: Hex, chainId: number = CHAIN_ID): Promise<Hex | undefined> {
  const k = `${chainId}:${wrapper.toLowerCase()}`;
  if (domaines.has(k)) return domaines.get(k);
  let trouve: Hex | undefined;
  try {
    const m = c((await c(wrapper, ABI.wrapper, chainId).policyManager()) as Hex, ABI.manager, chainId);
    const lire = async (sel: Hex) => { try { return (await m.getPolicies(wrapper, sel)) as Hex[]; } catch { return [] as Hex[]; } };
    const pol = [...new Set([...(await lire(TRANSFER_FROM)), ...(await lire(TRANSFER))])];
    for (const p of pol) {
      try { trouve = (await c(p, ['function BINDING_DOMAIN() view returns (bytes32)'], chainId).BINDING_DOMAIN()) as Hex; break; } catch { /* not a binding policy */ }
    }
  } catch { trouve = undefined; }
  domaines.set(k, trouve);
  return trouve;
}

/**
 * THE SIGNING DOMAIN TOO IS READ ON CHAIN (2026-10-26). The verifier behind the attestation validator installed
 * on the wrapper hashes under its own DOMAIN_SEPARATOR(): `settlementInstitutionSig`, before the rename of
 * 2026-10-12, where the SDK names `InstitutionSig`. Signed under the SDK's name, every attestation of the
 * stablecoin and repo cases was "not authentic". One read per wrapper; `undefined` leaves the SDK's domain.
 */
const separateurs = new Map<string, Hex | undefined>();
export async function separateurAttestation(wrapper: Hex, chainId: number = CHAIN_ID): Promise<Hex | undefined> {
  const k = `${chainId}:${wrapper.toLowerCase()}`;
  if (separateurs.has(k)) return separateurs.get(k);
  let trouve: Hex | undefined;
  try {
    const m = c((await c(wrapper, ABI.wrapper, chainId).policyManager()) as Hex, ABI.manager, chainId);
    const lire = async (sel: Hex) => { try { return (await m.getPolicies(wrapper, sel)) as Hex[]; } catch { return [] as Hex[]; } };
    for (const p of [...new Set([...(await lire(TRANSFER_FROM)), ...(await lire(TRANSFER))])]) {
      try {
        const v = (await c(p, ABI.validator, chainId).institutionVerifier()) as Hex;
        const d = c(v, ['function DOMAIN_SEPARATOR() view returns (bytes32)', 'function domainSeparator() view returns (bytes32)'], chainId);
        trouve = (await d.domainSeparator().catch(() => d.DOMAIN_SEPARATOR())) as Hex; // both spellings exist on the fleet
        break;
      } catch { /* not the attestation validator */ }
    }
  } catch { trouve = undefined; }
  separateurs.set(k, trouve);
  return trouve;
}

export interface Partie extends PartieConfig {
  ccid: Hex; hasIdentity: boolean; kybValid: boolean; lei?: string; schemaSaid?: Hex; credentialSaid?: Hex; explorer: string;
}

/** Les parties, avec ce que l'Identity Manager du pack dit d'elles a l'instant de la lecture. */
export async function lireParties(jeu: JeuDePortefeuilles = 'commun'): Promise<Partie[]> {
  const s = socle();
  const out: Partie[] = [];
  for (const p of parties(jeu)) {
    let ccid = ZERO32, kybValid = false, lei: string | undefined, schemaSaid: Hex | undefined, credentialSaid: Hex | undefined;
    if (s) {
      ccid = (await c(s.IdentityRegistry, ABI.ids).getIdentity(p.wallet)) as Hex;
      if (ccid !== ZERO32) {
        const cr = c(s.CredentialRegistry, ABI.creds);
        kybValid = (await cr.validate(ccid, KYB)) as boolean;
        const data = (await cr.credentialData(ccid, KYB)) as string;
        if (data && data.length >= 2 + 2 * 85) {
          lei = Buffer.from(data.slice(2, 42), 'hex').toString('latin1');
          schemaSaid = ('0x' + data.slice(42, 106)) as Hex;
          credentialSaid = ('0x' + data.slice(106, 170)) as Hex;
        }
      }
    }
    out.push({ ...p, ccid, hasIdentity: ccid !== ZERO32, kybValid, lei, schemaSaid, credentialSaid, explorer: explorateurAdresse(p.wallet) });
  }
  return out;
}

export interface WrapperLu {
  address: Hex; symbol: string; name: string; decimals: number; totalSupply: string; underlying: Hex; underlyingSymbol: string; paused: boolean; attached: boolean;
  policyVersion: number; policyVersionLabel: string; policyDescriptor: Hex; active: boolean; policies: { address: Hex; name: string; position: number }[];
  requiredChecks: string[]; binding: { enabled: boolean; ttl: number; skew: number; singleUse: boolean }; gate: { enabled: boolean; credentialType: Hex };
  explorer: string; chainId: number;
}

function nomPolitique(a: Hex, chainId: number = CHAIN_ID): string {
  const s = socle(chainId); if (!s) return a;
  const m: Record<string, string> = { [s.RequiredChecksPolicy.toLowerCase()]: 'RequiredChecksPolicy', [s.EnvelopeBindingPolicy.toLowerCase()]: 'EnvelopeBindingPolicy',
    [s.IdentityGatedPolicy.toLowerCase()]: 'IdentityGatedPolicy', [s.AttestationValidatorPolicy.toLowerCase()]: 'AttestationValidatorPolicy' };
  return m[a.toLowerCase()] ?? a;
}

/** Un wrapper du pack, tel que la chaine le rend : symbole, version de politique, pipeline, controles requis. */
export async function lireWrapper(address: Hex, chainId: number = CHAIN_ID): Promise<WrapperLu> {
  const s = socle(chainId);
  const w = c(address, ABI.wrapper, chainId);
  const [symbol, name, decimals, totalSupply, underlying, paused, policyManager] = await Promise.all([w.symbol(), w.name(), w.decimals(), w.totalSupply(), w.underlying(), w.paused(), w.policyManager()]);
  let underlyingSymbol = '';
  try { underlyingSymbol = (await c(underlying as Hex, ABI.erc20, chainId).symbol()) as string; } catch { underlyingSymbol = '?'; }
  const base = { address, symbol: symbol as string, name: name as string, decimals: Number(decimals), totalSupply: formatUnits(totalSupply as bigint, Number(decimals)), underlying: underlying as Hex, underlyingSymbol, paused: paused as boolean, explorer: explorateurAdresse(address, chainId), chainId };
  if (!s || (policyManager as string).toLowerCase() !== s.PolicyManager.toLowerCase()) {
    return { ...base, attached: false, policyVersion: 0, policyVersionLabel: '', policyDescriptor: ZERO32, active: false, policies: [], requiredChecks: [], binding: { enabled: false, ttl: 0, skew: 0, singleUse: false }, gate: { enabled: false, credentialType: ZERO32 } };
  }
  const m = c(s.PolicyManager, ABI.manager, chainId);
  const [pol, version, label, descriptor, active, attached, required, binding, gate] = await Promise.all([
    m.getPolicies(address, TRANSFER), m.policyVersion(address), m.policyVersionLabel(address), m.policyDescriptor(address, TRANSFER), m.isActive(address, TRANSFER), m.isAttached(address),
    c(s.RequiredChecksPolicy, ABI.required, chainId).requiredChecks(address), c(s.EnvelopeBindingPolicy, ABI.binding, chainId).binding(address), c(s.IdentityGatedPolicy, ABI.identityGated, chainId).gate(address),
  ]);
  return {
    ...base, attached: attached as boolean, policyVersion: Number(version), policyVersionLabel: label as string, policyDescriptor: descriptor as Hex, active: active as boolean,
    policies: (pol as Hex[]).map((a, i) => ({ address: a, name: nomPolitique(a, chainId), position: i })),
    requiredChecks: [...(required as string[])],
    binding: { enabled: binding.enabled as boolean, ttl: Number(binding.ttl), skew: Number(binding.skew), singleUse: binding.singleUse as boolean },
    gate: { enabled: gate.enabled as boolean, credentialType: gate.credentialType as Hex },
  };
}

export async function lireWrappers(): Promise<WrapperLu[]> {
  const out: WrapperLu[] = [];
  for (const w of wrappers()) out.push(await lireWrapper(w.PolicyWrapper));
  return out;
}

/** Le solde d'une adresse sur un wrapper et sur son sous-jacent, en unites lisibles. */
export async function soldes(wrapper: Hex, compte: Hex, chainId: number = CHAIN_ID): Promise<{ wrapped: string; underlying: string; symbol: string; underlyingSymbol: string; decimals: number }> {
  const w = c(wrapper, ABI.wrapper, chainId);
  const [dec, sym, u] = await Promise.all([w.decimals(), w.symbol(), w.underlying()]);
  const uc = c(u as Hex, ABI.erc20, chainId);
  const [b, ub, usym] = await Promise.all([w.balanceOf(compte), uc.balanceOf(compte), uc.symbol().catch(() => '?')]);
  return { wrapped: formatUnits(b as bigint, Number(dec)), underlying: formatUnits(ub as bigint, Number(dec)), symbol: sym as string, underlyingSymbol: usym as string, decimals: Number(dec) };
}

/** Les dependances de confiance : les verificateurs que la politique de verification lit, les proprietaires. */
export async function lireGouvernance() {
  const s = socle();
  if (!s) return null;
  const v = c(s.AttestationValidatorPolicy, ABI.validator);
  const [inst, tee, ownerManager, ownerIds, ownerCreds, ownerReq, ownerBind, ownerGate, ownerVal, validatorKyb] = await Promise.all([
    v.institutionVerifier(), v.teeVerifier(), c(s.PolicyManager, ABI.manager).owner(), c(s.IdentityRegistry, ABI.ids).owner(), c(s.CredentialRegistry, ABI.creds).owner(),
    c(s.RequiredChecksPolicy, ABI.required).owner(), c(s.EnvelopeBindingPolicy, ABI.binding).owner(), c(s.IdentityGatedPolicy, ABI.identityGated).owner(), v.owner(),
    c(s.CredentialRegistry, ABI.creds).dataValidator(KYB),
  ]);
  // Les verificateurs a divulgation nulle poses dans le registre du pack, par code du whitepaper.
  const zk = c(s.ZkCheckRegistry, ABI.zk);
  const zkVerifiers: { check: string; adapter: Hex; verifier: Hex; selector: string }[] = [];
  for (const code of ['sanctions-screening', 'holder-kyc-attestation', 'investor-eligibility']) {
    const a = (await zk.verifierOf(keccak256(toUtf8Bytes(code)))) as Hex;
    if (a === '0x0000000000000000000000000000000000000000') continue;
    try { const ad = c(a, ABI.adapter); zkVerifiers.push({ check: code, adapter: a, verifier: (await ad.verifier()) as Hex, selector: (await ad.selector()) as string }); } catch { zkVerifiers.push({ check: code, adapter: a, verifier: a, selector: '' }); }
  }
  return {
    chainId: CHAIN_ID, socle: s,
    trustDependencies: { institutionVerifier: inst as Hex, teeVerifier: tee as Hex, kybValidator: validatorKyb as Hex, zkVerifiers },
    governance: [
      { function: 'order, activate, version the policies', object: 'PolicyManager', holder: ownerManager as Hex, how: 'owner()' },
      { function: 'name the required checks per wrapper', object: 'RequiredChecksPolicy', holder: ownerReq as Hex, how: 'owner()' },
      { function: 'bind attestations to legs (TTL, single use)', object: 'EnvelopeBindingPolicy', holder: ownerBind as Hex, how: 'owner()' },
      { function: 'admit identities and credentials', object: 'IdentityRegistry, CredentialRegistry', holder: `${ownerIds}${(ownerIds as string).toLowerCase() === (ownerCreds as string).toLowerCase() ? '' : ' / ' + ownerCreds}`, how: 'owner()' },
      { function: 'choose the verifiers, exempt infrastructure', object: 'AttestationValidatorPolicy, IdentityGatedPolicy', holder: `${ownerVal}${(ownerVal as string).toLowerCase() === (ownerGate as string).toLowerCase() ? '' : ' / ' + ownerGate}`, how: 'owner()' },
    ],
  };
}

/** L'Administrative Control d'un wrapper pour une liste d'adresses : pause, restriction, gel. */
export async function lireControle(wrapper: Hex, comptes: Hex[]) {
  const w = c(wrapper, ABI.wrapper);
  const [paused, dec] = await Promise.all([w.paused(), w.decimals()]);
  const lignes = [];
  for (const a of comptes) {
    const [r, f] = await Promise.all([w.isRestricted(a), w.frozenOf(a)]);
    lignes.push({ account: a, restricted: r as boolean, frozen: formatUnits(f as bigint, Number(dec)) });
  }
  return { paused: paused as boolean, accounts: lignes };
}
