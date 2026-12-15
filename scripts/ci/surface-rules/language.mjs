// SPDX-License-Identifier: AGPL-3.0
import { f } from '../surface-rules.mjs';

const NAME = 'french';
const INTERNAL = /^(?:server|app|vlei|zk)\//;
const FRAGMENTS = [
  ['arri','vee'], ['ree','lle'], ['rep','rise'], ['introu','vable'], ['propre','ment'],
  ['ech','oue'], ['epu','ise'], ['nett','oyer'], ['per','ime'], ['per','imes'],
  ['cl','es'], ['enf','ant'], ['sort','ies'], ['verifica','teur'], ['pre','uve'],
  ['pos','ee'], ['ret','iree'], ['rempla','cee'], ['desen','registre'], ['erro','nee'],
  ['dec','ale'], ['ec','rit'], ['ec','rase'], ['manq','uant'], ['jet','ons'],
  ['liquid','ite'], ['rela','ncer'], ['cre','er'], ['pos','er'], ['ri','en'],
  ['cl','e'], ['sui','vi'], ['nou','veau'], ['mod','ele'], ['rac','ine'],
  ['enre','gistre'], ['attest','eur'], ['fic','tif'], ['fraic','heur'], ['even','ement'],
  ['recept','eur'], ['pay','eur'], ['benefi','ciaire'], ['rem','ise'], ['chem','in'],
  ['fourch','ette'], ['pali','er'], ['gar','de'], ['atel','ier'], ['dur','cie'],
  ['recad','rage'], ['dep','art'], ['mont','ant'], ['moi','tie'], ['dess','ous'],
  ['dess','us'], ['per','imee'],
  ['u','ne'], ['s','ont'], ['a','vec'], ['d','ans'], ['q','ue'],
  ['qu','i'], ['m','ais'], ['d','onc'], ['c','ette'], ['i','ls'],
  ['e','lles'], ['to','us'], ['t','oute'], ['t','outes'],
];
const WORDS = FRAGMENTS.map((p) => f(...p));
const RE = new RegExp(`(?<![A-Za-z0-9])(?:${WORDS.join('|')})(?![A-Za-z0-9])`, 'i');

