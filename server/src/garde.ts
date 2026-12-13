// The write guard (owner, 2026-11-23: « Close now, separate fix »; aiko-academy docs/agentic-demo/security/THREATS.md
// T01 and T02): every route other than GET, HEAD and OPTIONS signs with the FI keys or changes the demo's state (runs,
// repo, price, transfers, stablecoins, the Policy Manager), so it answers only the fleet and the tailnet, as the corridor
// passes already did (lz-pass.ts, 2026-11-10) and the settlement node's write routes do (the host garde-routes-noeud). The
// caller's address is the one the local nginx states (X-Real-IP), never a header from a non-local peer. Reads stay public:
// a public visitor sees the maps and the replay.
import type { Request, Response, NextFunction } from 'express';
import { allowed, clientAddress } from './lz-pass.js';

const LECTURES = new Set(['GET', 'HEAD', 'OPTIONS']);

export function gardeEcriture(req: Request, res: Response, next: NextFunction): void {
  if (LECTURES.has(req.method.toUpperCase())) { next(); return; }
  if (allowed(clientAddress(req.socket.remoteAddress, req.headers))) { next(); return; }
  res.status(403).json({ error: 'write routes are open to the demo network only: the replay shows every case' });
}
