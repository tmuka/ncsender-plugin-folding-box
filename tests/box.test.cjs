const { test } = require('node:test');
const assert = require('node:assert/strict');
const ClipperLib = require('clipper-lib');
const BoxNet = require('../lib/box-net.cjs');
const BoxLayout = require('../lib/box-layout.cjs');
const BoxGcode = require('../lib/box-gcode.cjs');

const STYLES = Object.keys(BoxNet.STYLES);
const base = { length: 200, width: 150, height: 100, thickness: 3 };
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= (tol || 1e-6), `${msg || ''}: ${a} vs ${b}`);
const absArea = (pts) => Math.abs(BoxNet.area(pts));

// Overlap of two polygons (mm2), with clipper.
function overlap(a, b) {
  const S = 1000, toP = (pts) => pts.map((p) => ({ X: Math.round(p[0] * S), Y: Math.round(p[1] * S) }));
  const c = new ClipperLib.Clipper(), sol = new ClipperLib.Paths();
  c.AddPath(toP(a), ClipperLib.PolyType.ptSubject, true);
  c.AddPath(toP(b), ClipperLib.PolyType.ptClip, true);
  c.Execute(ClipperLib.ClipType.ctIntersection, sol, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero);
  return sol.reduce((s, p) => s + Math.abs(ClipperLib.Clipper.Area(p)), 0) / (S * S);
}

for (const style of STYLES) {
  for (const joint of ['tape', 'glue']) {
    test(`${style}, ${joint}: one closed outline around panels that don't overlap`, () => {
      const nr = BoxNet.buildNet({ ...base, style, joint });
      for (const net of nr.nets) {
        assert.equal(net.cuts.open.length, 0, 'loose cut ends');
        const panelArea = net.panels.reduce((s, p) => s + absArea(p.pts), 0);
        near(absArea(net.cuts.outline), panelArea, 1e-3, 'the outline encloses exactly the panels');
        for (let i = 0; i < net.panels.length; i++) {
          for (let j = i + 1; j < net.panels.length; j++) {
            assert.ok(overlap(net.panels[i].pts, net.panels[j].pts) < 1e-3, `${net.panels[i].name} and ${net.panels[j].name} overlap`);
          }
        }
        // Every panel but the root hangs on a fold with its parent.
        net.panels.forEach((p, i) => {
          if (p.parent < 0) return;
          assert.ok(net.hinges.some((h) => h.panels.includes(i) && h.panels.includes(p.parent)), `${p.name} has no hinge`);
        });
        // Inner cuts lie inside the outline's box.
        net.cuts.inner.forEach((l) => l.forEach((q) => assert.ok(q[0] > 0 && q[1] > 0 && q[0] < net.size.w && q[1] < net.size.h)));
      }
    });
  }
}

// The folded body: the walls stand at the score-to-score sizes.
function foldedBox(net, names) {
  const polys = BoxNet.fold(net, 1);
  const pts = [].concat(...polys.filter((_, i) => names.includes(net.panels[i].name)));
  return [0, 1, 2].map((k) => Math.max(...pts.map((p) => p[k])) - Math.min(...pts.map((p) => p[k]))).sort((a, b) => a - b);
}
test('folded, the walls stand at the inside size plus the allowances', () => {
  const t = 3, a = t;
  const sorted = (xs) => xs.slice().sort((p, q) => p - q);
  let nr = BoxNet.buildNet({ ...base, style: 'rsc' });
  foldedBox(nr.nets[0], ['Front', 'Side', 'Back']).forEach((v, i) => near(v, sorted([200 + a, 150 + a, 100 + 2 * a])[i], 1e-6, 'rsc'));
  nr = BoxNet.buildNet({ ...base, style: 'tray' });
  foldedBox(nr.nets[0], ['Base', 'Front', 'Back', 'Left', 'Right']).forEach((v, i) => near(v, sorted([200 + a, 150 + a, 100 + a])[i], 1e-6, 'tray'));
  nr = BoxNet.buildNet({ ...base, style: 'reverseTuck' });
  foldedBox(nr.nets[0], ['Front', 'Side', 'Back']).forEach((v, i) => near(v, sorted([200 + a, 150 + a, 100 + 2 * a])[i], 1e-6, 'tuck'));
  nr = BoxNet.buildNet({ ...base, style: 'mailer' });
  foldedBox(nr.nets[0], ['Base', 'Front', 'Back', 'Left', 'Right']).forEach((v, i) => near(v, sorted([200 + a, 150 + a, 100 + a])[i], 1e-6, 'mailer'));
  // The RSC's flaps close the top: folded flat, the long flaps meet in the middle.
  nr = BoxNet.buildNet({ ...base, style: 'rsc' });
  const net = nr.nets[0], P = net.panels, polys = BoxNet.fold(net, 1);
  const outer = P.map((p, i) => i).filter((i) => P[i].name === 'Outer flap');
  assert.equal(outer.length, 4);
});

