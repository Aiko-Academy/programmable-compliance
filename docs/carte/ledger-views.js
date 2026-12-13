/* the ledger view's two views of a the settlement network case, drawn our way (owner, 2026-11-12, docs/DESIGN-maps-ledger-views.md): the arrangement
   and the words of the ledger view's deck (« the settlement network - Demo finale the ledger view », slides 5 to 17), our glyphs and palette, never the ledger view's icons.
   A view spec lists actors (person, channel, system, node, fi), arrows between them (solid request, dotted result, dashed
   grey not part of the checks) and, for the Settlement view, the opened « Smart Contract » panel: lanes per ledger, each
   with its contract chips. Both views share the actors' positions, so the toggle adds or removes what settlement adds.
   Positions are stage pixels (1920 x 1080). Options another map may set (PC-pc reuses this file byte for byte, owner
   2026-11-13): band.title, band.sub, band.idle and a step's short and tag; panel.title; a view's legendWords and star (the
   STAR row); an actor's or a chip's tag (a few letters in a pill); an actor's labelAt 'right' (its lines beside the disc); a view's
   legendW (the legend as a strip of that width under the actors, its items wrapping into rows); spec.stage [w, h] (a stage
   other than 1920 x 1080: the settlement maps' compact views in the platform's frame, aiko-academy NEXT-maps-review step 3,
   2026-11-24). Every chip holds an empty transaction line and every actor an empty balance block that light() fills only
   when given L.hashes or L.moves. Without them the drawing is the ledger view's, unchanged.
   Global: window.LDV = { build, setView, setVariant, light }. */
