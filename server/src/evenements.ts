// Le flux d'evenements du service (SSE) : chaque etape d'une transaction est diffusee des qu'elle a lieu, et
// la page de concept s'en sert pour avancer d'elle-meme (lot 8). Un lecteur qui se connecte recoit l'etat
// courant puis les etapes suivantes ; rien n'est rejoue de tete.
import type { Request, Response } from 'express';

export interface Evenement { type: string; uetr?: string; step?: number; at: string; detail?: Record<string, unknown> }
const lecteurs = new Set<Response>();
const dernier: Evenement[] = [];

export function diffuser(e: Omit<Evenement, 'at'>) {
  const ev: Evenement = { ...e, at: new Date().toISOString() };
  dernier.push(ev); if (dernier.length > 50) dernier.shift();
  const ligne = `data: ${JSON.stringify(ev)}\n\n`;
  for (const r of lecteurs) r.write(ligne);
  for (const f of abonnes) f(ev);
}

/** Un abonne en memoire (les tests du service) : recoit chaque evenement diffuse ; rend sa desinscription. */
const abonnes = new Set<(e: Evenement) => void>();
export function abonner(f: (e: Evenement) => void): () => void { abonnes.add(f); return () => { abonnes.delete(f); }; }

export function flux(req: Request, res: Response) {
  res.set({ 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
  res.flushHeaders();
  for (const e of dernier.slice(-10)) res.write(`data: ${JSON.stringify(e)}\n\n`);
  lecteurs.add(res);
  const battement = setInterval(() => res.write(': tic\n\n'), 25_000);
  req.on('close', () => { clearInterval(battement); lecteurs.delete(res); });
}
