import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import Barre from '../components/Barre';
import { api, BASE, court, nombre, uuid, type Partie, type Repo, type Variantes, type Wrapper } from '../api';
import CasEnTete from '../components/Cas';
import { casDeVariante, libelle } from '../cas';

// Le cas d'usage 2, les cas 2A (collateral t-EUTBL, clos a l'echeance), 2B (collateral FUND, liquide) et 2C
// (le meme, sur deux registres : FUND sur Ethereum, euro tokenise sur le registre prive, prix depuis la VL) : M5
// (construction, deux ou trois Party Packets), M6 (evaluation par jambe), M7 (ouverture,
// la position), M8 (reevaluation et cloture), M9 (prix et liquidation). Chaque ecran est rempli par ce que le
// service a lu et fait sur la chaine ; rien n'est simule.

const PILIER: Record<string, string> = { 'Customer due diligence': 's', 'Counterparty due diligence': 's', 'Sanctions screening': 's', 'Holder KYC attestation': 's', 'Investor eligibility': 's', 'Transaction threshold': 't', 'Travel Rule packet': 't' };
const OK = ['PASS', 'open', 'closed', 'liquidated', 'evaluated', 'settled'], KO = ['FAIL', 'REJECT', 'refused', 'rejected'];
const Chip = ({ v }: { v: string }) => <span className={`chip ${OK.includes(v) ? 'ok' : KO.includes(v) ? 'ko' : 'wait'}`}>{v.toUpperCase()}</span>;
const Tx = ({ hash, href }: { hash: string; href: string }) => (href ? <a className="txl mono" href={href} target="_blank" rel="noopener">{court(hash)}</a> : <span className="mono">{court(hash)}</span>);
const pct = (bps: number) => `${(bps / 100).toFixed(2)} %`;
// Les valeurs de depart d'un cas du repo (le prix de reference vient du service, `defaultPrice` de la variante).
type V = 'A' | 'B' | 'C' | 'D';
// 2D a 10 parts : les wEURX que le dealer FX detient couvrent la liquidation sans dotation.
const VALEURS: Record<V, { collateralQuantity: string; rate: string; jours: number }> = { A: { collateralQuantity: '45', rate: '3.25', jours: 7 }, B: { collateralQuantity: '100', rate: '2.90', jours: 30 }, C: { collateralQuantity: '100', rate: '2.90', jours: 30 }, D: { collateralQuantity: '10', rate: '2.90', jours: 30 } };
const DEFAUTS = (v: V) => ({ variant: v, collateralQuantity: VALEURS[v].collateralQuantity, rate: VALEURS[v].rate, maturity: new Date(Date.now() + VALEURS[v].jours * 86400_000).toISOString().slice(0, 10), price: '', nav: '', cash: '', liquidator: 'LQFI', marketMode: 'wrapped' as 'wrapped' | 'unwrap' });
// 2D, les deux marches Morpho Blue (18 novembre) : celui des Policy Wrappers, ou celui des sous-jacents, ou la porte
// deballe a l'entree et remballe a la sortie, dans la transaction de chaque jambe.
const MODES = { wrapped: 'Policy Wrappers in the market (wFUND against wEURX): the market settles only through its gate', unwrap: 'Unwrap on the fly (FUND against EURX): each party moves its Policy Wrapper under policy, the gate unwraps into the market and wraps on the way out, in the same transaction' } as const;
const reseau = (id?: number) => (id === 6565 ? 'Shared Ledger' : id === 560048 || id === undefined ? 'Hoodi' : `chain ${id}`);
type LectureFx = { nav: string; value: string; fx: NonNullable<Repo['price']['fx']> };
const JAMBE: Record<string, string> = { collateral: 'Collateral', cash: 'Cash', 'close-cash': 'Close, cash', 'close-collateral': 'Close, collateral', 'close-withdrawal': 'Close, lender withdrawal', 'liquidation-cash': 'Liquidation, cash', 'liquidation-collateral': 'Liquidation, collateral' };

