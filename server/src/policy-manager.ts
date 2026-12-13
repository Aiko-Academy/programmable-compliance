// L'ecran Policy Manager (A1) et les evidencing records (X1), lus sur la chaine et dans le magasin.
import { Router } from 'express';
import { socle, parties } from './config.js';
import { lireGouvernance, lireParties, lireWrappers, lireControle } from './chaine.js';
import { records } from './transfert.js';
import { recordsDuJournal } from './journal.js';
import { chargerSignataire, orgService } from './regles.js';
import { oracle } from './repo.js';

export const routeur = Router();

routeur.get('/api/policy-manager', async (_req, res) => {
  try {
    const s = socle();
    if (!s) { res.status(503).json({ error: 'no pack deployment for this chain' }); return; }
    const [ws, ps, gouv] = await Promise.all([lireWrappers(), lireParties(), lireGouvernance()]);
    const controle = [];
    for (const w of ws) controle.push({ wrapper: w.symbol, address: w.address, ...(await lireControle(w.address, parties().map((p) => p.wallet))) });
    res.json({ policies: ws, identity: ps, trustDependencies: gouv?.trustDependencies, governance: gouv?.governance, administrativeControl: controle, socle: s });
  } catch (e) { res.status(500).json({ error: (e as Error).message }); }
});

// Le point public du signataire du service (jamais la cle) : ce que le proprietaire enregistre dans le registre
// de cles du pack (Admit.registerSigner ou TrustSigners) pour que les attestations des jambes du repo soient
// acceptees par l'AttestationValidatorPolicy. `priceSigner` : l'adresse de la cle qui signe les prix, celle que
// l'oracle du marche Morpho Blue du cas 2D accepte (DeployMarket, ORACLE_SIGNER).
routeur.get('/api/signer', (_req, res) => {
  try { const s = chargerSignataire(); res.json({ orgId: orgService(), qx: s.qx, qy: s.qy, orgLabel: 'compliance-rules-engine (service)', priceSigner: oracle().address }); } catch (e) { res.status(500).json({ error: (e as Error).message }); }
});

// Les records du service (ce qu'il a fait) et ceux de la chaine (ce que les contrats ont ecrit), en une liste.
// ?id=<UETR ou cadre GMRA> : les records d'une seule operation. Ceux de la chaine portent des identifiants
// prefixes (wrap:<tx>, run:<tx>, policy:<cible>) qui n'egalent jamais un UETR : on ne lit pas le journal pour
// les jeter ensuite (il coutait jusqu'a cinquante secondes a la page, mesure au tournage du 21 septembre).
routeur.get('/api/records', async (req, res) => {
  const id = typeof req.query.id === 'string' ? req.query.id : '';
  let chaine: Awaited<ReturnType<typeof recordsDuJournal>> = [];
  if (!id) { try { chaine = await recordsDuJournal(); } catch (e) { res.set('x-journal-error', (e as Error).message); } }
  const all = [...records.all().filter((r) => !id || r.transactionOrEventId === id), ...chaine].sort((a, b) => b.time.localeCompare(a.time));
  if (req.query.format === 'csv') {
    const head = ['id', 'actionType', 'time', 'transactionOrEventId', 'affectedObject', 'actor', 'outcome', 'tx', 'chainId'];
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    res.type('text/csv').send([head.join(','), ...all.map((r) => head.map((h) => esc((r as unknown as Record<string, unknown>)[h])).join(','))].join('\n'));
    return;
  }
  res.json(all);
});
