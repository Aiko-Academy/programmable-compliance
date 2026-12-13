// Le client de l'API du service : meme origine, sous le prefixe de la plateforme derriere nginx ou a la
// racine en direct. Le prefixe est le premier segment du chemin quand il n'est pas une route de l'app.
const SEGMENT = window.location.pathname.split('/').filter(Boolean)[0];
const ROUTES = ['transfer', 'repo', 'stablecoin', 'policy-manager', 'records', 'toolkit'];
export const BASE = SEGMENT && !ROUTES.includes(SEGMENT) ? `/${SEGMENT}` : '';

export async function api<T>(chemin: string, init?: RequestInit): Promise<T> {
  const r = await fetch(`${BASE}${chemin}`, { cache: 'no-store', headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) }, ...init });
  const j = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
  return j;
}

export type Hex = `0x${string}`;
export interface Partie { code: string; nom: string; bic: string; pays: string; wallet: Hex; role: string; ccid: Hex; hasIdentity: boolean; kybValid: boolean; lei?: string; schemaSaid?: Hex; credentialSaid?: Hex; explorer: string }
export interface Wrapper {
  address: Hex; symbol: string; name: string; decimals: number; totalSupply: string; underlying: Hex; underlyingSymbol: string; paused: boolean; attached: boolean;
  policyVersion: number; policyVersionLabel: string; policyDescriptor: Hex; active: boolean; policies: { address: Hex; name: string; position: number }[];
  requiredChecks: string[]; binding: { enabled: boolean; ttl: number; skew: number; singleUse: boolean }; gate: { enabled: boolean; credentialType: Hex }; explorer: string; chainId?: number;
}
export interface Record6 { id: string; actionType: string; time: string; transactionOrEventId: string; affectedObject: string; actor: string; outcome: string; tx?: Hex; chainId?: number }
export interface CheckResult { check: string; outcome: 'PASS' | 'FAIL' | 'FURTHER_HANDLING'; evidence?: string; trustedIssuer?: string }
export interface Transfert {
  id: string; createdAt: string; status: string; wrapper: Hex; symbol: string; decimals: number; amount: string; amountUnits: string; originator: string; beneficiary: string;
  envelope: { uetr: Hex; asset: Hex; amount: string; datetime: number; mediationPattern: string; parties: { role: string; wallet: Hex; jurisdiction: string; ccid?: Hex; dataHash?: Hex; offLedgerData?: Record<string, unknown>; preValidationProofs: string[] }[] };
  envelopeHash: Hex; evidence: { wallet: Hex; ccid: Hex; credentialValid: boolean; lei?: string }[];
  attestation?: { id: string; outcome: 'PASS' | 'REJECT'; results: CheckResult[]; policyVersion: { number: string; label: string; descriptor: Hex }; trustDependencies: string[]; evaluatedAt: number; hash: Hex; items: unknown[]; labels: Record<string, string> };
  legs: { name: string; tx: Hex; explorer: string; block?: number; chainId?: number; chaine?: string }[]; refusal?: { policy?: Hex; reason: string; source?: 'policy' | 'node' }; records: Record6[];
  instructed?: { amount: string; currency: string; rate: number }; noeud?: { preValidationId: string; status?: string; complianceOutcome?: string; attestationHash?: string; route?: string };
}
export const court = (a?: string) => (a && a.length > 14 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a ?? '');
export const uuid = (b16: string) => `${b16.slice(2, 10)}-${b16.slice(10, 14)}-${b16.slice(14, 18)}-${b16.slice(18, 22)}-${b16.slice(22, 34)}`;
export const nombre = (v: string | number, d = 2) => Number(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });

// Le cas d'usage 2, le repo (lot 6).
export interface Fx { pair: string; eurPerUsd: string; source: Hex; chainId: number; block: number; quotedUsd: string; eurIn: string }
export interface PrixSigne { value: string; currency: string; price36: string; scale: string; signer: Hex; signedAt: number; signature: Hex; hash: Hex; block?: number; nav?: { value: string; currency: string }; fx?: Fx }
export interface Attestee { leg: string; wrapper: Hex; symbol: string; from: Hex; to: Hex; amount: string; attestation: NonNullable<Transfert['attestation']>; settledTx?: Hex }
export interface Repo {
  id: string; uetr: Hex; createdAt: string; variant: 'A' | 'B' | 'C' | 'D'; status: string;
  borrower: string; lender: string; liquidator?: string;
  cash: { wrapper: Hex; symbol: string; decimals: number; amount: string; units: string; chainId?: number };
  collateral: { wrapper: Hex; symbol: string; decimals: number; quantity: string; units: string; chainId?: number };
  rateBps: number; lltvBps: number; initialLtvBps: number; maturity: string; openedAt?: number;
  price: PrixSigne; envelope: Transfert['envelope']; envelopeHash: Hex; evidence: Transfert['evidence'];
  attestations: Attestee[]; legs: (Transfert['legs'][number] & { attestation?: string })[]; refusal?: { policy?: Hex; reason: string; leg: string };
  liquidation?: { trigger?: { time: string; ltvBps: number; record: string }; attempts: { liquidator: string; wallet: Hex; outcome: string; time: string; record: string }[] };
  health: { collateralValue: string; debt: string; debtUnits: string; accruedDays: number; ltvBps: number; lltvBps: number; isHealthy: boolean };
  records: Record6[]; keysAvailable: { borrower: boolean; lender: boolean; liquidator: boolean };
  crossLedgerGaps?: { phase: string; first: { leg: string; chainId: number; block: number; tx: Hex }; second: { leg: string; chainId: number; block: number; tx: Hex }; seconds: number; between: string }[];
  market?: { Morpho: Hex; MarketGate: Hex; SignedPriceOracle: Hex; marketId: Hex; mode?: 'wrapped' | 'unwrap' };
}
export type Variantes = Record<'A' | 'B' | 'C' | 'D', { cash: string; collateral: string; borrower: string; lender: string; liquidator?: string; currency: string; defaultPrice: string; label: string; frame: string; cashChain?: number; cashOptions?: { symbol: string; label: string }[]; nav?: { currency: string; defaultValue: string } }>;

// Le second cas de transfert : EURX et SGDX directement sur Hoodi, le dealer FX comme intermediaire (16 septembre).
export interface Stablecoin {
  id: string; createdAt: string; status: string;
  wrapperEurx: Hex; symbolEurx: string; wrapperSgdx: Hex; symbolSgdx: string; decimals: number;
  amount: string; amountUnits: string; symbol: string; delivered: string; deliveredUnits: string; rate: number;
  originator: string; intermediary: string; beneficiary: string;
  envelope: Transfert['envelope']; envelopeHash: Hex; evidence: Transfert['evidence'];
  attestations: Attestee[]; legs: (Transfert['legs'][number] & { attestation?: string; leg?: string })[];
  refusal?: { policy?: Hex; reason: string; leg?: string }; records: Record6[];
}
