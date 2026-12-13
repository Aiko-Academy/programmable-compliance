import { useEffect, useState } from 'react';
import Barre from '../components/Barre';
import { api, BASE, court, nombre, uuid, type Partie, type Stablecoin, type Wrapper } from '../api';
import CasEnTete from '../components/Cas';
import { casDe, libelle } from '../cas';

// Le cas 1B, le transfert en stablecoins (16 septembre) : M2 (construction, trois Party Packets), M3 (evaluation par
// jambe), M4 (wrap puis chaque jambe sous politique, directement sur Hoodi). Aucun pont, aucun noeud, aucun
// Shared Ledger : chaque partie regle sa propre jambe avec sa propre cle. Rien n'est simule.

const PILIER: Record<string, string> = { 'Customer due diligence': 's', 'Sanctions screening': 's', 'Transaction threshold': 't' };
const OK = ['PASS', 'evaluated', 'settled'], KO = ['FAIL', 'REJECT', 'refused', 'rejected'];
const Chip = ({ v }: { v: string }) => <span className={`chip ${OK.includes(v) ? 'ok' : KO.includes(v) ? 'ko' : 'wait'}`}>{v.toUpperCase()}</span>;
const Tx = ({ hash, href }: { hash: string; href: string }) => (href ? <a className="txl mono" href={href} target="_blank" rel="noopener">{court(hash)}</a> : <span className="mono">{court(hash)}</span>);
const JAMBE: Record<string, string> = { leg1: 'Leg 1 · originator → intermediary', leg2: 'Leg 2 · intermediary → beneficiary' };
const CAS1B = casDe('1B');