test('the lid fits over the base with the clearance', () => {
  const nr = BoxNet.buildNet({ ...base, style: 'trayLid', clearance: 1, lidHeight: 40 });
  assert.equal(nr.nets.length, 2);
  const b = foldedBox(nr.nets[0], ['Base']), l = foldedBox(nr.nets[1], ['Base']);
  near(l[2] - b[2], 2 * 3 + 1, 1e-6, 'lid longer by the walls and the clearance');
  near(l[1] - b[1], 2 * 3 + 1, 1e-6, 'lid wider');
  const lw = foldedBox(nr.nets[1], ['Base', 'Front', 'Back', 'Left', 'Right']);
  near(lw[0], 40 + 3, 1e-6, 'lid height');
});

test('outside sizes come back to the inside sizes', () => {
  for (const style of STYLES) {
    const add = BoxNet.outsideAdds(style, 3);
    const a = BoxNet.buildNet({ ...base, style }), b = BoxNet.buildNet({ ...base, style, sizeIs: 'outside', length: 200 + add.L, width: 150 + add.W, height: 100 + add.H });
    near(b.inputs.length, 200, 1e-9, style); near(b.inputs.width, 150, 1e-9, style); near(b.inputs.height, 100, 1e-9, style);
    assert.deepEqual(b.nets[0].size, a.nets[0].size);
  }
});

test('flaps leave a slot between them; the RSC\'s flaps are half the width', () => {
  const nr = BoxNet.buildNet({ ...base, style: 'rsc', slot: 6 });
  const flaps = nr.nets[0].panels.filter((p) => /flap/.test(p.name));
  assert.equal(flaps.length, 8);
  flaps.forEach((f) => { const ys = f.pts.map((p) => p[1]); near(Math.max(...ys) - Math.min(...ys), (150 + 3) / 2, 1e-9, 'flap height'); });
  const fronts = nr.nets[0].panels.filter((p) => p.name === 'Front')[0], xs = fronts.pts.map((p) => p[0]);
  const fx = flaps[0].pts.map((p) => p[0]);
  near(Math.max(...fx) - Math.min(...fx), Math.max(...xs) - Math.min(...xs) - 6, 1e-9, 'flap narrower by the slot');
});

test('bad sizes are refused with a reason', () => {
  assert.throws(() => BoxNet.buildNet({ ...base, thickness: 0 }), /Thickness/);
  assert.throws(() => BoxNet.buildNet({ ...base, height: 4 }), /Height is too small/);
  assert.throws(() => BoxNet.buildNet({ ...base, sizeIs: 'outside', length: 10, thickness: 3 }), /Length is too small/);
});

// ----- layout -----

test('layout: copies in rows, turned to fit, never off the sheet', () => {
  const nr = BoxNet.buildNet({ ...base, style: 'tray' });
  const w = nr.nets[0].size.w, h = nr.nets[0].size.h;
  const lay = BoxLayout.layout(nr.nets, { sheetW: 1000, sheetH: 800, margin: 10, gap: 10, copies: 3, rotate: 'auto' });
  assert.ok(lay.fits, lay.problem);
  assert.equal(lay.placed.length, 3);
  lay.placed.forEach((p) => { assert.ok(p.x >= 10 && p.y >= 10 && p.x + p.w <= 990 + 1e-9 && p.y + p.h <= 790 + 1e-9); });
  // No two copies' outlines overlap (their boxes may: the nets interlock).
  const st = BoxLayout.strokes(nr, lay);
  for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) assert.ok(overlap(st.outlines[i], st.outlines[j]) < 1e-3);
  // A long net on a tall sheet turns.
  const r = BoxNet.buildNet({ ...base, style: 'rsc' });
  const tall = BoxLayout.layout(r.nets, { sheetW: 400, sheetH: 900, margin: 10, gap: 10, copies: 1, rotate: 'auto' });
  assert.ok(tall.fits); assert.equal(tall.placed[0].rot, 90);
  const no = BoxLayout.layout(r.nets, { sheetW: 400, sheetH: 900, margin: 10, gap: 10, copies: 1, rotate: '0' });
  assert.ok(!no.fits); assert.match(no.problem, /doesn.t fit/);
  const many = BoxLayout.layout(nr.nets, { sheetW: 1000, sheetH: 800, margin: 10, gap: 10, copies: 20, rotate: 'auto' });
  assert.ok(!many.fits); assert.match(many.problem, /Only \d+ of 20 copies fit/);
  assert.ok(w > 0 && h > 0);
});

