// Gas on the ledgers PC signs on (owner gate 2026-11-23). The Shared ledger testnet (6565) and its test chain (65650)
// run --min-gas-price=0 on every node and a zeroBaseFee genesis (the host the node/docker-compose.besu.yaml, genesis.json):
// a transaction at gas price 0 is valid there. Their eth_gasPrice follows recent traffic (1000 wei at 15:34 UTC, 0 at
// 18:04 UTC on 2026-11-23); signing at that suggestion left the 2C parties' legs pooled from 13 to 23 November, the
// parties holding no coin. So a zero-fee ledger's provider is pinned at gas price 0, and before a leg the signer's
// balance is read against its gas budget: a shortfall refuses the leg at once, the ledger named, instead of a run that
// waits for a transaction no validator will mine.
import { FeeData, JsonRpcProvider } from 'ethers';

export const CHAINES_SANS_FRAIS = new Set<number>([6565, 65650]);

/** The provider of a zero-fee ledger: fees are always a legacy gas price of 0. */
class FournisseurSansFrais extends JsonRpcProvider {
  override async getFeeData(): Promise<FeeData> { return new FeeData(0n, null, null); }
}

/** The provider PC reads and signs with on a ledger other than its served chain (static network, no cache). */
export function fournisseurPour(url: string, chainId: number): JsonRpcProvider {
  const opts = { cacheTimeout: -1, staticNetwork: true } as const;
  return CHAINES_SANS_FRAIS.has(chainId) ? new FournisseurSansFrais(url, chainId, opts) : new JsonRpcProvider(url, chainId, opts);
}

/** A leg sends at most a wrap, a setContext and a transfer, each measured under 800,000 gas on 2026-11-23. */
export const BUDGET_GAZ_JAMBE = 3_000_000n;

/** The refusal of a leg whose signer cannot pay its gas budget at the price it will sign at; null when it can. */
export function refusGaz(code: string, ledger: string, solde: bigint, prixGaz: bigint): string | null {
  if (prixGaz === 0n || solde >= BUDGET_GAZ_JAMBE * prixGaz) return null;
  return `${code} holds no gas on the ${ledger}: ${solde} wei, ${BUDGET_GAZ_JAMBE * prixGaz} needed at ${prixGaz} wei`;
}
