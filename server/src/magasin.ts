// Le magasin du service : des collections en JSON lignes sous PC_DATA_DIR, une ligne par ecriture, relues
// au demarrage. Suffisant pour la demonstration (quelques transactions par seance) et lisible par un
// auditeur sans outil ; le plan prevoit Postgres sur the host, la meme interface s'y branchera.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DONNEES } from './config.js';

export class Collection<T extends { id: string }> {
  private readonly lignes = new Map<string, T>();
  private readonly fichier: string;
  constructor(readonly nom: string) {
    // the data folder also holds the service's key files: created 0700, so no other user can place a file in it before
    // the first load whatever the umask (an existing folder keeps its mode)
    mkdirSync(DONNEES, { recursive: true, mode: 0o700 });
    this.fichier = join(DONNEES, `${nom}.jsonl`);
    if (existsSync(this.fichier)) {
      for (const l of readFileSync(this.fichier, 'utf8').split('\n')) {
        if (!l.trim()) continue;
        const o = JSON.parse(l, (_k, v) => (typeof v === 'string' && /^\d+n$/.test(v) ? BigInt(v.slice(0, -1)) : v)) as T;
        this.lignes.set(o.id, o); // la derniere ligne d'un id gagne : une mise a jour est une nouvelle ligne
      }
    }
  }
  get(id: string): T | undefined { return this.lignes.get(id); }
  all(): T[] { return [...this.lignes.values()]; }
  /** Toutes les lignes ecrites pour un id, de la plus ancienne a la plus recente : l'historique que `get` masque. */
  historique(id: string): T[] {
    if (!existsSync(this.fichier)) return [];
    return readFileSync(this.fichier, 'utf8').split('\n').filter((l) => l.trim())
      .map((l) => JSON.parse(l, (_k, v) => (typeof v === 'string' && /^\d+n$/.test(v) ? BigInt(v.slice(0, -1)) : v)) as T)
      .filter((o) => o.id === id);
  }
  put(o: T): T {
    this.lignes.set(o.id, o);
    appendFileSync(this.fichier, JSON.stringify(o, (_k, v) => (typeof v === 'bigint' ? `${v}n` : v)) + '\n');
    return o;
  }
}