export default function StablecoinPage() {
  const [parties, setParties] = useState<Partie[]>([]);
  const [wrappers, setWrappers] = useState<Wrapper[]>([]);
  const [liste, setListe] = useState<Stablecoin[]>([]);
  const [courant, setCourant] = useState<Stablecoin | null>(null);
  const [montant, setMontant] = useState('50');
  const [erreur, setErreur] = useState('');
  const [occupe, setOccupe] = useState(false);

  // ?id=<UETR> : l'operation a montrer, quand la page de concept du cas renvoie ici pour constater le transfert
  const voulu = new URLSearchParams(window.location.search).get('id');
  const recharger = () => api<Stablecoin[]>('/api/stablecoin').then((l) => { setListe(l); if (voulu) { const s = l.find((x) => x.id === voulu); if (s) setCourant((c) => c ?? s); } }).catch((e: Error) => setErreur(e.message));
  useEffect(() => {
    api<Partie[]>('/api/parties').then(setParties).catch((e: Error) => setErreur(e.message));
    api<Wrapper[]>('/api/wrappers').then(setWrappers).catch((e: Error) => setErreur(e.message));
    recharger();
  }, []);

  const agir = async (fn: () => Promise<Stablecoin>) => {
    setOccupe(true); setErreur('');
    try { const s = await fn(); setCourant(s); await recharger(); } catch (e) { setErreur((e as Error).message); } finally { setOccupe(false); }
  };
  const enc = (id: string) => encodeURIComponent(id);
  const construire = () => agir(() => api<Stablecoin>('/api/stablecoin', { method: 'POST', body: JSON.stringify({ amount: montant }) }));
  const evaluer = () => courant && agir(() => api<Stablecoin>(`/api/stablecoin/${enc(courant.id)}/evaluate`, { method: 'POST' }));
  const regler = () => courant && agir(() => api<Stablecoin>(`/api/stablecoin/${enc(courant.id)}/settle`, { method: 'POST' }));

  const originator = parties.find((p) => p.code === 'FRBK'), intermediary = parties.find((p) => p.code === 'FXD'), beneficiary = parties.find((p) => p.code === 'SGBK');
  const weurx = wrappers.find((w) => w.symbol === 'wEURX'), wsgdx = wrappers.find((w) => w.symbol === 'wSGDX');
  const jour = new Date().toISOString().slice(0, 10);
  const nom = (code?: string) => parties.find((p) => p.code === code)?.nom ?? code ?? '';
  const etape = `${libelle(CAS1B)} · ` + (!courant ? 'Step 1 · M2 · Construction · Submit for Compliance Evaluation → M3'
    : !courant.attestations.length ? 'Step 2 · M3 · Evaluation, one attestation per leg · Evaluate'
    : courant.status === 'evaluated' ? 'Step 3 · M4 · Enforcement · Submit for Enforcement → wEURX, wSGDX'
    : `Step 4 · M4 · ${courant.status} · records in X1`);
  const titre = !courant ? 'Initiate Transaction' : !courant.attestations.length || courant.status === 'rejected' ? 'Compliance Evaluation' : 'Stablecoin transfer';

  return (
    <div className="mat">
      <Barre titre={titre} contexte={[{ k: 'FI', v: originator?.nom ?? '' }, { k: 'BIC', v: originator?.bic ?? '' }, { k: 'Business Day', v: jour }]} />
      <div className="page">
        <p className="eyebrow">{etape}</p>
        {erreur && <div className="note-mat">The request failed. {erreur}</div>}

        {!courant && (
          <>
            <CasEnTete code="1B" type="Stablecoin transfer, directly on the public network · Entity-to-Entity" />
            <div className="field" style={{ maxWidth: 372 }}><div className="lb">Amount (EURX)</div><input value={montant} onChange={(e) => setMontant(e.target.value)} /><div className="hint">Delivered as SGDX by the FX dealer, at the corridor rate.</div></div>
            <div className="cards">
              <div className="card"><p className="ct">A. Originator</p>
                <div className="field"><div className="lb">French FI</div><div className="vl">{originator?.nom}</div></div>
                <div className="f2"><div className="field"><div className="lb">BIC</div><div className="vl mono">{originator?.bic}</div></div><div className="field"><div className="lb">LEI</div><div className="vl mono">{originator?.lei ?? 'none on chain'}</div></div></div>
                <div className="field"><div className="lb">Wallet</div><div className="vl mono">{court(originator?.wallet)}</div><div className="hint">Identity {originator?.hasIdentity ? `CCID ${court(originator.ccid)}` : 'not admitted'} · KYB credential {originator?.kybValid ? 'valid' : 'missing'}</div></div>
              </div>
              <div className="card"><p className="ct">B. Intermediary</p>
                <div className="field"><div className="lb">FX dealer</div><div className="vl">{intermediary?.nom}</div></div>
                <div className="f2"><div className="field"><div className="lb">BIC</div><div className="vl mono">{intermediary?.bic}</div></div><div className="field"><div className="lb">LEI</div><div className="vl mono">{intermediary?.lei ?? 'none on chain'}</div></div></div>
                <div className="field"><div className="lb">Wallet</div><div className="vl mono">{court(intermediary?.wallet)}</div><div className="hint">Identity {intermediary?.hasIdentity ? `CCID ${court(intermediary.ccid)}` : 'not admitted'} · KYB credential {intermediary?.kybValid ? 'valid' : 'missing'}</div></div>
              </div>
              <div className="card"><p className="ct">C. Beneficiary</p>
                <div className="field"><div className="lb">Singapore FI</div><div className="vl">{beneficiary?.nom}</div></div>
                <div className="f2"><div className="field"><div className="lb">BIC</div><div className="vl mono">{beneficiary?.bic}</div></div><div className="field"><div className="lb">LEI</div><div className="vl mono">{beneficiary?.lei ?? 'none on chain'}</div></div></div>
                <div className="field"><div className="lb">Wallet</div><div className="vl mono">{court(beneficiary?.wallet)}</div><div className="hint">Identity {beneficiary?.hasIdentity ? `CCID ${court(beneficiary.ccid)}` : 'not admitted'} · KYB credential {beneficiary?.kybValid ? 'valid' : 'missing'}</div></div>
              </div>
              <div className="card"><p className="ct">D. Policy Wrappers</p>
                <div className="field"><div className="lb">Leg 1</div><div className="vl ro mono">{weurx ? `${weurx.symbol} · ${weurx.underlyingSymbol} · ${weurx.decimals} dec` : 'wEURX'}</div><div className="hint">{weurx ? `Policy ${weurx.policyVersionLabel} (v${weurx.policyVersion}) · ${weurx.requiredChecks.length} required checks` : ''}</div></div>
                <div className="field"><div className="lb">Leg 2</div><div className="vl ro mono">{wsgdx ? `${wsgdx.symbol} · ${wsgdx.underlyingSymbol} · ${wsgdx.decimals} dec` : 'wSGDX'}</div><div className="hint">{wsgdx ? `Policy ${wsgdx.policyVersionLabel} (v${wsgdx.policyVersion}) · ${wsgdx.requiredChecks.length} required checks` : ''}</div></div>
              </div>
            </div>
            <div className="actions"><button className="btn" disabled={occupe || !weurx || !wsgdx} onClick={construire}>Submit for Compliance Evaluation</button></div>
          </>
        )}

        {courant && (
          <>
            <div className="att"><p className="ct">Transaction Envelope <span className="mono" style={{ fontWeight: 400, color: '#616161' }}>UETR {uuid(courant.envelope.uetr)}</span> <a className="txl" href={`${BASE}/flow?ref=${encodeURIComponent(courant.id)}&kind=stablecoin`} target="_blank" rel="noopener" style={{ fontWeight: 400, marginLeft: 8 }}>Transaction Flow ↗</a></p>
              <div className="two">
                <dl className="kv">
                  <dt>Asset identifiers</dt><dd className="mono">{courant.symbolEurx} (leg 1) {court(courant.wrapperEurx)} · {courant.symbolSgdx} (leg 2) {court(courant.wrapperSgdx)}</dd>
                  <dt>Transaction amounts</dt><dd>{nombre(courant.amount)} {courant.symbolEurx} instructed · {nombre(courant.delivered)} {courant.symbolSgdx} delivered · rate {courant.rate}</dd>
                  <dt>Transaction datetime</dt><dd className="mono">{new Date(courant.envelope.datetime * 1000).toISOString()}</dd>
                  <dt>Mediation pattern</dt><dd>{courant.envelope.mediationPattern}</dd>
                  <dt>Envelope hash</dt><dd className="mono">{court(courant.envelopeHash)}</dd>
                </dl>
                <div className="tbl-wrap"><table>
                  <thead><tr><th>Party Packet</th><th>Role</th><th>Wallet address</th><th>Jurisdiction</th><th>Identity (CCID)</th><th>Travel Rule data (off-ledger)</th></tr></thead>
                  <tbody>{courant.envelope.parties.map((p, i) => (
                    <tr key={i}><td>{i + 1}</td><td>{p.role}</td><td className="mono">{court(p.wallet)}</td><td>{p.jurisdiction}</td><td className="mono">{p.ccid && !/^0x0+$/.test(p.ccid) ? court(p.ccid) : 'none'}</td><td className="mono">hash {court(p.dataHash)}</td></tr>
                  ))}</tbody>
                </table></div>
              </div>
            </div>

            {courant.attestations.length > 0 && (
              <div className="tbl-wrap" style={{ marginTop: 14 }}><table>
                <thead><tr><th>Pillar</th><th>Leg</th><th>Check</th><th>Result</th><th>Evidence</th><th>Trusted issuer</th><th>Attestation</th></tr></thead>
                <tbody>{courant.attestations.flatMap((a) => a.attestation.results.map((r, i) => (
                  <tr key={`${a.attestation.id}-${r.check}`}>
                    <td><span className={`pil ${PILIER[a.attestation.labels[r.check]] ?? 's'}`}>{(PILIER[a.attestation.labels[r.check]] ?? 's').toUpperCase()}</span></td>
                    <td>{i === 0 ? `${JAMBE[a.leg] ?? a.leg} · ${nombre(a.amount)} ${a.symbol} · ${court(a.from)} → ${court(a.to)}` : ''}</td>
                    <td>{a.attestation.labels[r.check]}</td><td><Chip v={r.outcome} /></td><td>{r.evidence}</td><td>{r.trustedIssuer ?? ''}</td>
                    <td className="mono">{i === 0 ? <>{a.attestation.id} <Chip v={a.attestation.outcome} /></> : ''}</td>
                  </tr>
                )))}</tbody>
              </table></div>
            )}

            {courant.legs.length > 0 && (
              <div className="tbl-wrap" style={{ marginTop: 14 }}><table>
                <thead><tr><th>Leg</th><th>Network</th><th>Policy Wrapper stage</th><th>Attestation</th><th>Tx</th><th>Block</th></tr></thead>
                <tbody>{courant.legs.map((l, i) => <tr key={l.tx}><td>{i + 1}</td><td>{l.chainId === 560048 ? 'Hoodi' : 'local'}</td><td>{l.name}</td><td className="mono">{l.attestation ?? ''}</td><td><Tx hash={l.tx} href={l.explorer} /></td><td className="mono">{l.block?.toLocaleString('en-US')}</td></tr>)}</tbody>
              </table></div>
            )}
            {courant.refusal && <div className="note-mat"><b>Not enforced{courant.refusal.leg ? ` (${JAMBE[courant.refusal.leg] ?? courant.refusal.leg})` : ''}.</b> {courant.refusal.reason}{courant.refusal.policy ? ` · policy ${court(courant.refusal.policy)}` : ''}</div>}

            <div className="actions">
              {!courant.attestations.length && <button className="btn" disabled={occupe} onClick={evaluer}>Evaluate</button>}
              {['refused', 'rejected'].includes(courant.status) && <button className="btn flat" disabled={occupe} onClick={evaluer}>Re-evaluate</button>}
              {courant.status === 'evaluated' && <button className="btn" disabled={occupe} onClick={regler}>Submit for Enforcement</button>}
              <span>Status <Chip v={courant.status} /></span>
              <button className="btn flat" onClick={() => setCourant(null)}>New stablecoin transfer</button>
            </div>
          </>
        )}

        <h4>Stablecoin transfers of this service</h4>
        <ul className="liste-tx">
          {liste.map((s) => <li key={s.id} className={courant?.id === s.id ? 'on' : ''} onClick={() => setCourant(s)}><span className="mono">{s.id.slice(0, 12)}…</span><span>{nombre(s.amount)} {s.symbolEurx}</span><span>→ {nombre(s.delivered)} {s.symbolSgdx}</span><span>{nom(s.originator)} → {nom(s.intermediary)} → {nom(s.beneficiary)}</span><Chip v={s.status} /><span className="mono" style={{ marginLeft: 'auto', color: '#616161' }}>{s.createdAt.slice(0, 19).replace('T', ' ')}</span></li>)}
          {liste.length === 0 && <li>No stablecoin transfer yet.</li>}
        </ul>
      </div>
    </div>
  );
}