(function () {
  var NS = 'http://www.w3.org/2000/svg';
  var BLUE = '#2f6bff', BLUE_INK = '#1d4fd6', GREY = '#8592a6', GREY_INK = '#64748b', INK = '#0f172a', RED = '#e5484d';
  /* the design pass of 2026-11 (PC-pc prompt 20, gate D0): blue for the flow and what is lit, ink and slate for the names of
     ledgers, jurisdictions and calls; the greys that carry a meaning (arrows not part of the checks, idle step dots, seals,
     glyphs of the actors not part of them) at 3:1 or more against their ground (WCAG 1.4.11); the step names and seal codes,
     the labels that light up, in #475569 (7.4:1 on the band) */
  var SLATE = '#334155', GLYPH_GREY = '#7a879b';
  var R = { node: 54, other: 46 };
  /* the type (PC-pc prompt 19, gate G3; then prompt 20, gate D0 of 2026-11-14): sizes in stage units, read on the two
     screens of the week in the platform's frame, menu open, full width: on the MacBook (1512 x 982, scale about 0.61) a label
     at 16 px or more, a spaced upper-case label at 14 px, a secondary line at 13 px; on the conference screen (1920 x 1080,
     scale about 0.82) 22, 19.6 and 18 px. Steps: titles 30, names and the band's step 28, labels 27, spaced capitals and subs
     24, secondary lines 22. A map may scale them all with spec.type (default 1). */
  var SZ = { name: 28, sub: 24, who: 24, coin: 22, arrow: 27, chipName: 27, chipCall: 22, chipNote: 22, title: 30, viewSub: 22,
    lane: 24, step: 28, stepNum: 22, dot: 27, tag: 22, seal: 27, legend: 22, legendHead: 22, note: 24 };
  var K = 1, LG = 10; // the type scale, and the gap between a disc and its words (spec.labelGap, the compact views)
  function z(k) { return Math.round(SZ[k] * K * 10) / 10; }
  /* the glass look (PC-pc docs/maps-refresh-2026-11, second pass; owner 2026-11-27 « same look, code names kept »): the
     compact views at the platform's frame (a spec with its own stage) are drawn as the ledger view below draws its scenes:
     glass panels, sentence-case headings, flat glass cards lit by an ice edge, glass discs, hairline connectors. the ledger view's full
     views on the project pages keep their drawing. Code keeps the code face: a contract or function name (one camelCase or
     PascalCase identifier) and a policy code (PC01); every other word is set in Instrument Sans, in its own case, untracked. */
  var GL = false;
  // code: one camelCase identifier (settleTDClearing), one PascalCase identifier of two humps or more (OnchainFXProvider), a
  // policy code (PC01); a token symbol (wEURX), a plain word (Bridge) or a figure is not (the rule of maps-ui.check.mjs M2)
  var CAMEL = /^[a-z][a-z0-9]*(?:[A-Z0-9]+[a-z][a-z0-9]*)+$/, PASCAL = /^(?:[A-Z][A-Z0-9]*[a-z][a-z0-9]*){2,}[A-Z0-9]*$/, POLICY = /^[A-Z]{2,4}\d{2}$/;
  function isCode(s) { s = String(s == null ? '' : s); return CAMEL.test(s) || PASCAL.test(s) || POLICY.test(s); }
  var MONO = 'Space Mono,monospace', SANS = 'Instrument Sans,sans-serif';
  function face(s) { return isCode(s) ? MONO : SANS; }
  // a glass panel of the ledger view's views (the band, the opened Smart Contract): the ledger view's recipe at this stage's scale
  function gpanel(x, y, w, h) {
    return '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" rx="22" fill="#fff" fill-opacity=".66" stroke="' + ICE + '" stroke-opacity=".5" stroke-width="1" vector-effect="non-scaling-stroke" filter="url(#ledgerv-panel)"/>';
  }

  function esc(x) { return String(x == null ? '' : x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }

  /* our glyphs, drawn for this page: a shield with a check (a settlement node), a person, a screen, a server stack, an FI */
  var GLYPH = {
    node: '<path d="M0 -26 L20 -18 V2 C20 15 10 23 0 28 C-10 23 -20 15 -20 2 V-18 Z" fill="none" stroke="#fff" stroke-width="4" stroke-linejoin="round"/>' +
      '<path d="M-9 1 L-2 8 L10 -6" fill="none" stroke="#fff" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>',
    person: '<circle cx="0" cy="-10" r="10" fill="#94a3b8"/><path d="M-19 22 C-19 6 -9 2 0 2 C9 2 19 6 19 22 Z" fill="#94a3b8"/>',
    channel: '<rect x="-20" y="-16" width="40" height="27" rx="4" fill="none" stroke="#94a3b8" stroke-width="4"/>' +
      '<path d="M-8 19 H8 M0 11 V19" stroke="#94a3b8" stroke-width="4" stroke-linecap="round"/>',
    system: '<g fill="none" stroke="#94a3b8" stroke-width="3.6"><rect x="-18" y="-22" width="36" height="12" rx="3"/><rect x="-18" y="-6" width="36" height="12" rx="3"/><rect x="-18" y="10" width="36" height="12" rx="3"/></g>' +
      '<g fill="#94a3b8"><circle cx="10" cy="-16" r="2.4"/><circle cx="10" cy="0" r="2.4"/><circle cx="10" cy="16" r="2.4"/></g>',
    fi: '<path d="M-22 -6 L0 -22 L22 -6 Z" fill="#94a3b8"/><g fill="#94a3b8"><rect x="-18" y="-3" width="6" height="20" rx="1"/><rect x="-3" y="-3" width="6" height="20" rx="1"/><rect x="12" y="-3" width="6" height="20" rx="1"/><rect x="-23" y="19" width="46" height="5" rx="1.5"/></g>',
  };

  /* a tag: a few letters in a dark pill (PC-pc's STAR letters) */
  function tagSvg(x, y, text) {
    var w = 22 + String(text).length * z('tag') * 0.62, h = z('tag') + 12;
    // glass: a soft signal-tinted pill, its letters in sans, never an outline
    if (GL) return '<g class="tag" transform="translate(' + x + ',' + y + ')"><rect x="' + (-w / 2) + '" y="' + (-h / 2) + '" width="' + w + '" height="' + h + '" rx="' + (h / 2) + '" fill="#e6eeff"/>' +
      '<text y="' + (z('tag') * 0.36) + '" text-anchor="middle" font-family="' + SANS + '" font-size="' + z('tag') + '" font-weight="700" fill="' + BLUE_INK + '">' + esc(text) + '</text></g>';
    return '<g class="tag" transform="translate(' + x + ',' + y + ')"><rect x="' + (-w / 2) + '" y="' + (-h / 2) + '" width="' + w + '" height="' + h + '" rx="' + (h / 2) + '" fill="#0d2347"/>' +
      '<text y="' + (z('tag') * 0.36) + '" text-anchor="middle" font-family="Space Mono,monospace" font-size="' + z('tag') + '" font-weight="700" fill="#fff">' + esc(text) + '</text></g>';
  }

  function svgEl(tag, attrs, parent) {
    var e = document.createElementNS(NS, tag);
    for (var k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }

  /* an actor in the glass look: the evaluating node as the 3D signal disc in its ice glow, every other party a glass disc
     with its contact shadow and its glyph in steel; its words in sans, « who » in its own case */
  function actorGlass(a) {
    var node = a.kind === 'node', blue = node && a.part !== false, r = node ? R.node : R.other;
    var glyph = (node ? (blue ? GLYPH.node : GLYPH.node.replace(/#fff/g, '#94a3b8')) : GLYPH[a.kind] || GLYPH.system).replace(/#94a3b8/g, GLYPH_GREY);
    var t = '<g class="actor' + (blue ? ' part' : ' notpart') + '" data-actor="' + esc(a.id) + '" transform="translate(' + a.x + ',' + a.y + ')">' +
      '<ellipse cx="0" cy="' + Math.round(r + 12) + '" rx="' + Math.round(r * 1.05) + '" ry="' + Math.round(r * 0.2) + '" fill="#14407a" opacity=".1"/>' +
      '<circle class="halo" r="' + (r + 14) + '" fill="' + BLUE + '" opacity="0"/>';
    if (blue) t += '<circle r="' + (r + 5) + '" fill="' + ICE + '" opacity=".45" filter="url(#ledgerv-blur)"/><circle class="disc" r="' + r + '" fill="url(#ledgerv-node)" filter="url(#ledgerv-soft)"/>' +
      '<ellipse cx="0" cy="' + (-r * 0.4).toFixed(1) + '" rx="' + (r * 0.66).toFixed(1) + '" ry="' + (r * 0.42).toFixed(1) + '" fill="url(#ledgerv-nodehl)"/>';
    else t += '<circle class="disc" r="' + r + '" fill="url(#ledgerv-disc)" stroke="#b9d6ff" stroke-width="1.2" vector-effect="non-scaling-stroke" filter="url(#ledgerv-soft)"/>' +
      '<circle r="' + (r - 2) + '" fill="none" stroke="#fff" stroke-width="2" opacity=".9"/>';
    t += '<g transform="scale(' + (node ? 1.25 : 1) + ')">' + glyph + '</g>';
    var gap = z('name') + 6, lines = [a.name, a.sub].filter(Boolean), right = a.labelAt === 'right', left = a.labelAt === 'left';
    var ly = a.labelAt === 'above' ? -(r + 20 + gap * 1.6) : right || left ? Math.round(z('name') * 0.36 - (lines.length - 1 + (a.who ? 1 : 0)) * gap / 2) : r + LG + z('name');
    var lx = right ? r + 18 : left ? -(r + 18) : 0, anchor = right ? 'start' : left ? 'end' : 'middle';
    lines.forEach(function (l, i) {
      t += '<text x="' + lx + '" y="' + (ly + i * gap) + '" text-anchor="' + anchor + '" font-family="' + SANS + '" font-size="' + (i ? z('sub') : z('name')) + '" font-weight="' + (i ? 500 : 600) + '" fill="' + (i ? L_SLATE : blue ? L_INK : '#3d4a60') + '">' + esc(l) + '</text>';
    });
    if (a.who) t += '<text x="' + lx + '" y="' + (ly + lines.length * gap + 2) + '" text-anchor="' + anchor + '" font-family="' + SANS + '" font-size="' + z('who') + '" font-weight="500" fill="' + L_SLATE + '">' + esc(a.who) + '</text>';
    if (a.coin) t += coinSvg(a.coin[0], a.coin[1], a.coin[2]);
    if (a.moves !== false) t += '<g class="amoves" data-x="' + lx + '" data-y="' + (ly + (lines.length + (a.who ? 1 : 0)) * gap + 4) + '" data-anchor="' + anchor + '"></g>';
    if (a.tag) t += tagSvg(-Math.round(r * 0.9), -Math.round(r * 0.9), a.tag);
    if (a.wallet) t += walletSvg(a.wallet[0], a.wallet[1]);
    return t + '</g>';
  }
  function actorSvg(a) {
    if (GL) return actorGlass(a);
    var blue = a.kind === 'node' && a.part !== false;
    var r = a.kind === 'node' ? R.node : R.other;
    var fill = blue ? BLUE : '#eef1f5', ring = blue ? BLUE : '#d5dbe4';
    var glyph = (a.kind === 'node' ? (blue ? GLYPH.node : GLYPH.node.replace(/#fff/g, '#94a3b8')) : GLYPH[a.kind] || GLYPH.system).replace(/#94a3b8/g, GLYPH_GREY);
    var t = '<g class="actor' + (blue ? ' part' : ' notpart') + '" data-actor="' + esc(a.id) + '" transform="translate(' + a.x + ',' + a.y + ')">' +
      '<circle class="halo" r="' + (r + 14) + '" fill="' + BLUE + '" opacity="0"/>' +
      '<circle class="disc" r="' + r + '" fill="' + fill + '" stroke="' + ring + '" stroke-width="3"/>' +
      '<g transform="scale(' + (a.kind === 'node' ? 1.35 : 1.1) + ')">' + glyph + '</g>';
    // labelAt 'right' or 'left': the words beside the disc (left: the settlement maps' compact views, 2026-11-24)
    var gap = z('name') + 6, lines = [a.name, a.sub].filter(Boolean), right = a.labelAt === 'right', left = a.labelAt === 'left';
    var ly = a.labelAt === 'above' ? -(r + 20 + gap * 1.6) : right || left ? Math.round(z('name') * 0.36 - (lines.length - 1 + (a.who ? 1 : 0)) * gap / 2) : r + LG + z('name');
    var lx = right ? r + 18 : left ? -(r + 18) : 0, anchor = right ? 'start' : left ? 'end' : 'middle';
    lines.forEach(function (l, i) {
      var main = i === 0;
      t += '<text x="' + lx + '" y="' + (ly + i * gap) + '" text-anchor="' + anchor + '" font-family="Instrument Sans,sans-serif" font-size="' + (main ? z('name') : z('sub')) + '" font-weight="' + (main && blue ? 700 : 500) + '" fill="' + (blue ? INK : GREY_INK) + '">' + esc(l) + '</text>';
    });
    if (a.who) t += '<text x="' + lx + '" y="' + (ly + lines.length * gap + 2) + '" text-anchor="' + anchor + '" font-family="Space Mono,monospace" font-size="' + z('who') + '" letter-spacing="1.2" fill="' + (blue ? SLATE : GREY_INK) + '">' + esc(a.who.toUpperCase()) + '</text>';
    if (a.coin) t += coinSvg(a.coin[0], a.coin[1], a.coin[2]);
    // the net balance changes, one line each, under the actor's words (light() writes them from L.moves, on chain only)
    if (a.moves !== false) t += '<g class="amoves" data-x="' + lx + '" data-y="' + (ly + (lines.length + (a.who ? 1 : 0)) * gap + 4) + '" data-anchor="' + anchor + '"></g>';
    if (a.tag) t += tagSvg(-Math.round(r * 0.9), -Math.round(r * 0.9), a.tag);
    if (a.wallet) t += walletSvg(a.wallet[0], a.wallet[1]);
    return t + '</g>';
  }
  function coinSvg(dx, dy, text) {
    // glass: a soft signal-tinted coin, its currency in sans; a filled shape, never a ring
    if (GL) return '<g transform="translate(' + dx + ',' + dy + ')"><circle r="' + (z('coin') * 1.65) + '" fill="#e3ecff"/>' +
      '<text y="' + (z('coin') * 0.36) + '" text-anchor="middle" font-family="' + SANS + '" font-weight="700" font-size="' + z('coin') + '" fill="' + BLUE_INK + '">' + esc(text) + '</text></g>';
    return '<g transform="translate(' + dx + ',' + dy + ')"><circle r="' + (z('coin') * 1.65) + '" fill="#dbe8ff" stroke="' + BLUE + '" stroke-width="3"/>' +
      '<text y="' + (z('coin') * 0.36) + '" text-anchor="middle" font-family="Space Mono,monospace" font-weight="700" font-size="' + z('coin') + '" fill="#0d2347">' + esc(text) + '</text></g>';
  }
  function walletSvg(dx, dy) {
    if (GL) return '<g transform="translate(' + dx + ',' + dy + ')"><rect x="-26" y="-18" width="52" height="36" rx="9" fill="#e3ecff"/><rect x="8" y="-8" width="20" height="16" rx="5" fill="#fff"/>' +
      '<circle cx="15" cy="0" r="3" fill="' + BLUE + '"/></g>';
    return '<g transform="translate(' + dx + ',' + dy + ')"><rect x="-26" y="-18" width="52" height="36" rx="8" fill="#f4f8ff" stroke="#3c80ff" stroke-width="3"/>' +
      '<rect x="8" y="-8" width="20" height="16" rx="5" fill="#fff" stroke="#3c80ff" stroke-width="3"/></g>';
  }

  /* an arrow between two actors' rims (or two points), offset sideways so a request and its answer run side by side */
  function edgePoints(A, B, off, ra, rb) {
    var dx = B.x - A.x, dy = B.y - A.y, L = Math.hypot(dx, dy) || 1, ux = dx / L, uy = dy / L, nx = -uy, ny = ux;
    return [A.x + ux * ra + nx * off, A.y + uy * ra + ny * off, B.x - ux * rb + nx * off, B.y - uy * rb + ny * off];
  }
  function arrowSvg(ar, actors, id) {
    var A = actors[ar.from] || { x: ar.from[0], y: ar.from[1], kind: 'pt' }, B = actors[ar.to] || { x: ar.to[0], y: ar.to[1], kind: 'pt' };
    var rad = function (a) { return a.kind === 'pt' ? 0 : (a.kind === 'node' ? R.node : R.other) + 10; };
    var p = ar.path ? null : edgePoints(A, B, ar.off || 0, rad(A), rad(B));
    var col = ar.grey ? GREY : BLUE, dash = ar.style === 'dotted' ? '2 9' : ar.style === 'dashed' ? '12 9' : '';
    var d = ar.path || ('M' + p[0] + ' ' + p[1] + ' L' + p[2] + ' ' + p[3]);
    // the motion of the agentic layout (ledger.css, body.agent only): a glow under the arrow and a pill along it, both
    // hidden until light() marks the arrow as flowing; a dotted arrow (a result, a proof) carries a hollow pill
    var back = ar.style === 'dotted', dur = Math.max(1.2, Math.min(3, plen(d) / 160)).toFixed(2);
    /* glass: hairlines, a request dashed signal, a result or a proof dotted ice, a grey dash for what is not part of the
       checks; small heads kept, the ledger view's views being a sequence of requests and answers; the glow ice and the pill a filled bead */
    if (GL) {
      var gc = ar.grey ? IDLE_LINE : back ? ICE_LINE : BLUE, gd = back ? '0.1 9' : '9 8', gw = ar.grey ? 2.2 : back ? 4 : 2.6;
      var tg = '<g class="arrow' + (ar.grey ? ' grey' : '') + '" data-arrow="' + esc(id) + '">' +
        (ar.grey ? '' : '<path class="aglow" d="' + d + '" fill="none" stroke="' + ICE + '" stroke-width="20" stroke-opacity="0" stroke-linecap="round" filter="url(#ledgerv-blur)"/>') +
        '<path class="aline" d="' + d + '" fill="none" stroke="' + gc + '" stroke-width="' + gw + '" stroke-linecap="round" stroke-dasharray="' + gd + '" marker-end="url(#ledgerv-head' + (ar.grey ? '-g' : back ? '-i' : '') + ')"/>' +
        (ar.grey ? '' : '<g class="apill" display="none" aria-hidden="true"><rect x="-15" y="-7.5" width="30" height="15" rx="7.5" fill="' + (back ? ICE : 'url(#ledgerv-node)') + '"/>' +
          '<circle cx="6" r="3.2" fill="' + (back ? BLUE : '#fff') + '"/><animateMotion dur="' + dur + 's" repeatCount="indefinite" rotate="auto" path="' + d + '"/></g>');
      if (ar.label) {
        var gx, gy, ga = 0;
        if (ar.labelAt) { gx = ar.labelAt[0]; gy = ar.labelAt[1]; ga = ar.labelAt[2] || 0; }
        else {
          gx = (p[0] + p[2]) / 2; gy = (p[1] + p[3]) / 2;
          ga = Math.atan2(p[3] - p[1], p[2] - p[0]) * 180 / Math.PI;
          if (ga > 90 || ga < -90) ga += 180;
          var gs = ar.labelSide === 'below' ? 1 : -1, gr = ga * Math.PI / 180, go = z('arrow') * 0.72;
          gx += -Math.sin(gr) * go * gs; gy += Math.cos(gr) * go * gs;
          if (gs > 0) { gx += -Math.sin(gr) * 6; gy += Math.cos(gr) * 6; }
        }
        tg += '<text x="' + gx + '" y="' + gy + '" transform="rotate(' + ga.toFixed(1) + ' ' + gx + ' ' + gy + ')" text-anchor="middle" dominant-baseline="middle" font-family="' + SANS + '" font-size="' + z('arrow') + '" font-weight="500" fill="' + (ar.blueLabel ? BLUE_INK : L_SLATE) + '">' + esc(ar.label) + '</text>';
      }
      return tg + '</g>';
    }
    var t = '<g class="arrow' + (ar.grey ? ' grey' : '') + '" data-arrow="' + esc(id) + '">' +
      (ar.grey ? '' : '<path class="aglow" d="' + d + '" fill="none" stroke="' + BLUE + '" stroke-width="22" stroke-opacity="0" stroke-linecap="round" filter="url(#ledgerv-blur)"/>') +
      '<path class="aline" d="' + d + '" fill="none" stroke="' + col + '" stroke-width="' + (ar.grey ? 3.5 : 4.5) + '" stroke-linecap="round"' + (dash ? ' stroke-dasharray="' + dash + '"' : '') + ' marker-end="url(#ledgerv-head' + (ar.grey ? '-g' : '') + ')"/>' +
      (ar.grey ? '' : '<g class="apill" display="none" aria-hidden="true"><rect x="-15" y="-7.5" width="30" height="15" rx="7.5" fill="' + (back ? '#fff' : BLUE) + '" stroke="' + BLUE + '" stroke-width="3"' + (back ? ' stroke-dasharray="4 4"' : '') + '/>' +
        '<circle cx="6" r="3.2" fill="' + (back ? BLUE : '#fff') + '"/><animateMotion dur="' + dur + 's" repeatCount="indefinite" rotate="auto" path="' + d + '"/></g>');
    if (ar.label) {
      var lx, ly, ang = 0;
      if (ar.labelAt) { lx = ar.labelAt[0]; ly = ar.labelAt[1]; ang = ar.labelAt[2] || 0; }
      else {
        lx = (p[0] + p[2]) / 2; ly = (p[1] + p[3]) / 2;
        ang = Math.atan2(p[3] - p[1], p[2] - p[0]) * 180 / Math.PI;
        if (ang > 90 || ang < -90) ang += 180;
        var side = ar.labelSide === 'below' ? 1 : -1, rr = ang * Math.PI / 180;
        var off = z('arrow') * 0.72;
        lx += -Math.sin(rr) * off * side; ly += Math.cos(rr) * off * side;
        if (side > 0) { lx += -Math.sin(rr) * 6; ly += Math.cos(rr) * 6; }
      }
      t += '<text x="' + lx + '" y="' + ly + '" transform="rotate(' + ang.toFixed(1) + ' ' + lx + ' ' + ly + ')" text-anchor="middle" dominant-baseline="middle" font-family="Instrument Sans,sans-serif" font-size="' + z('arrow') + '" font-weight="500" fill="' + (ar.blueLabel ? BLUE_INK : '#475569') + '">' + esc(ar.label) + '</text>';
    }
    return t + '</g>';
  }

  function legendSvg(x, y, words, star, W) {
    words = words || ['Takes part in pre-validation', 'Not part of the checks', 'Request and data shared', 'Result and proofs returned'];
    var fs = z('legend'), step = fs + 14;
    var marks = ['<circle cx="12" cy="0" r="10" fill="' + BLUE + '"/>',
      '<circle cx="12" cy="0" r="10" fill="#eef1f5" stroke="' + GREY + '" stroke-width="2.5"/>',
      '<path d="M0 0 H30" stroke="' + BLUE + '" stroke-width="4" marker-end="url(#ledgerv-head)"/>',
      '<path d="M0 0 H30" stroke="' + BLUE + '" stroke-width="4" stroke-dasharray="2 7" stroke-linecap="round" marker-end="url(#ledgerv-head)"/>'];
    var label = function (tx, text) { return '<text x="' + tx + '" y="' + (fs * 0.33) + '" font-family="Instrument Sans,sans-serif" font-size="' + fs + '" fill="#334155">' + esc(text) + '</text>'; };
    var items = words.map(function (w, i) { return { svg: marks[i] + label(46, w), w: 46 + w.length * fs * 0.5 }; });
    if (star) items.push({ svg: tagSvg(38, 0, 'STAR') + label(48 + z('tag') * 2.6, star), w: 48 + z('tag') * 2.6 + star.length * fs * 0.5 });
    var head = GL ? '<text x="0" y="' + (W ? fs * 0.33 : 0) + '" font-family="' + SANS + '" font-size="' + z('legendHead') + '" font-weight="600" fill="' + L_SLATE + '">Legend</text>'
      : '<text x="0" y="' + (W ? fs * 0.33 : 0) + '" font-family="Space Mono,monospace" font-size="' + z('legendHead') + '" letter-spacing="2" fill="#475569">LEGEND</text>';
    var t = '<g class="legend" transform="translate(' + x + ',' + y + ')">' + head;
    if (!W) {
      items.forEach(function (it, i) { t += '<g transform="translate(0,' + (step + 4 + i * step) + ')">' + it.svg + '</g>'; });
      return t + '</g>';
    }
    // the strip: the head, then the items left to right, a new row when the next one would pass W
    var hx = Math.round(z('legendHead') * 0.62 * 6 + 12 + 30), cx = hx, row = 0;
    items.forEach(function (it) {
      if (cx > hx && cx + it.w > W) { row += 1; cx = hx; }
      t += '<g transform="translate(' + Math.round(cx) + ',' + row * (fs + 18) + ')">' + it.svg + '</g>';
      cx += it.w + 40;
    });
    return t + '</g>';
  }

  /* the opened « Smart Contract »: the ledger view's box, at the size of what it holds, one lane per ledger, one chip per contract */
  function panelSvg(P) {
    var bottom = P.y + P.h;
    (P.lanes || []).forEach(function (L) { (L.chips || []).forEach(function (c) { bottom = Math.max(bottom, c.y + chipH(c) + 16); }); });
    var title = P.title || 'Smart Contract';
    /* glass: the opened Smart Contract as a glass panel, its title at 600 and its line in secondary type in its own case,
       each ledger's name in sentence case over a hairline */
    if (GL) {
      var tg = '<g class="panel">' + gpanel(P.x, P.y, P.w, bottom - P.y) +
        '<text x="' + (P.x + 24) + '" y="' + (P.y + 42) + '" font-family="' + SANS + '" font-size="' + z('title') + '" font-weight="600" fill="' + L_INK + '">' + esc(title) + '</text>' +
        '<text x="' + (P.x + 24 + Math.round(title.length * z('title') * 0.53) + 16) + '" y="' + (P.y + 42) + '" font-family="' + SANS + '" font-size="' + z('viewSub') + '" font-weight="500" fill="' + L_SLATE + '">' + esc(P.sub || 'opened: the contracts on chain, live') + '</text>';
      (P.lanes || []).forEach(function (L) {
        tg += '<text x="' + (P.x + 24) + '" y="' + (L.y + 4) + '" font-family="' + face(L.label) + '" font-size="' + z('lane') + '" font-weight="' + (isCode(L.label) ? 700 : 600) + '" fill="' + L_INK + '">' + esc(L.label) + '</text>' +
          '<path d="M' + (P.x + 24) + ' ' + (L.y + 14) + ' H' + (P.x + P.w - 24) + '" stroke="' + L_INK + '" stroke-opacity=".08" stroke-width="1.5"/>';
        (L.chips || []).forEach(function (c) { tg += chipSvg(c); });
      });
      return tg + '</g>';
    }
    var t = '<g class="panel">' +
      '<rect x="' + P.x + '" y="' + P.y + '" width="' + P.w + '" height="' + (bottom - P.y) + '" rx="14" fill="#fbfcff" stroke="' + BLUE + '" stroke-width="3"/>' +
      '<text x="' + (P.x + 22) + '" y="' + (P.y + 40) + '" font-family="Instrument Sans,sans-serif" font-size="' + z('title') + '" font-weight="700" fill="' + INK + '">' + esc(title) + '</text>' +
      '<text x="' + (P.x + 22 + Math.round(title.length * z('title') * 0.55) + 22) + '" y="' + (P.y + 39) + '" font-family="Space Mono,monospace" font-size="' + z('viewSub') + '" letter-spacing="1.2" fill="#475569">' + esc((P.sub || 'opened: the contracts on chain, live').toUpperCase()) + '</text>';
    (P.lanes || []).forEach(function (L) {
      t += '<text x="' + (P.x + 22) + '" y="' + (L.y + 4) + '" font-family="Space Mono,monospace" font-size="' + z('lane') + '" font-weight="700" letter-spacing="1.2" fill="' + INK + '">' + esc(L.label.toUpperCase()) + '</text>' +
        '<path d="M' + (P.x + 22) + ' ' + (L.y + 14) + ' H' + (P.x + P.w - 22) + '" stroke="#e2e8f0" stroke-width="2"/>';
      (L.chips || []).forEach(function (c) { t += chipSvg(c); });
    });
    return t + '</g>';
  }
  /* a chip grows with its lines: name, then call, then note (and the seals' row) */
  function chipLines(c) { return [c.name, c.call, c.note].filter(Boolean).length; }
  function chipLH() { return z('chipCall') + 13; }
  function chipText(c) { return 12 + z('chipName') + (chipLines(c) - 1) * chipLH(); } // the last line's baseline, from the top
  function chipH(c) { return Math.max(c.h, chipText(c) + (c.seals ? 16 + 38 + 6 + z('seal') + 12 : 14)); }
  /* a contract in the glass look: a flat glass inset with a navy hairline and, under it, its ice glow that light() shows when
     a transaction of the run lands on it; its name and call in the code face when they are code, else in sans; its seals
     as small discs with their codes */
  function chipGlass(c) {
    var h = chipH(c), lh = chipLH();
    var t = '<g class="chip" data-chip="' + esc(c.id) + '">' +
      '<rect class="cglow" x="' + (c.x + 8) + '" y="' + (c.y + 10) + '" width="' + (c.w - 16) + '" height="' + (h - 16) + '" rx="16" fill="' + ICE + '" opacity="0" filter="url(#ledgerv-blur)"/>' +
      '<rect class="cbox" x="' + c.x + '" y="' + c.y + '" width="' + c.w + '" height="' + h + '" rx="16" fill="#fff" fill-opacity=".8" stroke="' + L_INK + '" stroke-opacity=".09" stroke-width="1" vector-effect="non-scaling-stroke"/>';
    if (c.num) t += '<g transform="translate(' + (c.x + 26) + ',' + (c.y + 30) + ')"><circle class="cnum" r="17" fill="#fff" stroke="' + L_INK + '" stroke-opacity=".24" stroke-width="1.2" vector-effect="non-scaling-stroke"/>' +
      '<text class="cnumt" y="' + Math.round(z('chipName') * 0.3) + '" text-anchor="middle" font-family="' + SANS + '" font-weight="600" font-size="' + Math.round(z('chipName') * 0.85) + '" fill="' + BLUE_INK + '">' + esc(c.num) + '</text></g>';
    var x0 = c.x + (c.num ? 54 : c.indent || 18), y = c.y + 12 + z('chipName');
    t += '<text x="' + x0 + '" y="' + y + '" font-family="' + face(c.name) + '" font-size="' + z('chipName') + '" font-weight="' + (isCode(c.name) ? 700 : 600) + '" fill="' + L_INK + '">' + esc(c.name) + '</text>';
    if (c.call) { y += lh; t += '<text x="' + x0 + '" y="' + y + '" font-family="' + face(c.call) + '" font-size="' + z('chipCall') + '" font-weight="' + (isCode(c.call) ? 400 : 500) + '" fill="' + L_SLATE + '">' + esc(c.call) + '</text>'; }
    if (c.note) { y += lh; t += '<text class="cnote" data-note="' + esc(c.note) + '" x="' + x0 + '" y="' + y + '" font-family="' + SANS + '" font-size="' + z('chipNote') + '" fill="' + L_SLATE + '">' + esc(c.note) + '</text>'; }
    if (c.tag) t += tagSvg(c.x + c.w - 16 - (11 + String(c.tag).length * z('tag') * 0.31), c.y + h - 24, c.tag);
    var hr = c.hashAt === 'right';
    t += '<g class="chash" data-x="' + (hr ? c.x + c.w - 16 : x0) + '" data-y="' + (hr ? y : c.y + h - 14) + '" data-anchor="' + (hr ? 'end' : 'start') + '"></g>';
    if (c.seals) {
      var longest = Math.max.apply(null, c.seals.map(function (s) { return String(s).length; }));
      var edge = Math.max(34, 14 + longest * z('seal') * 0.31), step = Math.max(78, z('seal') * 0.62 * Math.max(6, longest) + 12);
      c.seals.forEach(function (s, k) {
        var sx = c.x + c.w - edge - (c.seals.length - 1 - k) * step, sy = c.y + chipText(c) + 16 + 19;
        t += '<g class="seal" data-seal="' + esc(s) + '" transform="translate(' + sx + ',' + sy + ')"><circle r="14" fill="#fff" stroke="' + L_INK + '" stroke-opacity=".24" stroke-width="1.2" vector-effect="non-scaling-stroke"/>' +
          '<text y="' + (24 + z('seal')) + '" text-anchor="middle" font-family="' + face(s) + '" font-size="' + z('seal') + '" fill="' + L_SLATE + '">' + esc(s) + '</text>' +
          '<path class="tick" d="M-5.5 0 L-1.5 4 L6 -4" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" opacity="0"/>' +
          '<path class="cross" d="M-4.5 -4.5 L4.5 4.5 M4.5 -4.5 L-4.5 4.5" stroke="#fff" stroke-width="2.6" stroke-linecap="round" opacity="0"/></g>';
      });
    }
    return t + '</g>';
  }
  function chipSvg(c) {
    if (GL) return chipGlass(c);
    var h = chipH(c), lh = chipLH();
    var t = '<g class="chip" data-chip="' + esc(c.id) + '">' +
      '<rect class="cbox" x="' + c.x + '" y="' + c.y + '" width="' + c.w + '" height="' + h + '" rx="10" fill="#fff" stroke="#cbd5e1" stroke-width="2.5"/>';
    if (c.num) t += '<g transform="translate(' + (c.x + 26) + ',' + (c.y + 30) + ')"><circle class="cnum" r="19" fill="#e2e8f0"/><text class="cnumt" y="9" text-anchor="middle" font-family="Space Mono,monospace" font-weight="700" font-size="' + z('chipName') + '" fill="' + SLATE + '">' + esc(c.num) + '</text></g>';
    var x0 = c.x + (c.num ? 54 : c.indent || 16), y = c.y + 12 + z('chipName');
    t += '<text x="' + x0 + '" y="' + y + '" font-family="Space Mono,monospace" font-size="' + z('chipName') + '" font-weight="700" fill="' + INK + '">' + esc(c.name) + '</text>';
    if (c.call) { y += lh; t += '<text x="' + x0 + '" y="' + y + '" font-family="Space Mono,monospace" font-size="' + z('chipCall') + '" fill="' + SLATE + '">' + esc(c.call) + '</text>'; }
    if (c.note) { y += lh; t += '<text class="cnote" data-note="' + esc(c.note) + '" x="' + x0 + '" y="' + y + '" font-family="Instrument Sans,sans-serif" font-size="' + z('chipNote') + '" fill="#475569">' + esc(c.note) + '</text>'; }
    if (c.tag) t += tagSvg(c.x + c.w - 16 - (11 + String(c.tag).length * z('tag') * 0.31), c.y + h - 24, c.tag);
    // the latest transaction on this contract, linked to its explorer (light() writes it from L.hashes): at the chip's foot,
    // or with hashAt 'right' at the right end of its last line
    var hr = c.hashAt === 'right';
    t += '<g class="chash" data-x="' + (hr ? c.x + c.w - 16 : x0) + '" data-y="' + (hr ? y : c.y + h - 14) + '" data-anchor="' + (hr ? 'end' : 'start') + '"></g>';
    if (c.seals) {
      var longest = Math.max.apply(null, c.seals.map(function (s) { return String(s).length; }));
      var edge = Math.max(34, 14 + longest * z('seal') * 0.31), step = Math.max(78, z('seal') * 0.62 * Math.max(6, longest) + 12);
      c.seals.forEach(function (s, k) {
        var sx = c.x + c.w - edge - (c.seals.length - 1 - k) * step, sy = c.y + chipText(c) + 16 + 19;
        t += '<g class="seal" data-seal="' + esc(s) + '" transform="translate(' + sx + ',' + sy + ')"><circle r="19" fill="#f1f5f9" stroke="' + GREY + '" stroke-width="2.5"/>' +
          '<text y="' + (24 + z('seal')) + '" text-anchor="middle" font-family="Space Mono,monospace" font-size="' + z('seal') + '" fill="#475569">' + esc(s) + '</text>' +
          '<path class="tick" d="M-7 0 L-2 5 L8 -5" fill="none" stroke="#fff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" opacity="0"/>' +
          '<path class="cross" d="M-6 -6 L6 6 M6 -6 L-6 6" stroke="#fff" stroke-width="3.2" stroke-linecap="round" opacity="0"/></g>';
      });
    }
    return t + '</g>';
  }

  /* the band in the glass look: a glass panel, its title at 600 and its line in its own case; the step reached at 600 and
     its count in sans; one small disc per step on a hairline track, hollow until light() fills it, its label in sans. Same
     places as the ledger view's band (the stagger and the right edge kept), so the pins over it stay where they were. */
  function bandGlass(B, steps) {
    var title = B.title || 'Pre-validation';
    var t = '<g class="band">' + gpanel(B.x, B.y, B.w, B.h) +
      '<text x="' + (B.x + 24) + '" y="' + (B.y + 42) + '" font-family="' + SANS + '" font-size="' + z('title') + '" font-weight="600" fill="' + L_INK + '">' + esc(title) + '</text>' +
      '<text x="' + (B.x + 24 + Math.round(title.length * z('title') * 0.53) + 16) + '" y="' + (B.y + 42) + '" font-family="' + SANS + '" font-size="' + z('viewSub') + '" font-weight="500" fill="' + L_SLATE + '">' + esc(B.sub || 'the ledger view’s steps, lit by the nodes’ events') + '</text>' +
      '<text class="bandstep" data-idle="' + esc(B.idle || 'Waiting for a request') + '" x="' + (B.x + 24) + '" y="' + (B.y + 54 + z('step')) + '" font-family="' + SANS + '" font-size="' + z('step') + '" font-weight="600" fill="' + L_SLATE + '">' + esc(B.idle || 'Waiting for a request') + '</text>' +
      '<text class="bandnum" x="' + (B.x + B.w - 24) + '" y="' + (B.y + 54 + z('step')) + '" text-anchor="end" font-family="' + SANS + '" font-size="' + z('stepNum') + '" font-weight="500" fill="' + L_SLATE + '" style="font-variant-numeric:tabular-nums"></text>';
    var label = function (s) { return s.short || s.id.replace(/^step_/, '').replace(/^repo_/, ''); };
    var wide = function (s) { return label(s).length * z('dot') * 0.6; };
    var n = steps.length, base = (B.w - 44) / Math.max(1, n), past = n ? Math.max(0, wide(steps[n - 1]) / 2 - base / 2 + 4) : 0;
    var gap = (B.w - 44 - past) / Math.max(1, n), tagged = steps.some(function (s) { return s.tag; });
    var stagger = steps.some(function (s, i) { return i > 0 && (wide(s) + wide(steps[i - 1])) / 2 + 10 > gap; });
    var row2 = stagger ? Math.round(z('dot') * 1.5 + 4) : 0;
    var cy0 = B.y + B.h - (tagged ? 50 + z('dot') + z('tag') : 40 + z('dot')) - row2;
    if (n > 1) t += '<path d="M' + (B.x + 22 + gap * 0.5) + ' ' + cy0 + ' H' + (B.x + 22 + gap * (n - 0.5)) + '" stroke="' + L_INK + '" stroke-opacity=".1" stroke-width="2"/>';
    steps.forEach(function (s, i) {
      var cx = B.x + 22 + gap * (i + 0.5), dy = i % 2 ? row2 : 0;
      var over = cx + wide(s) / 2 - (B.x + B.w - 4), lx = over > 0 ? Math.round(B.x + B.w - 4 - cx) : 0;
      t += '<g class="sdot" data-step="' + esc(s.id) + '" transform="translate(' + cx + ',' + cy0 + ')"><circle r="12" fill="#fff" stroke="' + L_INK + '" stroke-opacity=".24" stroke-width="1.2" vector-effect="non-scaling-stroke"/>' +
        '<text x="' + lx + '" y="' + (20 + z('dot') + dy) + '" text-anchor="' + (over > 0 ? 'end' : 'middle') + '" font-family="' + SANS + '" font-size="' + z('dot') + '" font-weight="500" fill="' + L_SLATE + '">' + esc(label(s)) + '</text>' + (s.tag ? tagSvg(0, 34 + z('dot') + z('tag') / 2 + dy, s.tag) : '') + '</g>';
    });
    return t + '</g>';
  }
  /* the Pre-validation band, where the Settlement view keeps its panel: the ledger view's step reached, and one dot per step */
  function bandSvg(B, steps) {
    if (GL) return bandGlass(B, steps);
    var t = '<g class="band"><rect x="' + B.x + '" y="' + B.y + '" width="' + B.w + '" height="' + B.h + '" rx="14" fill="#fbfcff" stroke="#dbe2ec" stroke-width="2"/>' +
      '<text x="' + (B.x + 22) + '" y="' + (B.y + 40) + '" font-family="Instrument Sans,sans-serif" font-size="' + z('title') + '" font-weight="700" fill="' + INK + '">' + esc(B.title || 'Pre-validation') + '</text>' +
      '<text x="' + (B.x + 22 + Math.round((B.title || 'Pre-validation').length * z('title') * 0.55) + 22) + '" y="' + (B.y + 39) + '" font-family="Space Mono,monospace" font-size="' + z('viewSub') + '" letter-spacing="1.2" fill="#475569">' + esc((B.sub || 'the ledger view’s steps, lit by the nodes’ events').toUpperCase()) + '</text>' +
      '<text class="bandstep" data-idle="' + esc(B.idle || 'Waiting for a request') + '" x="' + (B.x + 22) + '" y="' + (B.y + 52 + z('step')) + '" font-family="Instrument Sans,sans-serif" font-size="' + z('step') + '" font-weight="600" fill="' + GREY_INK + '">' + esc(B.idle || 'Waiting for a request') + '</text>' +
      '<text class="bandnum" x="' + (B.x + B.w - 22) + '" y="' + (B.y + 52 + z('step')) + '" text-anchor="end" font-family="Space Mono,monospace" font-size="' + z('stepNum') + '" fill="' + GREY_INK + '"></text>';
    var label = function (s) { return s.short || s.id.replace(/^step_/, '').replace(/^repo_/, ''); };
    var wide = function (s) { return label(s).length * z('dot') * 0.6; };
    // the dots tighten when the last step's label would pass the band's edge (the repo's « liquidated », 2026-11-24)
    var n = steps.length, base = (B.w - 44) / Math.max(1, n), past = n ? Math.max(0, wide(steps[n - 1]) / 2 - base / 2 + 4) : 0;
    var gap = (B.w - 44 - past) / Math.max(1, n), tagged = steps.some(function (s) { return s.tag; });
    var stagger = steps.some(function (s, i) { return i > 0 && (wide(s) + wide(steps[i - 1])) / 2 + 10 > gap; });
    var row2 = stagger ? Math.round(z('dot') * 1.5 + 4) : 0;
    steps.forEach(function (s, i) {
      var cx = B.x + 22 + gap * (i + 0.5), cy = B.y + B.h - (tagged ? 50 + z('dot') + z('tag') : 40 + z('dot')) - row2, dy = i % 2 ? row2 : 0;
      // a label kept inside its band: the last ones end at its right edge (the repo steps' long words, 2026-11-24)
      var over = cx + wide(s) / 2 - (B.x + B.w - 4), lx = over > 0 ? Math.round(B.x + B.w - 4 - cx) : 0;
      t += '<g class="sdot" data-step="' + esc(s.id) + '" transform="translate(' + cx + ',' + cy + ')"><circle r="15" fill="#eef1f5" stroke="' + GREY + '" stroke-width="2"/>' +
        '<text x="' + lx + '" y="' + (20 + z('dot') + dy) + '" text-anchor="' + (over > 0 ? 'end' : 'middle') + '" font-family="Space Mono,monospace" font-size="' + z('dot') + '" fill="#475569">' + esc(label(s)) + '</text>' + (s.tag ? tagSvg(0, 34 + z('dot') + z('tag') / 2 + dy, s.tag) : '') + '</g>';
    });
    return t + '</g>';
  }

  /* build: one svg per view (and per variant when the case has several), sharing the defs */
  function build(stage, spec) {
    var S = { spec: spec, layers: {}, view: 'pre', variant: (spec.variants || [{ id: 'main' }])[0].id };
    K = +spec.type > 0 ? +spec.type : 1;
    LG = +spec.labelGap > 0 ? +spec.labelGap : 10;
    GL = S.glass = !!spec.stage; // the compact views at the platform's frame take the glass look
    var SW = spec.stage ? spec.stage[0] : 1920, SH = spec.stage ? spec.stage[1] : 1080;
    var svg = svgEl('svg', { class: 'ledgerv' + (GL ? ' glass' : ''), width: SW, height: SH, viewBox: '0 0 ' + SW + ' ' + SH });
    svg.style.position = 'absolute'; svg.style.left = '0'; svg.style.top = '0';
    // glass: the discs' and the panels' materials, and the heads of a dotted (ice) and a grey line
    var glassDefs = !GL ? '' : '<linearGradient id="ledgerv-disc" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#e6f0ff"/></linearGradient>' +
      '<linearGradient id="ledgerv-node" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#6b97ff"/><stop offset=".6" stop-color="' + BLUE + '"/><stop offset="1" stop-color="#2150d8"/></linearGradient>' +
      '<linearGradient id="ledgerv-nodehl" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".5"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>' +
      '<filter id="ledgerv-panel" x="-6%" y="-8%" width="112%" height="130%"><feDropShadow dx="0" dy="14" stdDeviation="18" flood-color="#143c78" flood-opacity=".09"/></filter>' +
      '<filter id="ledgerv-soft" x="-50%" y="-50%" width="200%" height="220%"><feDropShadow dx="0" dy="8" stdDeviation="8" flood-color="#14407a" flood-opacity=".15"/></filter>' +
      '<marker id="ledgerv-head-i" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="3.4" markerHeight="3.4" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 Z" fill="' + ICE_LINE + '"/></marker>';
    svg.innerHTML = '<defs>' + glassDefs + '<marker id="ledgerv-head" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 Z" fill="' + BLUE + '"/></marker>' +
      '<marker id="ledgerv-head-g" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 Z" fill="' + GREY + '"/></marker>' +
      // a flowing arrow's head at its resting size on a thicker line (ledger.css), and its glow's blur in the stage's units
      '<marker id="ledgerv-head-h" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="3.5" markerHeight="3.5" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 Z" fill="' + BLUE + '"/></marker>' +
      '<filter id="ledgerv-blur" filterUnits="userSpaceOnUse" x="-40" y="-40" width="' + (SW + 80) + '" height="' + (SH + 80) + '"><feGaussianBlur stdDeviation="7"/></filter></defs>';
    stage.appendChild(svg);
    (spec.variants || [{ id: 'main', pre: spec.pre, settle: spec.settle }]).forEach(function (v) {
      ['pre', 'settle'].forEach(function (view) {
        var V = v[view];
        if (!V) return;
        var actors = {};
        V.actors.forEach(function (a) { actors[a.id] = a; });
        var g = svgEl('g', { class: 'layer', 'data-view': view, 'data-variant': v.id }, svg);
        var html = '';
        if (V.band) html += bandSvg(V.band, V.steps || []);
        if (V.panel) html += panelSvg(V.panel);
        (V.arrows || []).forEach(function (ar, i) { html += arrowSvg(ar, actors, ar.id || ('a' + i)); });
        V.actors.forEach(function (a) { html += actorSvg(a); });
        if (V.notes) V.notes.forEach(function (n) { html += '<text x="' + n.x + '" y="' + n.y + '"' + (n.anchor ? ' text-anchor="' + n.anchor + '"' : '') + ' font-family="Instrument Sans,sans-serif" font-style="italic" font-size="' + (n.size ? Math.max(n.size, z('note')) : z('note')) + '" fill="#475569">' + esc(n.text) + '</text>'; });
        if (V.legend !== false) html += legendSvg(V.legendAt ? V.legendAt[0] : 40, V.legendAt ? V.legendAt[1] : 862, V.legendWords, V.star, V.legendW);
        g.innerHTML = html;
        S.layers[v.id + ':' + view] = g;
      });
    });
    setView(S, 'pre');
    return S;
  }
  function setView(S, view) { S.view = view; show(S); }
  function setVariant(S, variant) { S.variant = variant; show(S); }
  function show(S) {
    for (var k in S.layers) S.layers[k].style.display = k === S.variant + ':' + S.view ? '' : 'none';
  }
  function layer(S) { return S.layers[S.variant + ':' + S.view]; }

  /* light: L = { actors: {id: 'idle'|'running'|'done'}, arrows: {id: bool}, chips: {id: 'idle'|'running'|'done'|'refused'},
     notes: {chip id: text} (the proof verifications a receipt carries, or the policy that refused it; the drawn note otherwise),
     seals: {code: 'ok'|'ko'|null}, step: {label, num, done: [ids], at: id} } applied to every layer that has the element */
  function light(S, L) {
    var G = !!S.glass; // the glass look's states (a fill and a hairline, never a coloured stroke on a box)
    for (var k in S.layers) {
      var g = S.layers[k];
      g.querySelectorAll('.actor').forEach(function (a) {
        var st = (L.actors || {})[a.getAttribute('data-actor')] || 'idle';
        a.querySelector('.halo').setAttribute('opacity', st === 'running' ? '.22' : st === 'done' ? '.1' : '0');
        a.classList.toggle('running', st === 'running');
      });
      g.querySelectorAll('.arrow').forEach(function (a) {
        var on = (L.arrows || {})[a.getAttribute('data-arrow')];
        a.style.opacity = on === false ? '.28' : '1';
        a.classList.toggle('flow', on === 'flow');
      });
      g.querySelectorAll('.chip').forEach(function (c) {
        var st = (L.chips || {})[c.getAttribute('data-chip')] || 'idle';
        var box = c.querySelector('.cbox'), num = c.querySelector('.cnum');
        var numt = c.querySelector('.cnumt');
        if (G) {
          // lit (running or done): the ice edge and the glow under the card; refused: a red hairline; idle: the navy hairline
          var lit = st === 'running' || st === 'done';
          box.setAttribute('stroke', st === 'refused' ? L_RED : lit ? ICE : L_INK);
          box.setAttribute('stroke-opacity', st === 'refused' ? '.6' : lit ? '.95' : '.09');
          box.setAttribute('fill', st === 'refused' ? '#fff6f6' : '#fff');
          box.setAttribute('fill-opacity', lit ? '.94' : '.8');
          var glow = c.querySelector('.cglow');
          if (glow) glow.setAttribute('opacity', st === 'running' ? '.75' : st === 'done' ? '.5' : '0');
          if (num) { num.setAttribute('fill', st === 'refused' ? L_RED : st === 'idle' ? '#fff' : BLUE); num.setAttribute('stroke-opacity', st === 'idle' ? '.24' : '0'); }
          if (numt) numt.setAttribute('fill', st === 'idle' ? BLUE_INK : '#fff');
        } else {
        box.setAttribute('stroke', st === 'refused' ? RED : st === 'idle' ? '#cbd5e1' : BLUE);
        box.setAttribute('fill', st === 'running' ? '#eef3ff' : st === 'refused' ? '#fff1f1' : '#fff');
        if (num) num.setAttribute('fill', st === 'refused' ? RED : st === 'idle' ? '#e2e8f0' : BLUE);
        if (numt) numt.setAttribute('fill', st === 'idle' ? SLATE : '#fff');
        }
        c.classList.toggle('running', st === 'running');
        var note = c.querySelector('.cnote'), said = (L.notes || {})[c.getAttribute('data-chip')];
        if (note) { note.textContent = said || note.getAttribute('data-note'); note.setAttribute('fill', said ? (st === 'refused' ? '#c2262c' : BLUE_INK) : '#475569'); }
      });
      g.querySelectorAll('.seal').forEach(function (s) {
        var st = (L.seals || {})[s.getAttribute('data-seal')];
        var c = s.querySelector('circle');
        if (G) {
          // glass: hollow on a hairline while it waits, filled signal verified, filled red failed
          c.setAttribute('fill', st === 'ok' ? BLUE : st === 'ko' ? L_RED : '#fff');
          c.setAttribute('stroke-opacity', st === 'ok' || st === 'ko' ? '0' : '.24');
        } else {
        c.setAttribute('fill', st === 'ok' ? BLUE : st === 'ko' ? RED : '#f1f5f9');
        c.setAttribute('stroke', st === 'ok' ? BLUE : st === 'ko' ? RED : GREY);
        }
        s.querySelector('.tick').setAttribute('opacity', st === 'ok' ? '1' : '0');
        s.querySelector('.cross').setAttribute('opacity', st === 'ko' ? '1' : '0');
      });
      // the latest transaction of each chip and the net changes of each actor, when the map gives them (the compact views)
      if (L.hashes) g.querySelectorAll('.chash').forEach(function (h) {
        var c = h.closest('.chip'), x = (L.hashes || {})[c ? c.getAttribute('data-chip') : ''];
        var t = x ? '<title>' + esc((x.label || 'transaction') + ' ' + x.hash) + '</title><text x="' + h.getAttribute('data-x') + '" y="' + h.getAttribute('data-y') +
          '" text-anchor="' + (h.getAttribute('data-anchor') || 'start') + '" font-family="Space Mono,monospace" font-size="' + x.size + '" fill="' + (x.refused ? '#c2262c' : BLUE_INK) + '">' + esc(x.text) + '</text>' : '';
        h.innerHTML = x && x.url ? '<a href="' + esc(x.url) + '" target="_blank" rel="noopener" class="ltx">' + t + '</a>' : t;
      });
      if (L.moves) g.querySelectorAll('.amoves').forEach(function (m) {
        var a = m.closest('.actor'), list = g.getAttribute('data-view') === 'settle' ? (L.moves[a ? a.getAttribute('data-actor') : ''] || []) : [];
        m.innerHTML = list.map(function (x, k) {
          return '<text class="ldelta" x="' + m.getAttribute('data-x') + '" y="' + (+m.getAttribute('data-y') + (k + 1) * (x.size + 12)) + '" text-anchor="' + m.getAttribute('data-anchor') +
            '" font-family="' + (G ? SANS + '" font-weight="600" style="font-variant-numeric:tabular-nums' : 'Space Mono,monospace" font-weight="700') + '" font-size="' + x.size + '" fill="' + (x.up ? (G ? SETTLED : BLUE_INK) : (G ? L_INK : INK)) + '">' + esc(x.text) + '</text>';
        }).join('');
      });
      var bs = g.querySelector('.bandstep');
      if (bs && L.step) {
        bs.textContent = L.step.label || bs.getAttribute('data-idle') || 'Waiting for a request';
        bs.setAttribute('fill', L.step.label ? (L.step.refused ? '#c2262c' : G ? L_INK : INK) : G ? L_SLATE : GREY_INK);
        g.querySelector('.bandnum').textContent = L.step.num || '';
        var done = new Set(L.step.done || []);
        g.querySelectorAll('.sdot').forEach(function (d) {
          var id = d.getAttribute('data-step'), c = d.querySelector('circle');
          var on = done.has(id), at = L.step.at === id;
          if (G) {
            // glass: done filled signal, the step reached a pale signal disc on a signal hairline, the rest hollow
            c.setAttribute('fill', on ? BLUE : at ? '#e3ecff' : '#fff');
            c.setAttribute('stroke', at ? BLUE : L_INK);
            c.setAttribute('stroke-opacity', on ? '0' : at ? '1' : '.24');
          } else {
          c.setAttribute('fill', on ? BLUE : at ? '#dbe8ff' : '#eef1f5');
          c.setAttribute('stroke', on || at ? BLUE : GREY);
          }
        });
      }
    }
  }


  /* ---------- the ledger view (aiko-academy docs/agentic-demo, owner 2026-11-23: « redesign in the manner of UOB and
     Kinexys »; design/DIRECTION.md section 5, approved shots c and d): one lane per ledger holding its contract chips, one row
     of actors under it, the launch pins on the drawing, each chip with its latest hash, the net change under each actor.
     the ledger view's grammar kept: blue only for what runs checks or just landed, grey for the rest, two views, a legend strip. A map
     opts in with spec.ledger and the layout the platform asks for; no other map draws it. Pure: a string, no DOM.
     The look of the UI refresh (PC-pc docs/maps-refresh-2026-11/SPEC-maps.md, the prototype the owner approved on
     2026-11-27): the ledgers as glass panels, the contracts as flat glass insets lit by an ice edge and glow, the checks as
     small discs, the parties as glass discs with contact shadows and the evaluating service as the one bold 3D disc, the
     connectors as hairlines (requests dashed signal, attestations dotted ice) and the cross-ledger message as a beam. No
     coloured edge of 2 px or more, no outlined badge, no monospace but the hashes. ---------- */
  var L_INK = '#0d2347', L_SLATE = '#46546b', L_STEEL = '#9aa5b5', L_RULE = '#cdd4df', L_RED = '#d93a40', L_RED_INK = '#c2262c';
  var ICE = '#8fe3ff', SETTLED = '#12805c', L_MUTE = '#5f6c80', IDLE_LINE = '#9aa5b5', ICE_LINE = '#8fe3ff';
  /* a text of the drawing; o.n sets tabular figures (amounts, LTV); the attributes keep their order (ledger-view.test.mjs) */
  function lt(x, y, s, o) {
    o = o || {};
    return '<text x="' + x + '" y="' + y + '"' + (o.a ? ' text-anchor="' + o.a + '"' : '') + ' font-family="' + (o.m ? 'Space Mono,monospace' : 'Instrument Sans,sans-serif') +
      '" font-weight="' + (o.w || (o.m ? 400 : 500)) + '" font-size="' + (o.s || 18.5) + '" fill="' + (o.c || L_INK) + '"' + (o.cls ? ' class="' + o.cls + '"' : '') +
      (o.n ? ' style="font-variant-numeric:tabular-nums"' : '') +
      // o.halo: a stroke of the sky's colour painted under the letters, so a line that ends on a word leaves it legible
      (o.halo ? ' stroke="#f4f8fe" stroke-width="6" stroke-linejoin="round" paint-order="stroke"' : '') + '>' + esc(s) + '</text>';
  }
  /* a ledger's heading: its name in sentence case at 600, and the leg it carries (lane.leg) in secondary type */
  function lhead(x, y, title, leg) {
    return '<text x="' + x + '" y="' + y + '" font-family="Instrument Sans,sans-serif" font-weight="600" font-size="20" fill="' + L_INK + '">' + esc(title) +
      (leg ? '<tspan dx="10" font-weight="500" font-size="17.5" fill="' + L_SLATE + '">' + esc(leg) + '</tspan>' : '') + '</text>';
  }
  /* a glass panel (SPEC-training 5.2 in SVG: no backdrop blur, so a white at .66 over the sky, a 1 px ice hairline and a soft
     shadow); a hairline stays 1 px whatever the drawing's scale */
  function lpanel(x, y, w, h) {
    return '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" rx="18" fill="#fff" fill-opacity=".66" stroke="' + ICE + '" stroke-opacity=".5" stroke-width="1" vector-effect="non-scaling-stroke" filter="url(#lpanel)"/>';
  }
  function lshort(h) { return h.slice(0, 6) + '…' + h.slice(-4); }
  /* an integer amount as the screens write it: two decimals, four under one unit, signed; the sign of a loss is a minus */
  function lamount(raw, dec) {
    var v = BigInt(raw), neg = v < 0n; if (neg) v = -v;
    var unit = 10n ** BigInt(dec), places = v < unit ? 4 : 2, scale = 10n ** BigInt(places);
    var n = (v * scale * 2n + unit) / (unit * 2n), w = (n / scale).toString(), f = (n % scale).toString();
    while (f.length < places) f = '0' + f;
    return (neg ? '−' : '+') + w.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + '.' + f;
  }
  /* a connector as a hairline (SPEC-maps 2): a request or a transfer dashed, in signal blue once it moved and grey while it
     waits; an attestation or a proof coming back (back) dotted ice; a refusal red. The edge a running step moves (hot) is lit:
     a soft ice glow, the line solid (dotted ice for a proof coming back) and the pill that travels it. The old dash
     argument is read only for a request drawn solid at rest (dash 'none'), which is now dashed like the others. */
  function larrow(d, on, dash, red, hot, back) {
    if (hot) return lglow(d) + '<path class="larr lhot" d="' + d + '" fill="none" stroke="' + (back ? ICE : BLUE) + '" stroke-width="' + (back ? 3.4 : 2.6) +
      '" stroke-linecap="round" stroke-dasharray="' + (back ? '0.1 6.5' : 'none') + '"/>' + lpill(d, back || hot === 'back');
    if (back && !red) return '<path class="larr" d="' + d + '" fill="none" stroke="' + (on ? ICE : IDLE_LINE) + '" stroke-width="' + (on ? 3 : 2.2) + '" stroke-linecap="round" stroke-dasharray="0.1 6.5"/>';
    return '<path class="larr" d="' + d + '" fill="none" stroke="' + (red ? L_RED : on ? BLUE : IDLE_LINE) + '"' + (on || red ? '' : ' stroke-opacity=".85"') + ' stroke-width="' + (red ? 2 : on ? 1.8 : 1.5) +
      '" stroke-linecap="round" stroke-dasharray="5 6"/>';
  }
  /* the cross-ledger message (a link with beam: the corridor's LayerZero message): a grey dashed hairline while it waits,
     then the beam of the film, a blue gradient over a soft ice glow; the gradient and the glow are in user space, or a
     straight leg of no height would draw nothing */
  function lbeam(d, lit, hot, k) {
    if (!lit && !hot) return larrow(d, false);
    var n = (String(d).match(/-?\d+(\.\d+)?/g) || ['0', '0', '1', '0']).map(Number), id = 'lbeam' + k;
    return '<linearGradient id="' + id + '" gradientUnits="userSpaceOnUse" x1="' + n[0] + '" y1="0" x2="' + n[n.length - 2] + '" y2="0"><stop offset="0" stop-color="' + BLUE + '"/><stop offset="1" stop-color="#5fb8ff"/></linearGradient>' +
      '<path class="lbeamglow" d="' + d + '" fill="none" stroke="' + ICE + '" stroke-width="9" stroke-opacity=".6" stroke-linecap="round" filter="url(#lblur)"/>' +
      '<path class="larr lbeam" d="' + d + '" fill="none" stroke="url(#' + id + ')" stroke-width="2.6" stroke-linecap="round"/>' + (hot ? lpill(d) : '');
  }
  /* the motion (aiko-academy docs/agentic-demo NEXT-maps-review-2 step B, after the FCA AI Spotlight network measured
     2026-11-24 03:3x UTC; its navy, its idle tour and its logos left out): the edge a running step moves is drawn three times,
     a blurred underlay 16 units wide at 0.3, the line at 6.5, and a pill that travels it from sender to receiver, solid for a
     request or a transaction, hollow and dashed for a proof coming back, at about 110 units a second. The pill is SMIL
     (animateMotion): it moves in every browser and a rebuilt drawing takes up its place again through LDV.motion(). Under
     prefers-reduced-motion the pill is hidden (ledger.css) and the lit edge stays. */
  function plen(d) {
    var x = 0, y = 0, n = 0, ok = true;
    String(d).replace(/([MLHVZmlhvz])([^MLHVZmlhvz]*)/g, function (_, c, a) {
      var v = a.trim() ? a.trim().split(/[\s,]+/).map(Number) : [];
      if (c === 'M') { x = v[0]; y = v[1]; } else if (c === 'L') { for (var i = 0; i + 1 < v.length; i += 2) { n += Math.hypot(v[i] - x, v[i + 1] - y); x = v[i]; y = v[i + 1]; } }
      else if (c === 'H') { n += Math.abs(v[0] - x); x = v[0]; } else if (c === 'V') { n += Math.abs(v[0] - y); y = v[0]; } else if (c !== 'Z' && c !== 'z') ok = false;
      return '';
    });
    return ok && n > 0 ? n : 240;
  }
  // the refresh (2026-11-27): the underlay is a soft ice glow, and the pill a filled glass bead, ice for a proof coming back
  function lglow(d) {
    return '<path class="lglow" d="' + d + '" fill="none" stroke="' + ICE + '" stroke-width="14" stroke-opacity=".55" stroke-linecap="round" filter="url(#lblur)"/>';
  }
  function lpill(d, back) {
    var dur = Math.max(1.2, Math.min(3, plen(d) / 110)).toFixed(2);
    return '<g class="lpill" aria-hidden="true"><rect x="-13" y="-6.5" width="26" height="13" rx="6.5" fill="' + (back ? ICE : 'url(#lgnode)') + '"/><circle cx="6" r="2.8" fill="' + (back ? BLUE : '#fff') + '"/>' +
      '<animateMotion dur="' + dur + 's" repeatCount="indefinite" rotate="auto" path="' + d + '"/></g>';
  }
  /* a party: a glass disc with its contact shadow and a blue glyph (an FI's building); the service that evaluates (node) as
     the one bold object, the 3D signal disc of the film with its ice glow; a party nobody named (ghost) as a dashed hollow
     disc. « Agent » (a.badge) is small signal text above the disc, never an outlined pill. */
  var LGAP = 30; // the room above a disc that carries its badge's word, where its leg starts
  function lactor(a, st, Y, W) {
    var node = a.kind === 'node', ghost = a.kind === 'ghost', r = node ? 36 : 33;
    var g = '<g class="lactor" data-actor="' + a.id + '" transform="translate(' + a.x + ',' + Y + ')">';
    g += '<ellipse cx="0" cy="' + (r + 8) + '" rx="' + Math.round(r * 1.05) + '" ry="' + Math.round(r * 0.2) + '" fill="#14407a" opacity="' + (ghost ? '.05' : '.1') + '"/>';
    if (st.lit && st.lit[a.id]) g += '<circle r="' + (r + 9) + '" fill="' + BLUE + '" opacity=".08"/>';
    if (node) {
      g += '<circle r="' + (r + 5) + '" fill="' + ICE + '" opacity=".6" filter="url(#lblur)"/>';
      // the node that evaluates pulses while the running step waits for its evaluation (2 s, ledger.css)
      if (st.flow && st.flow.wait) g += '<circle class="lpulse" r="' + (r + 7) + '" fill="' + BLUE + '" opacity=".2"/>';
      g += '<circle r="' + r + '" fill="url(#lgnode)" filter="url(#lsoft)"/><ellipse cx="0" cy="' + (-r * 0.4).toFixed(1) + '" rx="' + (r * 0.66).toFixed(1) + '" ry="' + (r * 0.42).toFixed(1) + '" fill="url(#lgnodehl)"/>' +
        '<g transform="scale(.92)"><path d="M0 -20 L15 -14 V1 C15 11 8 17 0 21 C-8 17 -15 11 -15 1 V-14 Z" fill="none" stroke="#fff" stroke-width="3" stroke-linejoin="round"/><path d="M-6 1 L-1 6 L8 -4" fill="none" stroke="#fff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/></g>';
    } else if (ghost) {
      g += '<circle r="' + r + '" fill="#fff" fill-opacity=".6" stroke="' + L_STEEL + '" stroke-width="1.4" stroke-dasharray="4 4"/>' + lt(0, 8, '?', { a: 'middle', s: 24, w: 600, c: L_MUTE });
    } else {
      g += '<circle r="' + r + '" fill="url(#lgdisc)" stroke="#b9d6ff" stroke-width="1.2" vector-effect="non-scaling-stroke" filter="url(#lsoft)"/><circle r="' + (r - 1.6) + '" fill="none" stroke="#fff" stroke-width="1.5" opacity=".9"/>' +
        '<g fill="' + BLUE_INK + '" transform="scale(.8)"><path d="M-17 -5 L0 -17 L17 -5 Z"/><rect x="-14" y="-2" width="5" height="15" rx="1"/><rect x="-2.5" y="-2" width="5" height="15" rx="1"/><rect x="9" y="-2" width="5" height="15" rx="1"/><rect x="-18" y="15" width="36" height="4" rx="1.2"/></g>';
    }
    if (a.badge) g += lt(0, -(r + 11), a.badge, { a: 'middle', s: 16, w: 600, c: BLUE_INK, cls: 'lagent', halo: 1 });
    g += lt(0, 62, a.name, { a: 'middle', s: 19.5, w: 600, c: ghost ? L_SLATE : L_INK });
    g += lt(0, 85, a.role, { a: 'middle', s: 17, c: L_SLATE });
    ((st.moves && st.moves[a.id]) || []).forEach(function (m, k) {
      var up = BigInt(m.raw) > 0n, text = lamount(m.raw, m.decimals) + ' ' + m.symbol;
      // a long line under an actor near an edge stays inside the drawing (Instrument Sans, a generous 0.58 of its size per character)
      var half = text.length * 17.5 * 0.58 / 2, dx = W && a.x + half > W - 6 ? W - 6 - half - a.x : a.x - half < 6 ? 6 + half - a.x : 0;
      g += lt(Math.round(dx), 112 + k * 25, text, { a: 'middle', w: 600, s: 17.5, c: up ? SETTLED : L_INK, cls: 'ldelta', n: 1 });
    });
    return g + '</g>';
  }
  function lchip(id, c, st, line) {
    var s = (st.chips && st.chips[id]) || {}, fresh = st.fresh === id, x0 = c.x + 20;
    var g = '<g class="lchip" data-chip="' + id + '">';
    /* a contract as a flat glass inset with a navy hairline; lit (a transaction of the run landed on it), the ice edge and a
       soft ice glow under it, never a stroke of colour; the card a running step's transaction just landed on breathes
       (lring, ledger.css), the card of the run in focus glows a little more; a card whose latest transaction was refused
       on chain (s.refused, settlement's tampered proof) takes a red hairline */
    var landing = st.flow && st.flow.chip === id, lit = !s.refused && (!!s.lit || landing);
    if (lit) g += '<rect' + (landing ? ' class="lring"' : '') + ' x="' + (c.x + 6) + '" y="' + (c.y + 8) + '" width="' + (c.w - 12) + '" height="' + (c.h - 12) + '" rx="14" fill="' + ICE + '" opacity="' + (landing || fresh ? '.75' : '.5') + '" filter="url(#lblur)"/>';
    g += '<rect x="' + c.x + '" y="' + c.y + '" width="' + c.w + '" height="' + c.h + '" rx="14" fill="' + (s.refused ? '#fff6f6' : '#fff') + '" fill-opacity="' + (lit ? '.94' : '.8') +
      '" stroke="' + (s.refused ? L_RED : lit ? ICE : L_INK) + '" stroke-opacity="' + (s.refused ? '.6' : lit ? '.95' : '.09') + '" stroke-width="1" vector-effect="non-scaling-stroke"/>';
    if (c.kind === 'wrapper') {
      /* the checks: small discs, hollow while they wait, signal blue verified, refusal red when the transaction failed; their
         count in words beside them */
      var on = !!(st.seals && st.seals[id]), bad = !!s.refused, n = (c.seals || []).length, cy = c.y + 89;
      g += lt(x0, c.y + 38, c.name, { s: 20.5, w: 600 }) + lt(x0, c.y + 62, c.sub, { s: 17, c: L_SLATE });
      (c.seals || []).forEach(function (name, k) {
        g += '<g transform="translate(' + (x0 + 8 + k * 21) + ',' + cy + ')"><title>' + esc(name) + (on ? ': PASS' : bad ? ': FAIL' : '') + '</title>' +
          (on ? '<circle r="10.5" fill="' + BLUE + '" opacity=".15"/><circle r="7.5" fill="' + BLUE + '"/>' : bad ? '<circle r="7.5" fill="' + L_RED + '"/>'
            : '<circle r="7" fill="#fff" stroke="' + L_INK + '" stroke-opacity=".24" stroke-width="1.2" vector-effect="non-scaling-stroke"/>') + '</g>';
      });
      if (n) g += lt(x0 + 8 + (n - 1) * 21 + 19, cy + 6, n + (n > 1 ? ' checks' : ' check'), { s: 16, c: on ? BLUE_INK : bad ? L_RED_INK : L_SLATE, w: on || bad ? 600 : 500 });
    } else if (c.kind === 'market') {
      g += lt(x0, c.y + 38, c.name, { s: 20.5, w: 600 }) + lt(x0, c.y + 62, c.sub, { s: 17, c: L_SLATE });
      var lo = 85, hi = 100, W = c.w - 40, X = function (v) { return x0 + (Math.min(hi, Math.max(lo, v)) - lo) / (hi - lo) * W; };
      if (st.ltv != null && line) {
        var over = st.ltv > line;
        g += '<rect x="' + x0 + '" y="' + (c.y + 81) + '" width="' + W + '" height="6" rx="3" fill="' + L_INK + '" fill-opacity=".08"/>';
        g += '<rect x="' + x0 + '" y="' + (c.y + 81) + '" width="' + (X(st.ltv) - x0) + '" height="6" rx="3" fill="' + (over ? L_INK : BLUE) + '"/>';
        g += '<path d="M' + X(line) + ' ' + (c.y + 75) + ' V' + (c.y + 93) + '" stroke="' + L_INK + '" stroke-width="2" stroke-linecap="round"/>';
        g += lt(x0, c.y + 115, 'LTV ' + st.ltv.toFixed(2) + ' %', { w: 600, s: 17.5, n: 1 }) + lt(x0 + W, c.y + 115, 'line ' + line.toFixed(2) + ' %', { a: 'end', s: 17, c: L_SLATE, n: 1 });
      } else if (st.market === 'liquidated' || st.market === 'closed') {
        g += lt(x0, c.y + 102, st.market === 'liquidated' ? 'Liquidated' : 'Closed', { s: 20, w: 600, c: BLUE_INK });
      } else if (st.market === 'open' && c.openWord) {
        g += lt(x0, c.y + 102, c.openWord, { s: 20, w: 600, c: BLUE_INK });
      } else g += lt(x0, c.y + 102, 'No position', { s: 17, c: L_SLATE });
    } else if (c.kind === 'contract') {
      /* a contract and the call it takes (settlement's orchestrators, settler, bridges, FX provider; 2026-11-23) */
      g += lt(x0, c.y + 38, c.name, { w: 600, s: c.size || 20 });
      if (c.sub) g += lt(x0, c.y + 62, c.sub, { s: 17, c: L_SLATE });
    } else {
      g += lt(x0, c.y + 28, c.name, { w: 600, s: 18.5 });
      if (st.price) g += lt(x0, c.y + 54, st.price, { s: 17.5, n: 1 });
    }
    if (s.last && s.last.hash) {
      // the hash in the hash face, one step under the label beside it, linked to its explorer
      var ty = c.kind === 'oracle' ? c.y + 80 : c.y + c.h - 15, more = s.count > 1 ? ' +' + (s.count - 1) : '';
      var inner = '<title>' + esc((s.last.label || 'transaction') + ' ' + s.last.hash) + '</title>' + lt(x0, ty, lshort(s.last.hash) + ' ↗' + more, { m: 1, s: 16, c: s.refused ? L_RED_INK : BLUE_INK, cls: 'lhash' });
      g += s.last.url ? '<a href="' + esc(s.last.url) + '" target="_blank" rel="noopener" class="ltx">' + inner + '</a>' : inner;
    }
    return g + '</g>';
  }
  /* the pins as HTML buttons placed in percent of a drawing of size VB, each in its state (states[p.op]); the page wires
     their clicks. Shared by the ledger view and the settlement maps' compact views (2026-11-24). */
  function pinsHtml(list, states, VB) {
    var pins = '';
    (list || []).forEach(function (p) {
      var s = (states && states[p.op]) || 'idle';
      var cls = s === 'done' ? 'done' : s === 'running' ? 'running' : s === 'refused' ? 'refused' : s === 'failed' ? 'failed' : s === 'off' ? 'off' : '';
      var mark = s === 'done' ? '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5 6.5 11.5 12.5 4.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>'
        : s === 'refused' || s === 'failed' ? '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>' : String(p.n);
      // side 'left': the label left of its disc (a pin whose label would reach the next leg on its right; ledger.css)
      pins += '<button type="button" class="lpin ' + cls + (p.side === 'left' ? ' l' : '') + '" data-op="' + esc(p.op) + '" style="left:' + (p.at[0] / VB[0] * 100) + '%;top:' + (p.at[1] / VB[1] * 100) + '%"' +
        ' aria-label="' + esc(p.n + ', ' + p.name + (s !== 'idle' ? ', ' + s : '')) + '"' + (s === 'off' || s === 'running' ? ' aria-disabled="true"' : '') + '><b>' + mark + '</b><span>' + esc(p.name) + '</span></button>';
    });
    return pins;
  }
  /* { svg, pins }: the drawing for st (carte/ledger-state.js) in the view 'eval' or 'chain', and the pins as HTML buttons
     placed in percent of the drawing (the page wires their clicks). */
  function ledger(spec, st, view) {
    var Lg = spec.ledger, VB = Lg.viewBox, Y = Lg.actorY, A = {}, g = '';
    Lg.actors.forEach(function (a) { A[a.id] = a.x; });
    // the materials: the glass disc and the 3D disc (aiko-academy plane.tsx, the film's recipe), the panels' and the discs'
    // soft shadows, and the glows' blur in the drawing's units (a straight leg has no width, so a filter region in its own
    // box would draw nothing)
    g += '<defs><linearGradient id="lgdisc" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#e6f0ff"/></linearGradient>' +
      '<linearGradient id="lgnode" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#6b97ff"/><stop offset=".6" stop-color="' + BLUE + '"/><stop offset="1" stop-color="#2150d8"/></linearGradient>' +
      '<linearGradient id="lgnodehl" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".5"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>' +
      '<filter id="lpanel" x="-8%" y="-8%" width="116%" height="130%"><feDropShadow dx="0" dy="12" stdDeviation="15" flood-color="#143c78" flood-opacity=".09"/></filter>' +
      '<filter id="lsoft" x="-50%" y="-50%" width="200%" height="220%"><feDropShadow dx="0" dy="6" stdDeviation="6" flood-color="#14407a" flood-opacity=".15"/></filter>' +
      '<filter id="lblur" filterUnits="userSpaceOnUse" x="-40" y="-40" width="' + (VB[0] + 80) + '" height="' + (VB[1] + 80) + '"><feGaussianBlur stdDeviation="7"/></filter></defs>';
    /* st.flow, the step under way (optional; without it the drawing is still): { op: its pin, chip: the chip its latest
       transaction landed on, actors: { id: true } the actors it moved, wait: true while no transaction landed (the node
       evaluates), refusal: true for the case's refusal }. Each map derives it from the state it already holds. */
    var F = st.flow || null, FA = (F && F.actors) || {};
    /* one lane per ledger (Lg.lanes, 2026-11-23, settlement UC2a and the PC cases with several ledgers), else the one lane; a
       chip names its lane by index (chip.lane, default 0); the lane is a glass panel that stays calm, the card that landed
       carries the light (2026-11-27); the Evaluation view draws in Lg.evalLane, else the one lane, else the box of all lanes */
    var lanes = Lg.lanes || [Lg.lane], C = Lg.chips, ch = st.chips || {};
    var ln = Lg.lanes ? (Lg.evalLane || lanes.reduce(function (b, L) {
      var x0 = Math.min(b.x, L.x), y0 = Math.min(b.y, L.y), x1 = Math.max(b.x + b.w, L.x + L.w), y1 = Math.max(b.y + b.h, L.y + L.h);
      return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    }, lanes[0])) : Lg.lane;
    if (view !== 'eval') {
      lanes.forEach(function (L) {
        g += lpanel(L.x, L.y, L.w, L.h) + lhead(L.x + 20, L.y + 36, L.title, L.leg);
      });
      // a link between two contracts (a transfer, a bridge); the one marked beam is the cross-ledger message
      (Lg.links || []).forEach(function (l, k) {
        var lit = !!(ch[l.when] && ch[l.when].lit), hot = !!(F && l.when && F.chip === l.when);
        g += l.beam ? lbeam(l.d, lit, hot, k) : larrow(l.d, lit, l.dash, false, hot);
      });
      Object.keys(C).forEach(function (k) { g += lchip(k, C[k], st, st.line); });
      /* an actor's leg: straight up to l.to, or along its own path l.d (a chip in another lane, a dashed return l.dash); lit
         when the actor moved, or when its chip l.when just landed; it starts above the word « Agent » of a party that has one */
      var B = {};
      Lg.actors.forEach(function (a) { B[a.id] = !!a.badge; });
      (Lg.legs || []).forEach(function (l) {
        var on = l.when ? !!(ch[l.when] && ch[l.when].lit) : !!((st.touched && st.touched[l.actor]) || (st.moves && st.moves[l.actor]));
        var path = l.d || ('M' + A[l.actor] + ' ' + (Y - 40 - (B[l.actor] ? LGAP : 0)) + ' V' + l.to);
        // the leg the running step moves: its chip just landed, or its actor moved in it; the refusal's leg while it runs
        var hot = !!F && (l.refusal ? !!F.refusal : l.when ? F.chip === l.when : !!FA[l.actor]);
        if (l.refusal) {
          g += larrow(path, false, '8 8', st.refused, hot && !st.refused);
          if (st.refused) g += '<g transform="translate(' + A[l.actor] + ',' + (l.to - 6) + ')"><path d="M-7 -7 L7 7 M7 -7 L-7 7" stroke="' + L_RED + '" stroke-width="2.6" stroke-linecap="round"/></g>';
        } else g += larrow(path, on, l.dash, false, hot);
      });
    } else {
      var ev = st.evaluation || {}, bad = !!ev.refused, beats = Lg.beats || [];
      g += lpanel(ln.x, ln.y, ln.w, ln.h);
      g += lt(ln.x + 20, ln.y + 36, 'Evaluation', { s: 20, w: 600 });
      /* a map may name its own evaluation (Lg.evalWords: { ok, bad, unit, okW, badW, ko }, settlement's checks at each FI);
         without it, the words of the PC attestation */
      var EW = Lg.evalWords || {};
      var head = bad ? (EW.bad || 'Rules engine') : (EW.ok || 'Attestation');
      var res = bad ? ((ev.failed && ev.failed.length ? ev.failed.join(', ') + ' FAIL' : 'Refused') + ', nothing submitted') : (ev.attestations ? ev.attestations + ' ' + (EW.unit || 'attestations') + ' PASS' : '');
      /* the result wraps on its words when the lane is too narrow for it (D1, 2026-11-23: a live refusal names four checks);
         0.56 of the size per character is a generous width for Instrument Sans */
      var rx = ln.x + 20 + (bad ? (EW.badW || 138) : (EW.okW || 128)), per = Math.max(8, Math.floor((ln.x + ln.w - 24 - rx) / (0.56 * 18.5)));
      var rl = [], cur = '';
      res.split(' ').forEach(function (w) { var t = cur ? cur + ' ' + w : w; if (t.length > per && cur) { rl.push(cur); cur = w; } else cur = t; });
      if (cur || !rl.length) rl.push(cur); // an empty result keeps its empty text, as before
      g += lt(ln.x + 20, ln.y + 88, head, { s: 20, w: 600, c: bad ? L_RED_INK : L_INK });
      rl.forEach(function (r, k) { g += lt(rx, ln.y + 88 + k * 26, r, { c: bad ? L_RED_INK : BLUE_INK, w: 600 }); });
      // the evaluation's beats on one hairline track: small discs, hollow while they wait, signal blue passed, red failed
      var bx0 = 120, step = beats.length > 1 ? 760 / (beats.length - 1) : 0, by = ln.y + 194;
      g += '<path d="M' + bx0 + ' ' + by + ' H' + (bx0 + 760) + '" stroke="' + L_INK + '" stroke-opacity=".1" stroke-width="2"/>';
      var known = bad || !!ev.attestations;
      beats.forEach(function (b, k) {
        var KO = EW.ko === undefined ? 3 : EW.ko, x = bx0 + k * step, ko = bad && k === KO, ok = known && (!bad || k < KO);
        g += ko || ok ? (ok ? '<circle cx="' + x + '" cy="' + by + '" r="15" fill="' + BLUE + '" opacity=".15"/>' : '') + '<circle cx="' + x + '" cy="' + by + '" r="11" fill="' + (ko ? L_RED : BLUE) + '"/>'
          : '<circle cx="' + x + '" cy="' + by + '" r="10" fill="#fff" stroke="' + L_INK + '" stroke-opacity=".24" stroke-width="1.2" vector-effect="non-scaling-stroke"/>';
        if (ko) g += '<path transform="translate(' + x + ',' + by + ')" d="M-4 -4 L4 4 M4 -4 L-4 4" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/>';
        else if (ok) g += '<path transform="translate(' + x + ',' + by + ')" d="M-4.5 0 L-1.5 3 L4.5 -3.5" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>';
        g += lt(x, by + 40, b, { a: 'middle', s: 17, c: ko ? L_RED_INK : L_SLATE, w: ko ? 600 : 500 });
      });
      // the requests toward the node dashed, the attestations coming back dotted ice; while a step runs: the refusal's
      // request toward the node, else the request while the node evaluates and the attestation once it answered
      (Lg.evalLinks || []).forEach(function (l) {
        var req = l.dash === 'none', back = !req && !l.refusal, hot = !F ? false : l.refusal ? !!F.refusal && !bad : !F.refusal && (req ? !!F.wait : !F.wait) && (req || 'back');
        g += larrow(l.d, l.refusal ? false : true, l.dash, l.refusal && bad, hot, back);
      });
      if (bad && Lg.evalCross) g += '<g transform="translate(' + Lg.evalCross[0] + ',' + Lg.evalCross[1] + ')"><path d="M-7 -7 L7 7 M7 -7 L-7 7" stroke="' + L_RED + '" stroke-width="2.6" stroke-linecap="round"/></g>';
    }
    Lg.actors.forEach(function (a) { g += lactor(a, st, Y, VB[0]); });
    var pins = view !== 'eval' ? pinsHtml(Lg.pins, st.pins, VB) : '';
    var svg = '<svg class="lsvg" viewBox="0 0 ' + VB[0] + ' ' + VB[1] + '" role="img" aria-label="' + esc(spec.ledgerTitle || 'map') + ', ' + (view === 'eval' ? 'evaluation' : 'on chain') + ' view">' + g + '</svg>';
    // what the running step does now, for the card under the map: the node evaluating, or the contract its transaction landed on
    var nodeA = Lg.actors.filter(function (a) { return a.kind === 'node'; })[0];
    var words = !F ? '' : F.words || (F.wait ? (nodeA ? 'evaluation by ' + nodeA.name : 'evaluation') : F.chip && C[F.chip] ? 'lands on ' + C[F.chip].name : '');
    return { svg: svg, pins: pins, card: stepCard(Lg.pins, F, words) };
  }
  /* the card under the map (the FCA network's card that names the active station): the running pin's number and name, and
     what it does now in a few words; empty at rest. The page places it in its .lstep line (ledger.css). */
  function stepCard(list, F, words) {
    var p = F && (list || []).filter(function (x) { return x.op === F.op; })[0];
    if (!p) return '';
    return '<span class="lstepn">' + esc(p.n) + '</span><b>' + esc(p.name) + '</b>' + (words ? '<span>' + esc(words) + '</span>' : '');
  }
  /* after a drawing is rebuilt: its pills take up the place they had (the page's clock, not the new drawing's) and its pulse
     keeps its phase, so a step that runs on looks continuous through the renders */
  function motion(root) {
    if (!root) return;
    var t = (typeof performance !== 'undefined' ? performance.now() : Date.now()) / 1000;
    root.querySelectorAll('svg').forEach(function (s) { if (s.querySelector('.lpill') && s.setCurrentTime) { try { s.setCurrentTime(t); } catch (e) { /* not yet laid out */ } } });
    root.querySelectorAll('.lpulse, .lring').forEach(function (c) { c.style.animationDelay = (-(t % 2)).toFixed(2) + 's'; });
  }

  window.LDV = { build: build, setView: setView, setVariant: setVariant, light: light, layer: layer, ledger: ledger, pins: pinsHtml, amount: lamount, short: lshort,
    card: stepCard, motion: motion };
})();