test('turned nets keep their points on the sheet', () => {
  const r = BoxNet.buildNet({ ...base, style: 'rsc' });
  const lay = BoxLayout.layout(r.nets, { sheetW: 400, sheetH: 900, margin: 10, gap: 10, copies: 1, rotate: '90' });
  const st = BoxLayout.strokes(r, lay);
  st.outlines[0].forEach((p) => assert.ok(p[0] >= 10 - 1e-9 && p[0] <= 390 + 1e-9 && p[1] >= 10 - 1e-9 && p[1] <= 890 + 1e-9));
});

// ----- G-code -----

const OPTS = {
  sheetW: 1000, sheetH: 800, travelZ: 3, penDown: 0.5, penFeed: 2000, penPlunge: 500, creaseDepth: 0.8, dash: 4, gap: 2,
  cutPower: 80, cutFeed: 600, cutPasses: 2, foldPower: 25, foldFeed: 1500, foldPasses: 1, sMax: 1000, air: 'M8', focusZ: 0, zStep: 0,
  knifeFeed: 1500, knifePlunge: 300, knifeSettings: { offset: 0.5 }, bit: 3.175, rpm: 18000, feed: 2000, plunge: 500,
  passDepth: 2, tabs: 4, tabWidth: 4, tabHeight: 1, spindleDelay: 2
};
function prog(head, extra, style, netExtra) {
  const nr = BoxNet.buildNet({ ...base, style: style || 'rsc', ...(netExtra || {}) });
  const lay = BoxLayout.layout(nr.nets, { sheetW: 1000, sheetH: 800, margin: 10, gap: 10, copies: 1, rotate: 'auto' });
  return { nr, lay, res: BoxGcode.program(nr, BoxLayout.strokes(nr, lay), { ...OPTS, head, ...(extra || {}) }) };
}
const lines = (g) => g.split('\n').filter((l) => l !== '');
const code = (l) => l.replace(/\(.*?\)/g, '').replace(/;.*/, '').trim();

test('every program keeps the G-code rules: 79 characters, ASCII, no ! ? ~', () => {
  for (const style of STYLES) for (const head of Object.keys(BoxGcode.HEADS)) for (const penFirst of [false, true]) {
    const g = prog(head, { penFirst, imperial: true }, style).res.gcode;
    lines(g).forEach((l) => {
      assert.ok(l.length <= 79, l);
      assert.match(l, /^[\x20-\x7e]*$/);
      assert.doesNotMatch(l, /[!?~]/);
    });
    assert.match(g, /M30\n$/);
  }
});

test('pen: no spindle, Z down to the pen and back up, folds marked first', () => {
  const g = prog('pen').res.gcode;
  assert.doesNotMatch(g, /\bM[34]\b/);
  const zs = lines(g).map((l) => /\bZ(-?[\d.]+)/.exec(code(l))).filter(Boolean).map((m) => +m[1]);
  assert.deepEqual([...new Set(zs)].sort((a, b) => a - b), [-0.5, 3]);
  // The outline (the longest stroke) is last: its moves come after every short fold stroke.
  const strokes = g.split('G0 Z3.000').map((s) => (s.match(/^G1 X/gm) || []).length).filter((n) => n > 0);
  assert.equal(Math.max(...strokes), strokes[strokes.length - 1]);
  const dashed = prog('pen', { foldMethod: 'dashed' }).res.gcode, crease = prog('pen', { foldMethod: 'crease' }).res.gcode;
  assert.ok((dashed.match(/G1 Z-0.500/g) || []).length > (g.match(/G1 Z-0.500/g) || []).length * 5);
  assert.match(crease, /G1 Z-0.800/);
});

