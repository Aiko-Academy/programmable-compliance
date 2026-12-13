import { useEffect, useState } from 'react';

type Mesure = { ok: boolean; bloc?: number; detail?: string };
export type Sante = { etat: string; service: string; version: string; pack: string; noeud: Mesure; hoodi: Mesure; sharedLedger: Mesure; date: string };

// Ce que le service mesure, affiche tel quel : version, pack, noeud, les deux chaines et leur bloc.
export function useSante() {
  const [s, setS] = useState<Sante | null>(null);
  const [erreur, setErreur] = useState<string>('');
  useEffect(() => {
    const SEGMENT = window.location.pathname.split('/').filter(Boolean)[0];
    const base = SEGMENT && !['transfer', 'repo', 'stablecoin', 'policy-manager', 'records', 'toolkit'].includes(SEGMENT) ? `/${SEGMENT}` : '';
    fetch(`${base}/health`, { cache: 'no-store' })
      .then(async (r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); setS((await r.json()) as Sante); })
      .catch((e: unknown) => setErreur(e instanceof Error ? e.message : String(e)));
  }, []);
  return { sante: s, erreur };
}

const Chip = ({ m }: { m: Mesure }) => (
  <span className={`chip ${m.ok ? 'ok' : 'ko'}`}>{m.ok ? (m.bloc ? `block ${m.bloc.toLocaleString('en-US')}` : 'up') : m.detail ?? 'down'}</span>
);

export default function CarteSante() {
  const { sante, erreur } = useSante();
  return (
    <div className="card">
      <p className="ct">Service</p>
      {erreur && <div className="note">The request failed. {erreur}</div>}
      {sante && (
        <dl className="kv">
          <dt>Service</dt><dd>{sante.service} · {sante.version}</dd>
          <dt>Toolkit pack</dt><dd className="mono">{sante.pack}</dd>
          <dt>Node</dt><dd><Chip m={sante.noeud} /></dd>
          <dt>Ethereum Hoodi</dt><dd><Chip m={sante.hoodi} /></dd>
          <dt>Shared Ledger</dt><dd><Chip m={sante.sharedLedger} /></dd>
          <dt>Measured</dt><dd className="mono">{sante.date}</dd>
        </dl>
      )}
    </div>
  );
}
