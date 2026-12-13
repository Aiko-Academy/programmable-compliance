import Barre from '../components/Barre';
import CarteSante from '../components/Sante';
import type { ENTREES } from '../App';

type Entree = (typeof ENTREES)[number];

// Le cadre d'une entree du menu : sa barre, l'etat du service, la liste des ecrans qu'elle portera.
// Les ecrans eux-memes arrivent avec les lots 4 a 7 du plan ; ici rien n'est simule.
export default function Ecran({ entree }: { entree: Entree }) {
  return (
    <div className="mat">
      <Barre titre={entree.titre} contexte={[{ k: 'screen', v: entree.chemin.slice(1) }]} />
      <div className="page">
        <div className="cards">
          <CarteSante />
          <div className="card">
            <p className="ct">Screens</p>
            <ul className="liste">
              {entree.ecrans.map((e) => <li key={e}>{e}</li>)}
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}