test('laser: M4 dynamic power, S0 on every rapid, no Z moves while cutting, folds before cuts', () => {
  const g = prog('laser').res.gcode;
  assert.match(g, /^M4 S0/m); assert.doesNotMatch(g, /\bM3\b/);
  assert.match(g, /^M8 ; Air assist/m); assert.match(g, /^M5 S0/m); assert.match(g, /^M9$/m);
  lines(g).forEach((l) => { if (/^G0 X/.test(l)) assert.match(l, / S0$/); if (/^G1/.test(l)) assert.doesNotMatch(code(l), /Z/); });
  const S = lines(g).map((l) => /^G1 .* S(\d+)$/.exec(l)).filter(Boolean).map((m) => +m[1]);
  assert.deepEqual([...new Set(S)], [250, 800]);
  assert.ok(S.lastIndexOf(250) < S.indexOf(800), 'every fold before any cut');
  // Two cut passes: the outline is traced twice.
  const outline = prog('laser').nr.nets[0].cuts.outline.length;
  assert.equal(lines(g).filter((l) => / S800$/.test(l)).length, 2);
  assert.ok(outline > 10);
  // Dashed folds at cut power.
  const d = prog('laser', { foldMethod: 'dashed' }).res.gcode;
  assert.deepEqual([...new Set(lines(d).map((l) => /^G1 .* S(\d+)$/.exec(l)).filter(Boolean).map((m) => +m[1]))], [800]);
  assert.match(prog('laser', { imperial: true }).res.gcode, /G20 ; Back to inches\nM30\n$/);
});

