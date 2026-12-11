#!/usr/bin/env node
// Ajoute au suivi public (`programmable-compliance/deployments/fx-corridor.json`, `demonstration_passes`) l'entree d'une passe REFUSEE
// a la source, a partir de son fichier de resultat `live-result-*.json`. Remplace les petits scripts jetables ecrits a la main a
// chaque passe. Sans --execute : imprime l'entree et le diff, n'ecrit rien. Refuse d'ecraser une cle existante.
//
//   node examples/corridor-fx/update-tracking-passes.mjs <live-result.json> --name refused_stale_root_safe_2dvn \
//        --model refused_invalid_signature_source_safe_2dvn --reason "..." --note "..." \
//        --error PolicyRunRejected --selector transferFrom --policy zk.source.ZkSanctionsWrapperPolicy --contains "sanctions root is stale" \
//        [--remove-unplayed "stale root"] [--tracking <chemin du fx-corridor.json>] [--execute]
//
// Le hash de la transaction refusee vient du fichier de resultat (jambe `send-refuse`), jamais d'une saisie ; les parties et la
// forme viennent du `--model`, une entree existante. Apres --execute : regenerer le MANIFEST du depot public et lancer
// `node scripts/ci/tous.mjs --fast` et le verificateur (voir RUNBOOK).
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HASH = /^0x[0-9a-f]{64}$/;

/** Logique pure. Rend { nom, entree, suivi } ; leve une Error si la demande n'est pas sure. */
export function construire(suivi, resultat, o) {
  const passes = suivi.demonstration_passes;
  if (!passes) throw new Error('demonstration_passes absent du suivi');
  if (!o.nom) throw new Error('--name manquant');
  if (o.nom in passes) throw new Error(`la cle ${o.nom} existe deja : on n'ecrase pas une passe`);
  const modele = passes[o.modele];
  if (!modele || !Array.isArray(modele.legs)) throw new Error(`--model ${o.modele} inconnu ou sans jambes`);
  for (const c of ['reason', 'note', 'error', 'contains']) if (!o[c]) throw new Error(`--${c} manquant`);
  if (resultat.no_funds_moved !== true) throw new Error('le resultat ne dit pas aucun_fonds_deplace: true : ce n\'est pas un refus propre');
  const jambe = (resultat.legs || []).find((j) => j.leg === 'send-refuse');
  if (!jambe) throw new Error('aucune jambe send-refuse dans le resultat');
  if (jambe.status !== 'reverted') throw new Error(`la jambe send-refuse est ${jambe.status}, not reverted`);
  if (!HASH.test(jambe.tx || '')) throw new Error(`hash invalide dans le resultat : ${jambe.tx}`);
  const legModele = modele.legs.find((l) => l.phase === 'expect_revert');
  if (!legModele) throw new Error('le modele n\'a pas de jambe expect_revert');
  const entree = JSON.parse(JSON.stringify(modele));
  entree.reason = o.reason;
  entree.note = o.note;
  entree.legs = [{
    ...legModele,
    tx: jambe.tx,
    what: o.what || legModele.what,
    expected_revert: { error: o.error, ...(o.selector ? { selector: o.selector } : {}), ...(o.policy ? { policy: o.policy } : {}), contains: o.contains },
  }];
  const suiviNouveau = JSON.parse(JSON.stringify(suivi));
  suiviNouveau.demonstration_passes[o.nom] = entree;
  if (o.retirerNonJoue) {
    const avant = suiviNouveau.demonstration_passes.not_played || [];
    const apres = avant.filter((l) => !l.includes(o.retirerNonJoue));
    if (apres.length === avant.length) throw new Error(`--remove-unplayed "${o.retirerNonJoue}" ne correspond a aucune ligne de not_played`);
    suiviNouveau.demonstration_passes.not_played = apres;
  }
  return { nom: o.nom, entree, suivi: suiviNouveau };
}

// The command-line flags (the usage above) and the keys the code reads.
const DRAPEAUX = { name: 'nom', model: 'modele', reason: 'reason', note: 'note', error: 'error', selector: 'selector',
  policy: 'policy', contains: 'contains', what: 'what', 'remove-unplayed': 'retirerNonJoue', tracking: 'suivi' };

/** Reads the command line; a flag outside the usage is refused, so a typo never falls back to the public tracker. */
export function options(argv) {
  const o = {}; const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--execute') o.execute = true;
    else if (a.startsWith('--')) {
      const k = Object.hasOwn(DRAPEAUX, a.slice(2)) ? DRAPEAUX[a.slice(2)] : undefined;
      if (!k) throw new Error(`option inconnue : ${a}`);
      o[k] = argv[++i];
    } else rest.push(a);
  }
  o.fichier = rest[0];
  return o;
}

/** The public tracker of this repository, written in place unless --tracking names another file. */
export const SUIVI_DEFAUT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'deployments', 'fx-corridor.json');

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let o, chemin;
  try {
    o = options(process.argv.slice(2));
    chemin = o.suivi || SUIVI_DEFAUT;
    if (!o.fichier) throw new Error('fichier de resultat manquant');
    const suivi = JSON.parse(readFileSync(chemin, 'utf8'));
    const r = construire(suivi, JSON.parse(readFileSync(o.fichier, 'utf8')), o);
    console.log(JSON.stringify({ [r.nom]: r.entree }, null, 2));
    if (o.retirerNonJoue) console.log(`not_played : ligne contenant "${o.retirerNonJoue}" retiree`);
    if (!o.execute) { console.log('\n(sans --execute : rien n\'est ecrit)'); process.exit(0); }
    writeFileSync(chemin, JSON.stringify(r.suivi, null, 2) + '\n');
    console.log(`\necrit : ${chemin}`);
  } catch (e) { console.error('refus : ' + e.message); process.exit(1); }
}
