import { useEffect, useState } from 'react';
import Barre from '../components/Barre';
import { api, BASE, court, nombre, uuid, type Partie, type Transfert, type Wrapper } from '../api';
import CasEnTete from '../components/Cas';
import { casDe, libelle } from '../cas';

// Le cas 1A, le transfert en depot tokenise compense en monnaie centrale : M2 (construction), M3 (enrichissement,
// evaluation, attestation), M4 (enforcement). Le cas s'annonce en tete de chaque ecran (`CAS`, cas.ts).
// Chaque ecran est celui du storyboard, rempli par ce que le service a lu et fait ; rien n'est simule.

const PILIER: Record<string, string> = { 'Customer due diligence': 's', 'Sanctions screening': 's', 'Transaction threshold': 't', 'Travel Rule packet': 't' };
const Chip = ({ v }: { v: string }) => <span className={`chip ${v === 'PASS' || v === 'settled' || v === 'evaluated' ? 'ok' : v === 'FAIL' || v === 'REJECT' || v === 'refused' || v === 'rejected' ? 'ko' : 'wait'}`}>{v.toUpperCase()}</span>;
const Tx = ({ hash, href }: { hash: string; href: string }) => (href ? <a className="txl mono" href={href} target="_blank" rel="noopener">{court(hash)}</a> : <span className="mono">{court(hash)}</span>);
const CAS1A = casDe('1A');