// Identifier mode (U2.EN-ids): the word mode above judges whole words only, so a French word glued into a name
// (camelCase, snake_case, kebab-case, UPPER_SNAKE) passed it. Every token [A-Za-z][A-Za-z0-9_-]* of the line is split
// at a lower-to-upper step, an acronym-to-word step, a separator and a digit; each segment, lower-cased, is judged
// against this lexicon. Each word is written in two pieces, neither of them a word of either mode. A word found used in
// English anywhere in the tracked tree is dropped from the lexicon, never allowlisted (owner's standing rule): the
// calibration of 2026-12-15 dropped the English homographs and the short function words that read as English or code.
const LEXICON = new Set(`
fourn.isseur ess.ais es.sai env.oyer app.eler ap.pel cha.rger ac.tif dern.iers der.nier dern.iere sol.des so.lde
lis.ible av.ant ap.res lib.elle g.az no.eud noe.uds re.fus au.cun au.cune con.trat cont.rats signa.taire
deci.males li.ste lis.tes cha.ine cha.ines rep.onse vi.de diff.user br.ut bo.rne prom.esse de.lai plan.cher
re.cu don.nees deplo.iement deploi.ements mar.che reg.les sa.nte li.vre mag.asin evene.ments even.ement
tran.sfert acc.ueil ba.rre ec.ran adr.esse adre.sses par.tie li.re ecr.ire ver.ifie att.endu atte.ndus atte.ndue
re.el ree.lle inat.tendu inatt.endue conf.orme contr.epartie fo.nds ret.our sor.tie ent.ree val.eur val.eurs
com.pte com.ptes je.ton jet.ons po.nt fr.ais ta.ux ec.art eca.rts he.ure l.us dos.sier et.at resu.ltat
resu.ltats envel.opper deba.ller mon.tant mont.ants emet.teur req.uete requ.etes nouv.elle anci.enne po.ser
ret.irer ga.rde dep.uis n.om no.ms to.us tou.tes to.ute av.ec da.ns se.lon lec.ture ecri.ture ec.hec ech.oue
reu.ssi cou.rant sui.vant prec.edent pre.mier prem.iere se.uil pla.fond de.pot ret.rait en.voi env.oye rece.voir
livr.aison liv.ree ech.ange cont.roles poli.tique polit.iques re.gle tab.leau li.gne lig.nes col.onne colo.nnes
jo.ur jo.urs mo.is an.nee du.ree att.ente atte.ndre rel.ance rela.ncer ess.ayer tent.ative tenta.tives err.eur
err.eurs averti.ssement bl.oc bl.ocs hau.teur te.te et.ape eta.pes ci.ble cib.les sor.tant ent.rant act.uel
actu.elle proc.hain proc.haine propri.etaire oper.ateur depl.oyeur publi.cateur pub.lier pub.lie iden.tite
iden.tites li.en li.ens ti.tre tit.res ba.nde pan.neau pann.eaux car.tes ren.dre affi.cher cac.her mon.trer
bou.ton fen.etre lar.geur arr.ivee rep.rise intro.uvable propr.ement epu.ise nett.oyer per.ime per.imes cl.es
enf.ant sor.ties verifi.cateur pre.uve po.see ret.iree remp.lacee desenr.egistre err.onee dec.ale ec.rit ecr.ase
manq.uant liqu.idite cr.eer ri.en c.le su.ivi nou.veau mod.ele rac.ine enreg.istre atte.steur fic.tif frai.cheur
rece.pteur pay.eur benefi.ciaire rem.ise che.min fourc.hette pal.ier ate.lier dur.cie reca.drage dep.art moi.tie
des.sous des.sus per.imee u.ne so.nt q.ue q.ui ma.is do.nc ce.tte i.ls el.les fic.hier
act.eur act.eurs aju.ster all.ume allu.mees atte.nuer aut.res ban.des bo.ite bo.ucle bou.tons ch.oix ded.ans
des.sine dispo.nible dro.ite ecr.ans empru.nteur en.cre enf.ants enf.iler eta.ler etra.nger fai.tes fam.ille
fi.ni fi.xe fl.anc for.mes ha.ut heu.rte horiz.ontaux ja.mbe leg.ende libe.lles liv.res long.ueur meil.leur
no.mbre nonhe.ureux occ.upe or.dre pin.ceau po.ids po.nts pre.teur qu.and ra.ngs reb.atir reg.ler rej.ets
rele.cture rel.ire sec.ours silen.cieux so.mme symb.oles tem.oin tem.oins te.xte tou.rne vert.icaux viv.ant
voi.sins vo.ulus
`.split(/\s+/).filter(Boolean).map((w) => f(...w.split('.'))));
const TOKEN = /[A-Za-z][A-Za-z0-9_-]*/g;
const SEGMENT = /[A-Z]+(?![a-z])|[A-Z]?[a-z]+/g;
// Encoded data (a KERI or CESR digest, a base64 run, an EIP-55 address) is skipped as a whole token: 20 characters or
// more, a digit, both cases, and pieces (segments and digit runs) shorter than three characters on average. Measured on
// the tree (2026-12-15): encoded runs average 1.8 to 3.1 characters a piece, code names 3.3 and more (ERC20, Bytes32,
// V2 and the long test names stay judged).
const PIECE = /[A-Z]+(?![a-z])|[A-Z]?[a-z]+|[0-9]+/g;
const encoded = (t) => t.length >= 20 && /[0-9]/.test(t) && /[A-Z]/.test(t) && /[a-z]/.test(t)
  && t.match(PIECE).length * 3 > t.replace(/[_-]/g, '').length;

/** The lexicon words found in the identifiers of a line, lower-cased, each once, in order. The deferred forms are not
 *  cut here: this export serves the calibration and the tests, and the gate prints the rule name only, never a word. */
export function identifierHits(line) {
  const found = new Set();
  for (const [t] of line.matchAll(TOKEN)) {
    if (encoded(t)) continue;
    for (const [s] of t.matchAll(SEGMENT)) { const w = s.toLowerCase(); if (LEXICON.has(w)) found.add(w); }
  }
  return [...found];
}

