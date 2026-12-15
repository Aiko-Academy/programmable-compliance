// Common tools for the FX corridor runners (reset, calibrate, calibrate-pivot, live passes): RPC provider
// with a fallback list, transaction sending that FAILS loudly instead of hanging.
//
// Why (measurement of 16/10):
//   - ethers on Sepolia: a first write hung without an error (no transaction sent, nonce unchanged)
//     while `cast send --legacy --gas-limit 200000` went through. So we send as type 0 (legacy) with an
//     explicit gas limit, and we bound the wait (send then receipt): an exceeded timeout raises an error that
//     NAMES the action, with the nonce read on chain to decide between "not sent" and "not yet mined".
//   - public RPCs refuse batches, return "block not found": a provider with fallback (quorum 1) tries
//     the next one instead of stopping.
//
// Data kept as spelled, not prose: the marker REVERTED (read by live-pass.mjs), the phrase
// unknown chain (read by reset-plan.test.mjs), and the values 'read', 'known', 'unreadable'.
import { JsonRpcProvider, FallbackProvider, Network, Transaction } from 'ethers';

export const CHAINS = {
  sepolia: {
    chainId: 11155111, envUrl: 'SEPOLIA_RPC_URL', envFallbacks: 'SEPOLIA_RPC_FALLBACKS', legacy: true,
    fallbacks: ['https://ethereum-sepolia-rpc.publicnode.com', 'https://sepolia.gateway.tenderly.co'],
  },
  arbitrum: {
    chainId: 421614, envUrl: 'ARBITRUM_SEPOLIA_RPC_URL', envFallbacks: 'ARBITRUM_SEPOLIA_RPC_FALLBACKS', legacy: false,
    fallbacks: ['https://sepolia-rollup.arbitrum.io/rpc', 'https://arbitrum-sepolia-rpc.publicnode.com'],
  },
};

/** Ordered, duplicate-free list of a chain's URLs: the environment URL first, then the environment
 *  fallbacks (separated by commas), then the public fallbacks. Pure logic. */
export function rpcUrls(chain, env = process.env) {
  const c = CHAINS[chain];
  if (!c) throw new Error(`unknown chain : ${chain}`);
  const raw = [env[c.envUrl], ...String(env[c.envFallbacks] || '').split(','), ...c.fallbacks];
  return [...new Set(raw.map((u) => String(u || '').trim()).filter(Boolean))];
}

/** Fallback provider (quorum 1). With a single URL, a plain JsonRpcProvider. */
export function providerFor(chain, env = process.env) {
  const c = CHAINS[chain];
  const urls = rpcUrls(chain, env);
  const network = Network.from(c.chainId);
  const one = (u) => new JsonRpcProvider(u, network, { staticNetwork: network, cacheTimeout: -1 });
  if (urls.length === 1) return one(urls[0]);
  return new FallbackProvider(urls.map((u, i) => ({ provider: one(u), priority: i + 1, stallTimeout: 2500, weight: 1 })), network, { quorum: 1 });
}

/** Replays `fn` up to `tries` times (growing pause): for reads that fail with "block not found". */
export async function withRetries(fn, { tries = 4, pauseMs = 1200, label = 'read' } = {}) {
  let last;
  for (let i = 1; i <= tries; i++) {
    try { return await fn(); } catch (e) { last = e; if (i < tries) await new Promise((r) => setTimeout(r, pauseMs * i)); }
  }
  throw new Error(`${label} : failed after ${tries} tries (${String(last?.shortMessage || last?.message || last).slice(0, 160)})`);
}

function withTimeout(promise, ms, what) {
  let t;
  const timeout = new Promise((_, rej) => { t = setTimeout(() => rej(new Error(`TIMEOUT (${ms} ms) : ${what}`)), ms); });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(t));
}