export default function RepoPage() {
  const [parties, setParties] = useState<Partie[]>([]);
  const [wrappers, setWrappers] = useState<Wrapper[]>([]);
  const [variantes, setVariantes] = useState<Variantes | null>(null);
  const [liste, setListe] = useState<Repo[]>([]);
  const [courant, setCourant] = useState<Repo | null>(null);
  // ?case=A|B dit le cas du formulaire, a chaque rendu : l'en-tete de cas et la barre y naviguent, et le
  // formulaire repart de ses valeurs quand la variante change. ?id=<cadre GMRA> : l'operation a montrer,
  // quand la page de concept du cas renvoie ici pour constater le repo.
  const [params] = useSearchParams();
  const variant: V = (['B', 'C', 'D'] as const).find((x) => x === params.get('case')) ?? 'A';
  const voulu = params.get('id');
  const [form, setForm] = useState(() => DEFAUTS(variant));
  useEffect(() => { setForm(DEFAUTS(variant)); }, [variant]);
  const [prix, setPrix] = useState('');
  const [erreur, setErreur] = useState('');
  const [occupe, setOccupe] = useState(false);
  // 2C : le taux EUR/USD de la source de change, relu pour l'estimation du formulaire (rien n'est signe ici).
  const [lectureFx, setLectureFx] = useState<LectureFx | null>(null);
  useEffect(() => { if (variant === 'C' || variant === 'D') api<LectureFx>('/api/repo-fx').then(setLectureFx).catch((e: Error) => setErreur(e.message)); }, [variant]);

  const recharger = () => api<Repo[]>('/api/repo').then((l) => { setListe(l); if (voulu) { const r = l.find((x) => x.id === voulu); if (r) setCourant((c) => c ?? r); } }).catch((e: Error) => setErreur(e.message));
  useEffect(() => {
    api<Partie[]>('/api/parties').then(setParties).catch((e: Error) => setErreur(e.message));
    api<Wrapper[]>('/api/wrappers').then(setWrappers).catch((e: Error) => setErreur(e.message));
    api<Variantes>('/api/repo-variants').then(setVariantes).catch((e: Error) => setErreur(e.message));
    recharger();
  }, []);

  const agir = async (fn: () => Promise<Repo>) => {
    setOccupe(true); setErreur('');
    try { const r = await fn(); setCourant(r); await recharger(); } catch (e) { setErreur((e as Error).message); } finally { setOccupe(false); }
  };
  const enc = (id: string) => encodeURIComponent(id);
  const construire = () => agir(() => api<Repo>('/api/repo', { method: 'POST', body: JSON.stringify({ ...form, rate: form.rate, price: form.price || undefined, nav: form.nav || undefined, cash: form.cash || undefined, liquidator: form.variant !== 'A' ? form.liquidator : (form.liquidator === 'none' ? undefined : form.liquidator), marketMode: form.variant === 'D' ? form.marketMode : undefined }) }));
  const evaluer = () => courant && agir(() => api<Repo>(`/api/repo/${enc(courant.id)}/evaluate`, { method: 'POST' }));
  const ouvrir = () => courant && agir(() => api<Repo>(`/api/repo/${enc(courant.id)}/settle`, { method: 'POST' }));
  const signerPrix = () => courant && agir(() => api<Repo>(`/api/repo/${enc(courant.id)}/price`, { method: 'POST', body: JSON.stringify(courant.price.nav ? { nav: prix || courant.price.nav.value } : { value: prix || courant.price.value }) }));
  const clore = () => courant && agir(() => api<Repo>(`/api/repo/${enc(courant.id)}/close`, { method: 'POST' }));
  const liquider = (liquidator: string) => courant && agir(() => api<Repo>(`/api/repo/${enc(courant.id)}/liquidate`, { method: 'POST', body: JSON.stringify({ liquidator }) }));

  const v = variantes?.[form.variant];
  const borrower = parties.find((p) => p.code === v?.borrower), lender = parties.find((p) => p.code === v?.lender), liq = parties.find((p) => p.code === form.liquidator);
  const cashChoisi = form.cash || v?.cash;
  const wc = wrappers.find((x) => x.symbol === cashChoisi), wk = wrappers.find((x) => x.symbol === v?.collateral);
  const navAffichee = form.nav || v?.nav?.defaultValue || '';
  const prixAffiche = v?.nav ? (lectureFx ? String(Number(navAffichee || 0) * Number(lectureFx.fx.eurPerUsd)) : '') : form.price || v?.defaultPrice || '';
  const estime = wk && v ? Number(form.collateralQuantity || 0) * Number(prixAffiche || 0) : 0;
  const jour = new Date().toISOString().slice(0, 10);
  const nom = (code?: string) => parties.find((p) => p.code === code)?.nom ?? code ?? '';
  const cas = casDeVariante(courant ? courant.variant : form.variant);
  const etape = `${libelle(cas)} · ` + (!courant ? 'Step 1 · M5 · Construction · Submit for Compliance Evaluation → M6'
    : !courant.attestations.length ? 'Step 2 · M6 · Enrichment, Evaluation, by leg · Evaluate'
    : courant.status === 'evaluated' ? 'Step 3 · M7 · Enforcement · Submit for Enforcement → the two Policy Wrappers'
    : courant.status === 'open' ? 'Step 4 · M8, M9 · position OPEN · re-evaluation, close, or price and liquidation'
    : `${courant.status} · records in X1`);
  const titre = !courant ? 'Initiate Transaction' : !courant.attestations.length || courant.status === 'rejected' ? 'Compliance Evaluation' : courant.status === 'open' ? 'Re-evaluation, close · Price and liquidation' : 'Repo';
  const h = courant?.health;

  return (
    <div className="mat">
      <Barre titre={titre} contexte={[{ k: 'FI', v: borrower?.nom ?? '' }, { k: 'BIC', v: borrower?.bic ?? '' }, { k: 'Business Day', v: jour }]} />
      <div className="page">
        <p className="eyebrow">{etape}</p>
        {erreur && <div className="note-mat">The request failed. {erreur}</div>}

        {!courant && (
          <>
            <CasEnTete code={cas.code} type="Tokenised repurchase agreement, open · Entity-to-Entity" />
            <div className="cards">
              <div className="card"><p className="ct">A. Borrower (collateral provider)</p>
                <div className="field"><div className="lb">Borrower</div><div className="vl">{borrower?.nom}</div></div>
                <div className="f2"><div className="field"><div className="lb">BIC</div><div className="vl mono">{borrower?.bic}</div></div><div className="field"><div className="lb">LEI</div><div className="vl mono">{borrower?.lei ?? 'none on chain'}</div></div></div>
                <div className="field"><div className="lb">Wallet</div><div className="vl mono">{court(borrower?.wallet)}</div><div className="hint">Identity {borrower?.hasIdentity ? `CCID ${court(borrower.ccid)}` : 'not admitted'} · KYB credential {borrower?.kybValid ? 'valid' : 'missing'}</div></div>
              </div>
              <div className="card"><p className="ct">B. Lender (cash provider)</p>
                <div className="field"><div className="lb">Lender</div><div className="vl">{lender?.nom}</div></div>
                <div className="f2"><div className="field"><div className="lb">BIC</div><div className="vl mono">{lender?.bic}</div></div><div className="field"><div className="lb">LEI</div><div className="vl mono">{lender?.lei ?? 'none on chain'}</div></div></div>
                <div className="field"><div className="lb">Wallet</div><div className="vl mono">{court(lender?.wallet)}</div><div className="hint">Identity {lender?.hasIdentity ? `CCID ${court(lender.ccid)}` : 'not admitted'} · KYB credential {lender?.kybValid ? 'valid' : 'missing'}</div></div>
              </div>
              <div className="card"><p className="ct">C. Repo Details</p>
                <div className="f2">
                  <div className="field"><div className="lb">Collateral</div><div className="vl ro mono">{wk ? `${wk.symbol} · ${wk.underlyingSymbol} · ${wk.decimals} dec` : v?.collateral}</div>{v?.cashChain && <div className="hint">on {reseau(wk?.chainId)} (Ethereum)</div>}</div>
                  <div className="field"><div className="lb">Collateral Quantity</div><input value={form.collateralQuantity} onChange={(e) => setForm({ ...form, collateralQuantity: e.target.value })} /></div>
                </div>
                <div className="f2">
                  {v?.nav
                    ? <div className="field"><div className="lb">Reference {v.collateral} NAV ({v.nav.currency})</div><input value={form.nav} placeholder={v.nav.defaultValue} onChange={(e) => setForm({ ...form, nav: e.target.value })} /><div className="hint">Price in {v.currency} = NAV x EUR/USD {lectureFx ? `${Number(lectureFx.fx.eurPerUsd).toFixed(6)}, read on the FX provider ${court(lectureFx.fx.source)}, ${reseau(lectureFx.fx.chainId)} block ${lectureFx.fx.block.toLocaleString('en-US')}` : 'read on chain at signing'} · both signed by the service oracle</div></div>
                    : <div className="field"><div className="lb">Reference {v?.collateral} Value ({v?.currency})</div><input value={form.price} placeholder={v?.defaultPrice} onChange={(e) => setForm({ ...form, price: e.target.value })} /><div className="hint">Signed by the service oracle at construction · scale 1e{wc && wk ? 36 + wc.decimals - wk.decimals : '?'} ({wk?.symbol} {wk?.decimals} dec, {wc?.symbol} {wc?.decimals} dec)</div></div>}
                  <div className="field"><div className="lb">Estimated Collateral Value</div><div className="vl ro">{nombre(estime)} {v?.currency}</div></div>
                </div>
                <div className="f2">
                  <div className="field"><div className="lb">Repo Rate (% p.a.)</div><input value={form.rate} onChange={(e) => setForm({ ...form, rate: e.target.value })} /></div>
                  <div className="field"><div className="lb">Cash Amount ({wc?.symbol})</div><div className="vl ro">{nombre(estime * 0.935)}</div><div className="hint">Initial LTV 93.50 % · Liquidation Threshold 96.50 %</div></div>
                </div>
                {variant === 'D' && <div className="field"><div className="lb">Morpho Blue market</div>
                  <select value={form.marketMode} onChange={(e) => setForm({ ...form, marketMode: e.target.value as 'wrapped' | 'unwrap' })}>
                    {(Object.keys(MODES) as ('wrapped' | 'unwrap')[]).map((k) => <option key={k} value={k}>{MODES[k]}</option>)}
                  </select></div>}
                {v?.cashOptions && <div className="field"><div className="lb">Settlement asset (cash leg, private ledger)</div>
                  <select value={cashChoisi} onChange={(e) => setForm({ ...form, cash: e.target.value })}>
                    {v.cashOptions.map((o) => <option key={o.symbol} value={o.symbol}>{o.symbol} · {o.label}</option>)}
                  </select></div>}
                <div className="f2">
                  <div className="field"><div className="lb">Maturity</div><input value={form.maturity} onChange={(e) => setForm({ ...form, maturity: e.target.value })} /></div>
                  <div className="field"><div className="lb">Cash Policy Wrapper</div><div className="vl ro mono">{wc ? `${wc.symbol} ${court(wc.address)}` : ''}</div><div className="hint">{wc ? `Policy ${wc.policyVersionLabel} (v${wc.policyVersion}) · ${wc.requiredChecks.length} required checks${v?.cashChain ? ` · on ${reseau(wc.chainId)} (private ledger)` : ''}` : ''}</div></div>
                </div>
              </div>
              <div className="card"><p className="ct">D. Liquidator</p>
                <div className="field"><div className="lb">Liquidator</div>
                  <select value={form.liquidator} onChange={(e) => setForm({ ...form, liquidator: e.target.value })}>
                    {parties.filter((p) => p.role === 'liquidator').map((p) => <option key={p.code} value={p.code}>{p.nom} · authorised liquidator, admitted participant</option>)}
                    <option value="none">none named in the envelope</option>
                  </select></div>
                {liq && form.liquidator !== 'none' && <><div className="f2"><div className="field"><div className="lb">CCID</div><div className="vl mono">{liq.hasIdentity ? court(liq.ccid) : 'none'}</div></div><div className="field"><div className="lb">Wallet</div><div className="vl mono">{court(liq.wallet)}</div></div></div>
                  <div className="hint">Status evidence: vLEI (KYB) {liq.kybValid ? 'valid' : 'missing'} · holder KYC attestation · investor eligibility</div></>}
              </div>
            </div>
            <div className="actions"><button className="btn" disabled={occupe || !wc || !wk} onClick={construire}>Submit for Compliance Evaluation</button></div>
          </>
        )}

        {courant && (
          <>
            <div className="att"><p className="ct">Transaction Envelope <span className="mono" style={{ fontWeight: 400, color: '#616161' }}>UETR {uuid(courant.envelope.uetr)} · Repo ID {courant.id}</span> <a className="txl" href={`${BASE}/flow?ref=${encodeURIComponent(courant.id)}&kind=repo`} target="_blank" rel="noopener" style={{ fontWeight: 400, marginLeft: 8 }}>Transaction Flow ↗</a></p>
              <div className="two">
                <dl className="kv">
                  <dt>Asset identifiers</dt><dd className="mono">{courant.cash.symbol} (cash{courant.cash.chainId && courant.cash.chainId !== courant.collateral.chainId ? `, ${reseau(courant.cash.chainId)}` : ''}) {court(courant.cash.wrapper)} · {courant.collateral.symbol} (collateral{courant.cash.chainId && courant.cash.chainId !== courant.collateral.chainId ? `, ${reseau(courant.collateral.chainId)}` : ''}) {court(courant.collateral.wrapper)}</dd>
                  <dt>Transaction amounts</dt><dd>{nombre(courant.cash.amount)} {courant.cash.symbol} · {nombre(courant.collateral.quantity, courant.collateral.decimals > 2 ? 2 : courant.collateral.decimals)} {courant.collateral.symbol}</dd>
                  {courant.market && <><dt>Morpho Blue market</dt><dd>{MODES[courant.market.mode ?? 'wrapped']} · market <span className="mono">{court(courant.market.marketId)}</span> · gate <span className="mono">{court(courant.market.MarketGate)}</span></dd></>}
                  <dt>Repo</dt><dd>rate {pct(courant.rateBps)} p.a. · maturity {courant.maturity} · initial LTV {pct(courant.initialLtvBps)} · liquidation threshold {pct(courant.lltvBps)}</dd>
                  <dt>Reference price</dt><dd>{courant.price.value} {courant.price.currency} per {courant.collateral.symbol}{courant.price.nav && courant.price.fx ? ` = NAV ${courant.price.nav.value} ${courant.price.nav.currency} x ${Number(courant.price.fx.eurPerUsd).toFixed(6)} ${courant.price.fx.pair} (FX provider ${court(courant.price.fx.source)}, ${reseau(courant.price.fx.chainId)} block ${courant.price.fx.block.toLocaleString('en-US')})` : ''} · signed by <span className="mono">{court(courant.price.signer)}</span> · scale 1e{courant.price.scale.length - 1} · block {courant.price.block?.toLocaleString('en-US')}</dd>
                  <dt>Transaction datetime</dt><dd className="mono">{new Date(courant.envelope.datetime * 1000).toISOString()}</dd>
                  <dt>Mediation pattern</dt><dd>{courant.envelope.mediationPattern} · {courant.id.split('/')[0]}</dd>
                  <dt>Envelope hash</dt><dd className="mono">{court(courant.envelopeHash)}</dd>
                </dl>
                <div className="tbl-wrap"><table>
                  <thead><tr><th>Party Packet</th><th>Role</th><th>Wallet address</th><th>Jurisdiction</th><th>Identity (CCID)</th><th>Travel Rule data (off-ledger)</th><th>Pre-validation proofs</th></tr></thead>
                  <tbody>{courant.envelope.parties.map((p, i) => (
                    <tr key={i}><td>{i + 1}</td><td>{p.role}</td><td className="mono">{court(p.wallet)}</td><td>{p.jurisdiction}</td><td className="mono">{p.ccid && !/^0x0+$/.test(p.ccid) ? court(p.ccid) : 'none'}</td><td className="mono">hash {court(p.dataHash)}</td><td>{p.preValidationProofs.length ? p.preValidationProofs.map((x) => x.split(':')[0] + ' ' + x.split(':')[2]).join(', ') : 'none'}</td></tr>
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

            {h && ['open', 'closed', 'liquidated'].includes(courant.status) && (
              <div className="att" style={{ marginTop: 14 }}><p className="ct">Position <Chip v={courant.status} /></p>
                <div className="two">
                  <dl className="kv">
                    <dt>Reference {courant.collateral.symbol} value</dt><dd>{courant.price.value} {courant.price.currency}{courant.price.nav && courant.price.fx ? ` (NAV ${courant.price.nav.value} ${courant.price.nav.currency} x ${Number(courant.price.fx.eurPerUsd).toFixed(6)} ${courant.price.fx.pair}, block ${courant.price.fx.block.toLocaleString('en-US')})` : ''} · signed {new Date(courant.price.signedAt * 1000).toISOString().slice(0, 19).replace('T', ' ')} UTC · block {courant.price.block?.toLocaleString('en-US')} · hash <span className="mono">{court(courant.price.hash)}</span></dd>
                    <dt>Collateral value</dt><dd>{nombre(h.collateralValue)} {courant.price.currency}</dd>
                    <dt>Debt</dt><dd>{nombre(h.debt, 4)} {courant.cash.symbol} · principal {nombre(courant.cash.amount, 4)} · {h.accruedDays} day(s) at {pct(courant.rateBps)} (ACT/360)</dd>
                    <dt>Current LTV</dt><dd>{pct(h.ltvBps)} · threshold {pct(h.lltvBps)} · isHealthy <b>{String(h.isHealthy)}</b></dd>
                    {courant.liquidation?.trigger && <><dt>Trigger event</dt><dd>{courant.liquidation.trigger.record} · LTV {pct(courant.liquidation.trigger.ltvBps)} above threshold · {courant.liquidation.trigger.time.slice(11, 19)} UTC</dd></>}
                  </dl>
                  {courant.status === 'open' && (
                    <div>
                      {courant.price.nav
                        ? <div className="field"><div className="lb">{courant.collateral.symbol} NAV ({courant.price.nav.currency})</div><input value={prix} placeholder={courant.price.nav.value} onChange={(e) => setPrix(e.target.value)} /><div className="hint">A new NAV, or the same one: the EUR/USD rate is read again on chain, the price signed, the health read again; a fall under the threshold, from the NAV or from the rate, records the trigger event.</div></div>
                        : <div className="field"><div className="lb">Reference price ({courant.price.currency})</div><input value={prix} placeholder={courant.price.value} onChange={(e) => setPrix(e.target.value)} /><div className="hint">A new signed price: the health is read again; a fall under the threshold records the trigger event.</div></div>}
                      <div className="actions" style={{ marginTop: 8 }}>
                        <button className="btn flat" disabled={occupe} onClick={signerPrix}>Refresh price</button>
                        <button className="btn" disabled={occupe || !h.isHealthy} onClick={clore}>Repurchase (close)</button>
                        <button className="btn" disabled={occupe || h.isHealthy} onClick={() => liquider(courant.liquidator ?? 'LQFI')}>Liquidate ({nom(courant.liquidator ?? 'LQFI')})</button>
                        <button className="btn flat" disabled={occupe || h.isHealthy} onClick={() => liquider('unidentified')}>Liquidate (unidentified liquidator)</button>
                      </div>
                    </div>
                  )}
                </div>
                {courant.liquidation?.attempts.length ? (
                  <div className="tbl-wrap" style={{ marginTop: 10 }}><table>
                    <thead><tr><th>Liquidation attempt</th><th>Liquidator</th><th>Wallet</th><th>Outcome</th><th>Record</th></tr></thead>
                    <tbody>{courant.liquidation.attempts.map((a, i) => <tr key={i}><td>{a.time.slice(11, 19)} UTC</td><td>{nom(a.liquidator)}</td><td className="mono">{court(a.wallet)}</td><td>{a.outcome}</td><td className="mono">{a.record}</td></tr>)}</tbody>
                  </table></div>
                ) : null}
              </div>
            )}

            {courant.legs.length > 0 && (
              <div className="tbl-wrap" style={{ marginTop: 14 }}><table>
                <thead><tr><th>Leg</th><th>Network</th><th>Policy Wrapper stage</th><th>Attestation</th><th>Tx</th><th>Block</th></tr></thead>
                <tbody>{courant.legs.map((l, i) => <tr key={l.tx}><td>{i + 1}</td><td>{l.chaine ?? (l.chainId === 560048 ? 'Hoodi' : l.chainId ? `chain ${l.chainId}` : 'local')}</td><td>{l.name}</td><td className="mono">{l.attestation ?? ''}</td><td><Tx hash={l.tx} href={l.explorer} /></td><td className="mono">{l.block?.toLocaleString('en-US')}</td></tr>)}</tbody>
              </table></div>
            )}
            {courant.crossLedgerGaps?.length ? (
              <div className="tbl-wrap" style={{ marginTop: 14 }}><table>
                <thead><tr><th>Two ledgers</th><th>First leg</th><th>Second leg</th><th>Between the blocks</th><th>In between</th></tr></thead>
                <tbody>{courant.crossLedgerGaps.map((g, i) => <tr key={i}><td>{g.phase}</td><td>{JAMBE[g.first.leg] ?? g.first.leg} · {reseau(g.first.chainId)} block {g.first.block.toLocaleString('en-US')}</td><td>{JAMBE[g.second.leg] ?? g.second.leg} · {reseau(g.second.chainId)} block {g.second.block.toLocaleString('en-US')}</td><td>{g.seconds} s</td><td>{g.between}</td></tr>)}</tbody>
              </table></div>
            ) : null}
            {courant.refusal && <div className="note-mat"><b>Not enforced ({JAMBE[courant.refusal.leg] ?? courant.refusal.leg} leg).</b> {courant.refusal.reason}{courant.refusal.policy ? ` · policy ${court(courant.refusal.policy)}` : ''}</div>}

            <div className="actions">
              {!courant.attestations.length && <button className="btn" disabled={occupe} onClick={evaluer}>Evaluate</button>}
              {['refused', 'rejected'].includes(courant.status) && <button className="btn flat" disabled={occupe} onClick={evaluer}>Re-evaluate</button>}
              {courant.status === 'evaluated' && <button className="btn" disabled={occupe} onClick={ouvrir}>Submit for Enforcement</button>}
              <span>Status <Chip v={courant.status} /></span>
              <button className="btn flat" onClick={() => setCourant(null)}>New repo</button>
            </div>
          </>
        )}

        <h4>Repos of this service</h4>
        <ul className="liste-tx">
          {liste.map((r) => <li key={r.id} className={courant?.id === r.id ? 'on' : ''} onClick={() => { setCourant(r); setPrix(''); }}><span className="mono">{r.id}</span><span>{nombre(r.cash.amount)} {r.cash.symbol}</span><span>{nombre(r.collateral.quantity)} {r.collateral.symbol}</span><span>{nom(r.borrower)} ← {nom(r.lender)}</span><Chip v={r.status} /><span className="mono" style={{ marginLeft: 'auto', color: '#616161' }}>{r.createdAt.slice(0, 19).replace('T', ' ')}</span></li>)}
          {liste.length === 0 && <li>No repo yet.</li>}
        </ul>
      </div>
    </div>
  );
}