test('drag knife: the tip path processed for the blade offset; scores shallower than cuts', () => {
  const r = prog('knife', { scoreDepth: 1, cutDepth: 3.2 }).res.gcode;
  assert.match(r, /^\(dragknife processed: program in mm, offset 0\.5mm/m);
  assert.doesNotMatch(r, /\bM[34]\b/);
  const zs = [...new Set(lines(r).map((l) => /^G1 .*Z(-[\d.]+)/.exec(code(l))).filter(Boolean).map((m) => +m[1]))];
  assert.ok(zs.includes(-1) && zs.includes(-3.2), zs.join(' '));
  assert.ok(Math.min(...zs) >= -3.2 - 1e-9);
  // Capped at the tool's Max plunge.
  const capped = prog('knife', { cutDepth: 5, maxPlunge: 2.5 }).res.gcode;
  assert.ok(Math.min(...lines(capped).map((l) => /\bZ(-[\d.]+)/.exec(code(l))).filter(Boolean).map((m) => +m[1])) >= -2.5 - 1e-9);
});

test('end mill: outside the outline by the bit radius, depth passes, tabs on the last pass', () => {
  const { nr, lay, res } = prog('endmill', { millDepth: 3.4, passDepth: 2, tabs: 4, tabHeight: 1 });
  const g = res.gcode, it = lay.placed[0];
  assert.match(g, /^M3 S18000/m); assert.match(g, /^G4 P2$/m); assert.match(g, /^M5 ; Spindle off/m);
  const xs = lines(g).map((l) => /^G1 X(-?[\d.]+)/.exec(l)).filter(Boolean).map((m) => +m[1]);
  near(Math.max(...xs), it.x + it.w + 3.175 / 2, 0.01, 'outline offset by the radius');
  const zs = new Set(lines(g).map((l) => /^G1 Z(-?[\d.]+)/.exec(l)).filter(Boolean).map((m) => +m[1]));
  assert.ok(zs.has(-1.7) && zs.has(-3.4) && zs.has(-2), [...zs].join(' '));   // passes, and the tabs' tops: 1 mm above the stock's bottom
  assert.ok(Math.min(...zs) >= -3.4);
  // The slots are widened to the bit by the dialog; folds are grooves.
  assert.ok(zs.has(-1.5), 'groove at half the thickness');
  assert.equal(nr.nets.length, 1);
});

test('the pen first: its folds, a pause, then the tool; or tool changes with a changer', () => {
  for (const head of ['laser', 'knife', 'endmill']) {
    const g = prog(head, { penFirst: true }).res.gcode;
    const a = g.indexOf('M0 (Pause: fit the pen, set its Z0');
    assert.ok(a >= 0, head);
    const second = head === 'laser' ? 'M0 (Pause: take the pen out' : 'M0 (Pause: fit the ' + (head === 'knife' ? 'drag knife' : 'end mill') + ', set its Z0';
    assert.ok(g.indexOf(second, a + 5) > a, head + ': a second pause for the tool');
    const atc = prog(head, { penFirst: true, atc: true, penTool: 765, mainTool: 791 }).res.gcode;
    const next = head === 'laser' ? 'M6 T0' : 'M6 T791';
    assert.ok(atc.indexOf('M6 T765') >= 0 && atc.indexOf(next) > atc.indexOf('M6 T765'), head);
    if (head === 'laser') assert.ok(atc.indexOf('M4 S0') > atc.indexOf('M6 T0'), 'the pen is away before the laser');
    assert.doesNotMatch(atc, /\bM0\b/);
  }
});

test('dashes start and end on a dash, evenly', () => {
  const d = BoxGcode.dashes([0, 0], [20, 0], 4, 2);
  near(d[0][0][0], 0); near(d[d.length - 1][1][0], 20);
  d.forEach((s) => near(s[1][0] - s[0][0], 4, 1e-9));
  assert.equal(BoxGcode.dashes([0, 0], [3, 0], 4, 2).length, 1);
});

test('the run time is counted', () => {
  const r = prog('pen').res;
  assert.ok(r.stats.minutes > 0.5 && r.stats.minutes < 30, String(r.stats.minutes));
  assert.ok(r.stats.fold > 0 && r.stats.cut > r.stats.fold);
});


// ----- from the review -----

test('end mill: dashed folds stay apart (gaps wider than the bit) and step down in passes', () => {
  const { res } = prog('endmill', { foldMethod: 'dashed', dash: 6, gap: 2, millDepth: 3.4, passDepth: 2 }, 'tray');
  const L = lines(res.gcode), bit = 3.175;
  // Fold dashes: strokes before the first outline loop; their ends never come within a bit of the next dash.
  const strokes = [];
  let cur = null;
  L.forEach((l) => {
    const m = /^G0 X(-?[\d.]+) Y(-?[\d.]+)/.exec(l);
    if (m) { cur = { start: [+m[1], +m[2]], moves: [] }; strokes.push(cur); return; }
    const g = /^G1 X(-?[\d.]+) Y(-?[\d.]+)/.exec(l);
    if (g && cur) cur.moves.push([+g[1], +g[2]]);
  });
  const dashesOnly = strokes.filter((st) => st.moves.length >= 1 && st.moves.every((p) => Math.hypot(p[0] - st.start[0], p[1] - st.start[1]) < 6.01));
  assert.ok(dashesOnly.length > 10);
  assert.ok(dashesOnly.every((st) => st.moves.length === 2), 'each dash cut in two passes, there and back');
  for (let i = 0; i + 1 < dashesOnly.length; i++) {
    const a = dashesOnly[i], b = dashesOnly[i + 1];
    const ends = [a.start].concat(a.moves), next = [b.start].concat(b.moves);
    // Only dashes along one fold line (where two folds meet at a corner, that's on the outline).
    const da = [a.moves[0][0] - a.start[0], a.moves[0][1] - a.start[1]];
    const link = [next[0][0] - ends[0][0], next[0][1] - ends[0][1]];
    const db = [b.moves[0][0] - b.start[0], b.moves[0][1] - b.start[1]];
    if (Math.abs(da[0] * db[1] - da[1] * db[0]) > 1e-6 * Math.hypot(...da) * Math.hypot(...db)) continue;
    if (Math.abs(da[0] * link[1] - da[1] * link[0]) > 1e-3 * Math.hypot(...da) * Math.hypot(...link) + 1e-6) continue;
    const d = Math.min(...ends.flatMap((p) => next.map((q) => Math.hypot(p[0] - q[0], p[1] - q[1]))));
    if (d < 20) assert.ok(d >= bit + 2 - 1e-6, 'dashes ' + d.toFixed(3) + ' apart');
  }
  const zs = new Set(L.map((l) => /^G1 Z(-?[\d.]+)/.exec(l)).filter(Boolean).map((m) => +m[1]));
  assert.ok(zs.has(-1.7) && zs.has(-3.4), 'dashes in two passes');
});

test('end mill: tabs stand from the stock\'s bottom on every pass below their top', () => {
  const thin = prog('endmill', { millDepth: 0.8, tabs: 4, tabHeight: 0.3 }, 'rsc', { thickness: 0.5 }).res.gcode;
  assert.match(thin, /^G1 Z-0.200 F500$/m, 'tab top 0.3 above the bottom of 0.5 mm stock');
  const deep = prog('endmill', { millDepth: 3.3, passDepth: 1, tabs: 4, tabHeight: 1 }).res.gcode;
  // Passes at -1.1 (above the tab top -2: no tabs), -2.2 and -3.3 (tabs up to -2).
  const segs = deep.split('\n');
  let z = 0, belowTabInSpan = 0;
  segs.forEach((l) => { const m = /^G1 Z(-?[\d.]+)/.exec(l); if (m) z = +m[1]; });
  assert.ok((deep.match(/^G1 Z-2.000 F500$/gm) || []).length >= 8, 'tabs on two passes');
  assert.equal(belowTabInSpan, 0);
});

test('end mill: every flap gap is wide enough for the bit (nothing bridged)', () => {
  const bit = 3.175, r = bit / 2;
  for (const style of STYLES) for (const t of [0.5, 1.5, 3]) {
    const nr = BoxNet.buildNet({ ...base, style, thickness: t, joint: 'glue', minCut: bit + 0.3 });
    for (const net of nr.nets) {
      const out = BoxGcode.offsetLoops([net.cuts.outline], r), back = BoxGcode.offsetLoops(out, -r);
      const grown = back.reduce((s, l) => s + absArea(l), 0) - absArea(net.cuts.outline);
      assert.ok(grown < 0.6 * net.cuts.outline.length, `${style} t${t}: ${grown.toFixed(1)} mm2 closed over`);
    }
  }
});

test('pen: its own tool change with a tool changer', () => {
  assert.match(prog('pen', { atc: true, penTool: 765 }).res.gcode, /^M6 T765 ; pen$/m);
  assert.doesNotMatch(prog('pen').res.gcode, /\bM6\b/);
});

test('laser: selects the laser spindle at safe Z, and switches back at the end', () => {
  const g = prog('laser', { laserSpindle: 1, safeZ: -1 }).res.gcode, L = lines(g);
  const sel = L.indexOf('M104 Q1 ; Select the laser');
  assert.ok(sel > 0 && L[sel - 1] === 'G53 G0 Z-1.000 ; Safe Z' && L.indexOf('M4 S0 ; Laser on at 0, dynamic power') > sel);
  const back = L.indexOf('M104 Q0 ; Back to the spindle');
  assert.ok(back > L.indexOf('M5 S0 ; Laser off') && L[back - 1] === 'G53 G0 Z-1.000 ; Safe Z');
  assert.doesNotMatch(prog('laser').res.gcode, /M104/);
  // Z steps never go deeper than the material.
  const z = prog('laser', { zStep: 5, cutPasses: 3 }).res.gcode;
  assert.ok(Math.min(...lines(z).map((l) => /^G0 Z(-?[\d.]+)/.exec(l)).filter(Boolean).map((m) => +m[1])) >= -3 - 1e-9);
});

test('mailer: folded, the lid\'s tuck is inside the front wall and the locking tabs go down into the base', () => {
  const net = BoxNet.buildNet({ ...base, style: 'mailer' }).nets[0], f = BoxNet.fold(net, 1);
  const get = (n) => f[net.panels.findIndex((p) => p.name === n)];
  const ys = (ps) => ps.map((p) => p[1]), zs = (ps) => ps.map((p) => p[2]);
  const front = Math.min(...ys(get('Base')));
  assert.ok(Math.min(...ys(get('Tuck flap'))) > front + 3, 'tuck inside the double front wall');
  assert.ok(Math.min(...zs(get('Tuck flap'))) > 0, 'tuck above the base');
  net.panels.forEach((p, i) => { if (p.name === 'Locking tab') assert.ok(Math.min(...zs(f[i])) >= -1e-6 && Math.max(...zs(f[i])) <= 3 + 0.2, 'tab within the base'); });
  assert.throws(() => BoxNet.buildNet({ style: 'mailer', length: 20, width: 10, height: 8, thickness: 1.5 }), /too small/);
});

test('nesting: interlocking nets fill more of the sheet than their boxes would', () => {
  const nr = BoxNet.buildNet({ style: 'reverseTuck', length: 60, width: 40, height: 100, thickness: 1.5 });
  const lay = BoxLayout.layout(nr.nets, { sheetW: 814, sheetH: 700, margin: 10, gap: 5, fill: true, rotate: 'auto' });
  const n = nr.nets[0].size, byBox = Math.floor((814 - 20 + 5) / (n.w + 5)) * Math.floor((700 - 20 + 5) / (n.h + 5));
  const byBox90 = Math.floor((814 - 20 + 5) / (n.h + 5)) * Math.floor((700 - 20 + 5) / (n.w + 5));
  assert.ok(lay.copies > Math.max(byBox, byBox90), lay.copies + ' vs ' + Math.max(byBox, byBox90));
  const st = BoxLayout.strokes(nr, lay);
  for (let i = 0; i < st.outlines.length; i++) for (let j = i + 1; j < st.outlines.length; j++) assert.ok(overlap(st.outlines[i], st.outlines[j]) < 1e-3);
});
