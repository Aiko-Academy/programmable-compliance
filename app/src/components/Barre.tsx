import { Link } from 'react-router-dom';
import { BASE } from '../api';
import { CAS, cheminDe, conceptDe } from '../cas';

// La barre des ecrans, dans la grammaire des formulaires du noeud : titre a gauche, contexte a droite,
// et les autres ecrans de l'application entre les deux. Les pages de concept en direct viennent EN PREMIER,
// UNE PAR CAS (demande du proprietaire, 15 septembre) : chacune s'ouvre dans un autre onglet, sur un second
// ecran, lance son scenario d'un bouton et suit en direct les flux, les hashes et les positions.
// Les ecrans portent le code de leur cas (1A, 1B, 2A et 2B) et leurs chemins viennent de cas.ts : un participant qui
// arrive par un lien sait quel cas il ouvre. Deux groupes courts, pour que la barre tienne sur une ligne a 1400 px : les
// pages de concept en direct, puis les ecrans. La page « Repo, both cases » ne vit que sur l'accueil.
const COURT = CAS.map((c) => `${c.code} ${c.court}`);
const CONCEPTS = CAS.map((c, i) => [`${BASE}/${conceptDe(c)}`, COURT[i]] as const);
const LIENS = [...CAS.map((c, i) => [cheminDe(c), COURT[i]] as const), ['/policy-manager', 'Policy Manager'], ['/records', 'Records'], ['/toolkit', 'Toolkit']] as const;
export default function Barre({ titre, contexte }: { titre: string; contexte?: { k: string; v: string }[] }) {
  return (
    <div className="toolbar">
      <span>{titre}</span>
      <nav className="nav"><span className="grp">Live</span>{CONCEPTS.map(([href, l]) => <a key={href} href={href} target="_blank" rel="noopener" title="the schema of the case, animated by the live flows of this service, with a button that runs it (second screen)">{l}</a>)}<span className="grp">Screens</span>{LIENS.map(([c, l]) => <Link key={c} to={c}>{l}</Link>)}</nav>
      {contexte && (
        <div className="fi">
          {contexte.map((c) => (
            <span key={c.k}>{c.k} <b>{c.v}</b></span>
          ))}
        </div>
      )}
    </div>
  );
}