export default function TransfertPage() {
  const [parties, setParties] = useState<Partie[]>([]);
  const [wrappers, setWrappers] = useState<Wrapper[]>([]);
  const [liste, setListe] = useState<Transfert[]>([]);
  const [courant, setCourant] = useState<Transfert | null>(null);
  const [form, setForm] = useState({ originator: 'FRBK', beneficiary: 'SGBK', wrapper: '', amount: '4500', purpose: 'GDDS' });
  const [erreur, setErreur] = useState('');
  const [occupe, setOccupe] = useState(false);

  // ?id=<uetr> : l'operation a montrer, quand la page de concept du cas renvoie ici pour constater la transaction
  const voulu = new URLSearchParams(window.location.search).get('id');
  const recharger = () => api<Transfert[]>('/api/transfer').then((l) => { setListe(l); if (voulu) { const t = l.find((x) => x.id === voulu); if (t) setCourant((c) => c ?? t); } }).catch((e: Error) => setErreur(e.message));
  useEffect(() => {
    api<Partie[]>('/api/parties').then(setParties).catch((e: Error) => setErreur(e.message));
    api<Wrapper[]>('/api/wrappers').then((w) => { setWrappers(w); const d = w.find((x) => x.symbol === 'wCBDC-SGD') ?? w[0]; if (d && !form.wrapper) setForm((f) => ({ ...f, wrapper: d.symbol })); }).catch((e: Error) => setErreur(e.message));
    recharger();
  }, []);

  const agir = async (fn: () => Promise<Transfert>) => {
    setOccupe(true); setErreur('');
    try { const t = await fn(); setCourant(t); await recharger(); } catch (e) { setErreur((e as Error).message); } finally { setOccupe(false); }
  };
  const construire = () => agir(() => api<Transfert>('/api/transfer', { method: 'POST', body: JSON.stringify(form) }));
  const evaluer = () => courant && agir(() => api<Transfert>(`/api/transfer/${courant.id}/evaluate`, { method: 'POST' }));
  const regler = () => courant && agir(() => api<Transfert>(`/api/transfer/${courant.id}/settle`, { method: 'POST' }));

  const o = parties.find((p) => p.code === form.originator), b = parties.find((p) => p.code === form.beneficiary);
  const w = wrappers.find((x) => x.symbol === form.wrapper);
  const jour = new Date().toISOString().slice(0, 10);
  const etape = `${libelle(CAS1A)} · ` + (!courant ? 'Step 1 · M2 · Construction · Submit for Compliance Evaluation → M3'
    : !courant.attestation ? 'Step 2 · M3 · Enrichment, Evaluation · Evaluate → Compliance Attestation'
    : courant.status === 'evaluated' ? 'Step 3 · M4 · Enforcement · Submit for Enforcement → the Policy Wrapper'
    : `Step 4 · M4 · ${courant.status} · records in X1`);

  return (
    <div className="mat">
      <Barre titre={!courant ? 'Initiate Transaction' : !courant.attestation || courant.status === 'rejected' ? 'Compliance Evaluation' : 'Enforcement'}
        contexte={[{ k: 'FI', v: o?.nom ?? '' }, { k: 'BIC', v: o?.bic ?? '' }, { k: 'Business Day', v: jour }]} />
      <div className="page">
        <p className="eyebrow">{etape}</p>
        {erreur && <div className="note-mat">The request failed. {erreur}</div>}

        {!courant && (
          <>
            <CasEnTete code="1A" type="Cross-border via blockchain account · Entity-to-Entity" />
            <div className="cards">
              <div className="card"><p className="ct">A. Originating FI</p>
                <div className="field"><div className="lb">Originator</div>
                  <select value={form.originator} onChange={(e) => setForm({ ...form, originator: e.target.value })}>{parties.map((p) => <option key={p.code} value={p.code}>{p.nom}</option>)}</select></div>
                <div className="f2"><div className="field"><div className="lb">BIC</div><div className="vl mono">{o?.bic}</div></div><div className="field"><div className="lb">LEI</div><div className="vl mono">{o?.lei ?? 'none on chain'}</div></div></div>
                <div className="field"><div className="lb">Wallet</div><div className="vl mono">{court(o?.wallet)}</div><div className="hint">Identity {o?.hasIdentity ? `CCID ${court(o.ccid)}` : 'not admitted'} · KYB credential {o?.kybValid ? 'valid' : 'missing'}</div></div>
              </div>
              <div className="card"><p className="ct">B. Beneficiary FI</p>
                <div className="field"><div className="lb">Beneficiary</div>
                  <select value={form.beneficiary} onChange={(e) => setForm({ ...form, beneficiary: e.target.value })}>{parties.map((p) => <option key={p.code} value={p.code}>{p.nom}</option>)}</select></div>
                <div className="f2"><div className="field"><div className="lb">BIC</div><div className="vl mono">{b?.bic}</div></div><div className="field"><div className="lb">LEI</div><div className="vl mono">{b?.lei ?? 'none on chain'}</div></div></div>
                <div className="field"><div className="lb">Wallet</div><div className="vl mono">{court(b?.wallet)}</div><div className="hint">Identity {b?.hasIdentity ? `CCID ${court(b.ccid)}` : 'not admitted'} · KYB credential {b?.kybValid ? 'valid' : 'missing'}</div></div>
              </div>
              <div className="card"><p className="ct">C. Transaction Details</p>
                <div className="f2">
                  <div className="field"><div className="lb">Instructed Amount (EUR)</div><input value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} /><div className="hint">Settled in SGD on the destination Policy Wrapper, at the corridor rate</div></div>
                  <div className="field"><div className="lb">Asset (Policy Wrapper)</div>
                    <select value={form.wrapper} onChange={(e) => setForm({ ...form, wrapper: e.target.value })}>{wrappers.map((x) => <option key={x.symbol} value={x.symbol}>{x.symbol} ({x.decimals} decimals)</option>)}</select></div>
                </div>
                <div className="field"><div className="lb">Purpose Code</div><input value={form.purpose} onChange={(e) => setForm({ ...form, purpose: e.target.value })} /></div>
                <div className="field"><div className="lb">Underlying</div><div className="vl ro mono">{w ? `${w.underlyingSymbol} ${court(w.underlying)}` : ''}</div><div className="hint">{w ? `Policy version ${w.policyVersionLabel} (v${w.policyVersion}) · ${w.requiredChecks.length} required checks · ${w.active ? 'ACTIVE' : 'SUSPENDED'}` : ''}</div></div>
              </div>
            </div>
            <div className="actions"><button className="btn" disabled={occupe || !w} onClick={construire}>Submit for Compliance Evaluation</button></div>
          </>
        )}

        {courant && (
          <>
            <div className="att"><p className="ct">Transaction Envelope <span className="mono" style={{ fontWeight: 400, color: '#616161' }}>UETR {uuid(courant.envelope.uetr)}</span> <a className="txl" href={`${BASE}/flow?ref=${encodeURIComponent(courant.id)}&kind=transfer`} target="_blank" rel="noopener" style={{ fontWeight: 400, marginLeft: 8 }}>Transaction Flow ↗</a></p>
              <div className="two">
                <dl className="kv">
                  <dt>Asset identifier</dt><dd className="mono">{courant.symbol} {court(courant.wrapper)}</dd>
                  <dt>Transaction amount</dt><dd>{nombre(courant.amount)} {courant.symbol}{courant.instructed ? ` · instructed ${nombre(courant.instructed.amount)} ${courant.instructed.currency} at ${courant.instructed.rate} SGD/EUR` : ''}</dd>
                  <dt>Transaction datetime</dt><dd className="mono">{new Date(courant.envelope.datetime * 1000).toISOString()}</dd>
                  <dt>Mediation pattern</dt><dd>{courant.envelope.mediationPattern}</dd>
                  <dt>Envelope hash</dt><dd className="mono">{court(courant.envelopeHash)}</dd>
                </dl>
                <div className="tbl-wrap"><table>
                  <thead><tr><th>Party Packet</th><th>Role</th><th>Wallet address</th><th>Jurisdiction</th><th>Identity (CCID)</th><th>Off-ledger data</th><th>Pre-validation proofs</th></tr></thead>
                  <tbody>{courant.envelope.parties.map((p, i) => (
                    <tr key={i}><td>{i + 1}</td><td>{p.role}</td><td className="mono">{court(p.wallet)}</td><td>{p.jurisdiction}</td><td className="mono">{p.ccid && !/^0x0+$/.test(p.ccid) ? court(p.ccid) : 'none'}</td><td className="mono">hash {court(p.dataHash)}</td><td>{p.preValidationProofs.length ? p.preValidationProofs.map((x) => x.split(':')[0] + ' ' + x.split(':')[2]).join(', ') : 'none yet'}</td></tr>
                  ))}</tbody>
                </table></div>
              </div>
            </div>

            {courant.attestation && (
              <>
                <div className="tbl-wrap" style={{ marginTop: 14 }}><table>
                  <thead><tr><th>Pillar</th><th>Check</th><th>Result</th><th>Evidence</th><th>Trusted issuer</th></tr></thead>
                  <tbody>{courant.attestation.results.map((r) => (
                    <tr key={r.check}><td><span className={`pil ${PILIER[courant.attestation!.labels[r.check]] ?? ''}`}>{(PILIER[courant.attestation!.labels[r.check]] ?? 's').toUpperCase()}</span></td><td>{courant.attestation!.labels[r.check]}</td><td><Chip v={r.outcome} /></td><td>{r.evidence}</td><td>{r.trustedIssuer ?? ''}</td></tr>
                  ))}</tbody>
                </table></div>
                <div className="att"><p className="ct">Compliance Attestation <span className="mono" style={{ fontWeight: 400, color: '#616161' }}>{courant.attestation.id}</span></p>
                  <div className="two">
                    <dl className="kv"><dt>Outcome</dt><dd><Chip v={courant.attestation.outcome} /></dd><dt>Evaluated at</dt><dd className="mono">{new Date(courant.attestation.evaluatedAt * 1000).toISOString()}</dd><dt>Policy version</dt><dd className="mono">{courant.attestation.policyVersion.label} (v{courant.attestation.policyVersion.number}) · descriptor {court(courant.attestation.policyVersion.descriptor)}</dd></dl>
                    <dl className="kv"><dt>Structured results</dt><dd>{courant.attestation.results.map((r) => `${courant.attestation!.labels[r.check]} ${r.outcome}`).join(' · ')}</dd><dt>Trust dependencies</dt><dd>{courant.attestation.trustDependencies.join(' · ') || 'none'}</dd><dt>Attestation hash</dt><dd className="mono">{courant.attestation.hash === '0x' ? 'none (REJECT)' : court(courant.attestation.hash)} · {courant.attestation.items.length} signed items</dd></dl>
                  </div>
                </div>
              </>
            )}

            {courant.legs.length > 0 && (
              <div className="tbl-wrap" style={{ marginTop: 14 }}><table>
                <thead><tr><th>Leg</th><th>Network</th><th>Policy Wrapper stage</th><th>Attestation</th><th>Tx</th><th>Block</th></tr></thead>
                <tbody>{courant.legs.map((l, i) => <tr key={l.tx}><td>{i + 1}</td><td>{l.chaine ?? (l.chainId === 560048 ? 'Hoodi' : l.chainId ? `chain ${l.chainId}` : 'local')}</td><td>{l.name}</td><td className="mono">{courant.attestation?.id}</td><td><Tx hash={l.tx} href={l.explorer} /></td><td className="mono">{l.block?.toLocaleString('en-US')}</td></tr>)}</tbody>
              </table></div>
            )}
            {courant.refusal && <div className="note-mat">{courant.refusal.source === 'node'
              ? <><b>Not enforced.</b> The settlement did not complete at the node, and no policy was evaluated: {courant.refusal.reason}</>
              : <><b>Refused by the Policy Wrapper.</b> {courant.refusal.reason}{courant.refusal.policy ? ` · policy ${court(courant.refusal.policy)}` : ''}</>}</div>}

            <div className="actions">
              {!courant.attestation && <button className="btn" disabled={occupe} onClick={evaluer}>Evaluate</button>}
              {courant.attestation && courant.status === 'evaluated' && <button className="btn" disabled={occupe} onClick={regler}>Submit for Enforcement</button>}
              <span>Status <Chip v={courant.status} /></span>
              <button className="btn flat" onClick={() => setCourant(null)}>New transaction</button>
            </div>
          </>
        )}

        <h4>Transactions of this service</h4>
        <ul className="liste-tx">
          {liste.map((t) => <li key={t.id} className={courant?.id === t.id ? 'on' : ''} onClick={() => setCourant(t)}><span className="mono">{uuid(t.id).slice(0, 8)}</span><span>{nombre(t.amount)} {t.symbol}</span><span>{t.originator} → {t.beneficiary}</span><Chip v={t.status} /><span className="mono" style={{ marginLeft: 'auto', color: '#616161' }}>{t.createdAt.slice(0, 19).replace('T', ' ')}</span></li>)}
          {liste.length === 0 && <li>No transaction yet.</li>}
        </ul>
      </div>
    </div>
  );
}