// Deferred names (owner rulings, 2026-12-14 and 2026-12-15): exact names that live in the deferred internal service
// (vlei/, zk/) or that are Unit B deployable renames (the workshop policy contracts and their revert strings, the
// hardened-pose script and its constant, the two path helpers and the key helper of the key file), and that the exposure
// surface still has to name to reach them. Each is cut out of the line before both modes judge it, so the same words in
// prose or glued elsewhere stay refused. Review: each entry comes off when its rename lands (Unit B, then the backend
// wave); language.test.mjs fails on an entry that no longer matches any tracked line. Blast radius: only these exact
// forms. The entries of 2026-12-15 are case-sensitive and bounded by a character no identifier holds, except the two
// deployed names cut wherever a longer name carries them: the workshop prefix before a capital, and the hardened-pose
// script's name in any case (its composer interface and the fork tests' helpers are named after it).
const anyCase = (s) => new RegExp(s, 'gi');
const exact = (s) => new RegExp(s, 'g');
const NOT_BEFORE = '(?<![A-Za-z0-9_$-])';
const NOT_AFTER = '(?![A-Za-z0-9_$-])';
const PROPERTY = '(?<=[A-Za-z0-9_$)\\]]\\??)\\.'; // a property access: a dot after a name, a call or an index, or ?.
const NODE_KEYS = f('(?:po', 'nt(?:Dest)?|ret', 'our(?:Err', 'eur)?|dep', 'ot(?:Tx|Bl', 'oc))');
export const DEFERRED = [
  anyCase(f('vlei/sor', 'ties')), // the vLEI output folder, as a path
  anyCase(f("(['\"])sor", 'ties\\1')), // the same folder, as a quoted path component of a join
  anyCase(f('pre', 'uve-lei-absents-gleif')), // the vLEI proof-of-absence file
  anyCase(f('config-verifica', 'teur')), // the vLEI verifier configuration file
  anyCase(f('fi-fr-pay', 'eur')), // the vLEI record of the payer
  anyCase(f('fi-sg1-benefi', 'ciaire')), // the vLEI record of the beneficiary
  anyCase(f('\\.(?:rac', 'ine|pre', 'uve)(?![A-Za-z0-9])')), // the keys of the zk prover's and the vLEI state's JSON output
  anyCase(f("(['\"])atel", 'ier(?=\\1|:)')), // the workshop policies' revert prefix and version label (deployed bytecode)
  anyCase(f('POSE_DUR', 'CIE')), // the constant naming the hardened-pose script
  // 1. the Unit B names: the workshop prefix before a capital (deployed contracts), the hardened-pose script, the two
  //    path helpers of scripts/with-key.mjs
  exact(f('Atel', 'ier(?=[A-Z])')),
  anyCase(f('PoseDur', 'cie')),
  exact(f(NOT_BEFORE, 'chem', 'inSur', NOT_AFTER)),
  exact(f(NOT_BEFORE, 'fich', 'ierSur', NOT_AFTER)),
  // 2. the key helper of examples/corridor-fx/key-file.mjs
  exact(f(NOT_BEFORE, 'cl', 'eDep', 'uis', NOT_AFTER)),
  // 3. the vLEI state folder, as a path and as a quoted path component
  exact(f(NOT_BEFORE, 'vlei/\\.', 'et', 'at', NOT_AFTER)),
  exact(f("(['\"])\\.", 'et', 'at\\1')),
  // 4. the service keys read as properties: the node, the chain, the step, and the block only on the Hoodi entry
  exact(f(PROPERTY, 'noe', 'ud', NOT_AFTER)),
  exact(f(PROPERTY, 'chai', 'ne', NOT_AFTER)),
  exact(f(PROPERTY, 'eta', 'pe', NOT_AFTER)),
  exact(f(NOT_BEFORE, 'hoodi\\??\\.bl', 'oc', NOT_AFTER)),
  // 5. the settlement node's keys (the two bridges, the return leg and its error, the deposit hash and its block), as
  //    a property access, as an object key (after a brace, a comma or the start of the line) and as a quoted key
  exact(f(PROPERTY, NODE_KEYS, NOT_AFTER)),
  exact(f('(?<=(?:^|[{,])\\s*)', NODE_KEYS, '(?=\\s*:)')),
  exact(f("(['\"])", NODE_KEYS, '\\1')),
  // 6. the verdict value the map reads from the run records, quoted
  exact(f("(['\"])EC", 'ART\\1')),
];
const strip = (line) => DEFERRED.reduce((l, re) => l.replace(re, ' '), line);
const identifierHit = (line) => {
  for (const [t] of line.matchAll(TOKEN)) {
    if (encoded(t)) continue;
    for (const [s] of t.matchAll(SEGMENT)) if (LEXICON.has(s.toLowerCase())) return true;
  }
  return false;
};
// Order: the line arrives normalized (surface-rules.mjs lineHits), the deferred forms are cut, then the word mode, then
// the identifier mode.
const hits = (line) => { const l = strip(line); return RE.test(l) || identifierHit(l); };
const shouldCheck = (rel) => !INTERNAL.test(rel || '');

export default { path: [], line: [{ name: NAME, test: (l, rel) => shouldCheck(rel) && hits(l) }] };