/** RAW broadcast: eth_sendRawTransaction to each URL in the list, the first one that accepts wins. We do not go
 *  through `signer.sendTransaction`: measurement of 17/10, after broadcasting ethers waits to reread the transaction and
 *  hangs (the transaction was mined, nonce advanced, the promise never resolved). */
async function broadcastRaw(chain, raw, timeoutMs, env = process.env) {
  const errors = [];
  let accepted = null;
  for (const url of rpcUrls(chain, env)) {
    try {
      const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_sendRawTransaction', params: [raw] }), signal: AbortSignal.timeout(Math.min(timeoutMs, 30_000)) });
      const j = await res.json();
      if (j.result) { accepted = j.result; continue; }   // we broadcast to ALL the RPCs: one of them may accept then drop it silently
      // "already known" or "nonce too low": the transaction may have already gone out through another RPC, let the receipt tell us.
      errors.push(`${new URL(url).host} : ${j.error?.message ?? 'empty response'}`);
      if (/already known|known transaction/i.test(j.error?.message ?? '')) { accepted = accepted ?? 'known'; continue; }
    } catch (e) { errors.push(`${new URL(url).host} : ${e.message}`); }
  }
  if (accepted) return accepted === 'known' ? null : accepted;
  throw new Error(`no RPC accepts the broadcast (${errors.join(' | ')})`);
}

/** Sends a transaction and waits for its receipt, with a timeout that FAILS. `signer` is a Wallet attached to
 *  `providerFor(chain)`. `chain` ('sepolia' | 'arbitrum') fixes the type: legacy on Sepolia. `req` = { to, data?, value?, gasLimit? }.
 *  `gasLimit` is EXPLICIT (default 300000): the public RPC's estimate is one of the causes of the observed hang. */
export async function sendTx(signer, chain, req, { label = 'transaction', timeoutMs = 180_000, gasLimit = 300_000n } = {}) {
  const c = CHAINS[chain];
  const tx = { ...req, gasLimit: req.gasLimit ?? gasLimit, chainId: c.chainId };
  if (c.legacy) tx.type = 0;
  let nonce = 'unreadable', hash;
  try {
    nonce = await withTimeout(signer.provider.getTransactionCount(signer.address, 'pending'), 30_000, `reading the nonce for ${label}: nonce`);
    const ready = await withTimeout(signer.populateTransaction({ ...tx, nonce }), 30_000, `preparing the fees for ${label}: gas`);
    delete ready.from;
    // Gas price floor on Sepolia: the RPC's price falls below the nodes' admission threshold (0.0006 gwei on
    // 17/10), the transaction is accepted then dropped silently and the receipt never comes. 0.01 gwei costs
    // fractions of a microether and goes through.
    if (c.legacy) { const floor = BigInt(process.env.PC_MIN_GAS_PRICE_WEI || '10000000'); if (!ready.gasPrice || BigInt(ready.gasPrice) < floor) ready.gasPrice = floor; }
    const raw = await signer.signTransaction(ready);
    hash = (await broadcastRaw(chain, raw, timeoutMs)) ?? Transaction.from(raw).hash;
  } catch (e) {
    const after = await signer.provider.getTransactionCount(signer.address, 'latest').catch(() => 'unreadable');
    throw new Error(`${label} : ${e.shortMessage || e.message} [nonce ${nonce}, chain ${after}]`);
  }
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const receipt = await signer.provider.getTransactionReceipt(hash).catch(() => null);
    if (receipt) {
      if (receipt.status !== 1) throw new Error(`${label} : transaction ${hash} REVERTED`);
      return receipt;
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error(`${label} : TIMEOUT (${timeoutMs} ms) : transaction ${hash} broadcast (nonce ${nonce}), no receipt`);
}

/** Call of a Contract's function going through `sendTx` (type and gas under control): the method names the label unless
 *  `options.label` does. */
export function callTx(signer, chain, contract, method, args, options) {
  return sendTx(signer, chain, { to: contract.target, data: contract.interface.encodeFunctionData(method, args) }, { label: `${method}`, ...options });
}
