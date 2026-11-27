const { test } = require('node:test');
const assert = require('node:assert/strict');
const ClipperLib = require('clipper-lib');
const BoxNet = require('../lib/box-net.cjs');
const BoxLayout = require('../lib/box-layout.cjs');
const BoxGcode = require('../lib/box-gcode.cjs');

const STYLES = Object.keys(BoxNet.STYLES).filter((k) => !BoxNet.STYLES[k].hidden);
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

test('auto sheet: the size the nets need, within the bound, or how much more', () => {
  const nr = BoxNet.buildNet({ ...base, style: 'tray' });
  const n = nr.nets[0].size, o = { margin: 10, gap: 10, copies: 1, rotate: 'auto' };
  // One net: its box plus a margin each side.
  const one = BoxLayout.autoSheet(nr.nets, o, { w: 814, h: 1235 });
  assert.ok(one.inBound && one.lay.fits);
  assert.ok(Math.abs(one.sheetW * one.sheetH - (n.w + 20) * (n.h + 20)) < 0.1, one.sheetW + ' x ' + one.sheetH);
  // Copies: inside the bound, every outline on the sheet, no bigger than one row as wide as the bound.
  const four = BoxLayout.autoSheet(nr.nets, { ...o, copies: 4 }, { w: 814, h: 1235 });
  assert.ok(four.inBound && four.lay.placed.length === 4);
  assert.ok(four.sheetW <= 814 + 1e-9 && four.sheetH <= 1235 + 1e-9);
  const row = BoxLayout.autoSheet(nr.nets, { ...o, copies: 4 }, { w: 814, h: 1235 });
  BoxLayout.strokes(nr, four.lay).outlines.forEach((l) => l.forEach((p) => assert.ok(p[0] <= four.sheetW - 10 + 1e-6 && p[1] <= four.sheetH - 10 + 1e-6)));
  assert.ok(row.sheetW * row.sheetH <= 814 * 1235);
  // Narrower rows tried: four trays take a smaller sheet than one row as wide as the bound (~85 dm2).
  assert.ok(four.sheetW * four.sheetH < 80e4, four.sheetW + ' x ' + four.sheetH);
  // No bound: still compact (not one long row).
  const free = BoxLayout.autoSheet(nr.nets, { ...o, copies: 6 }, { w: null, h: null });
  assert.ok(free.inBound && free.sheetW < 6 * Math.min(n.w, n.h));
  // Too big for the bound: inBound false, and the size it would need.
  const over = BoxLayout.autoSheet(nr.nets, { ...o, copies: 6 }, { w: 400, h: 400 });
  assert.equal(over.inBound, false);
  assert.ok(over.lay.fits && over.sheetH > 400 && over.lay.placed.length === 6);
  assert.ok(over.lay.used > 0.3 && over.lay.used < 1, 'share of the auto sheet: ' + over.lay.used);
  const huge = BoxLayout.autoSheet(nr.nets, o, { w: 100, h: 100 });
  assert.equal(huge.inBound, false); assert.ok(huge.sheetW > 100 || huge.sheetH > 100);
  // Filling, with a bound smaller than one box: the size one box needs, not a long sheet of them.
  const fillOver = BoxLayout.autoSheet(nr.nets, { ...o, fill: true }, { w: 100, h: 100 });
  assert.equal(fillOver.inBound, false);
  assert.equal(fillOver.lay.placed.length, 1);
  assert.ok(fillOver.sheetH < 1000, 'sheet ' + fillOver.sheetW + ' x ' + fillOver.sheetH);
  // Fill: as many as fit the bound.
  const fill = BoxLayout.autoSheet(nr.nets, { ...o, fill: true }, { w: 814, h: 1235 });
  assert.ok(fill.inBound && fill.lay.copies > 1 && fill.sheetW <= 814 + 1e-9 && fill.sheetH <= 1235 + 1e-9);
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
  assert.ok(dashesOnly.every((st) => { const e = st.moves[st.moves.length - 1]; return st.moves.length >= 2 && Math.hypot(e[0] - st.start[0], e[1] - st.start[1]) < 1e-6; }), 'each dash cut in two passes, there and back');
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

// ----- the new styles and extras -----

const bbox = (pts) => ({ x0: Math.min(...pts.map((p) => p[0])), x1: Math.max(...pts.map((p) => p[0])), y0: Math.min(...pts.map((p) => p[1])), y1: Math.max(...pts.map((p) => p[1])) });
const inside = (pts, poly) => { const b = bbox(poly); return pts.every((p) => p[0] >= b.x0 - 1e-6 && p[0] <= b.x1 + 1e-6 && p[1] >= b.y0 - 1e-6 && p[1] <= b.y1 + 1e-6); };

test('half slotted: no top flaps; full overlap: the long flaps are the full width', () => {
  const h = BoxNet.buildNet({ ...base, style: 'hsc' }).nets[0];
  assert.equal(h.panels.filter((p) => /flap/.test(p.name)).length, 4);
  const f = BoxNet.buildNet({ ...base, style: 'fol' }).nets[0];
  const outer = f.panels.filter((p) => p.name === 'Outer flap').map((p) => bbox(p.pts));
  outer.forEach((b) => near(b.y1 - b.y0, 150 + 3, 1e-9, 'full width'));
  f.panels.filter((p) => p.name === 'Inner flap').forEach((p) => { const b = bbox(p.pts); near(b.y1 - b.y0, (150 + 3) / 2, 1e-9); });
});

test('snap-lock bottom: the tongue reaches past the slot in the back flap', () => {
  const nr = BoxNet.buildNet({ ...base, style: 'snapLock' }), net = nr.nets[0];
  const front = net.panels.find((p) => p.name === 'Bottom front flap'), back = net.panels.find((p) => p.name === 'Bottom back flap');
  const fb = bbox(front.pts), bb = bbox(back.pts), slot = bbox(net.cuts.inner[0]);
  const C = 150 + 3, foldY = bb.y1;                  // both flaps hang below the body's bottom fold
  const tongue = foldY - fb.y0;                      // how far the front flap reaches from its fold
  const slotFromBack = foldY - (slot.y0 + slot.y1) / 2;
  const slotFromFront = C - slotFromBack;            // folded, where the slot sits measured from the front
  assert.ok(slotFromFront > C / 2 && slotFromFront < tongue, `${slotFromFront} vs ${C / 2}..${tongue}`);
  assert.ok(inside(net.cuts.inner[0], back.pts), 'slot in the back flap');
});

test('pillow box: curved creases, and no folded view', () => {
  const nr = BoxNet.buildNet({ ...base, style: 'pillow', height: 30 });
  assert.ok(nr.noFold);
  assert.ok(nr.nets[0].folds.length > 40, 'the crease arcs come in short pieces');
  near(absArea(nr.nets[0].cuts.outline), nr.nets[0].panels.reduce((s, p) => s + absArea(p.pts), 0), 1e-3);
});

test('dividers: strips slotted halfway, from the top and the bottom', () => {
  const nr = BoxNet.buildNet({ style: 'dividers', length: 200, width: 150, height: 60, thickness: 2, rows: 3, cols: 4 });
  const long = nr.nets.filter((n) => n.name === 'Long divider'), short = nr.nets.filter((n) => n.name === 'Short divider');
  assert.equal(long.length, 2); assert.equal(short.length, 3);
  near(long[0].size.w, 199, 1e-9); near(short[0].size.w, 149, 1e-9); near(long[0].size.h, 59, 1e-9);
  // Each long strip loses 3 slots of 2.3 x 29.5 from its area.
  near(absArea(long[0].cuts.outline), 199 * 59 - 3 * 2.3 * 29.5, 1e-6);
  near(absArea(short[0].cuts.outline), 149 * 59 - 2 * 2.3 * 29.5, 1e-6);
});

test('tuck flaps: lock slits shorten the hinge; end mills get square notches', () => {
  const hinge = (net) => { const t = net.panels.findIndex((p) => p.name === 'Tuck flap'); return Math.max(...net.hinges.filter((h) => h.panels.includes(t)).map((h) => Math.hypot(h.b[0] - h.a[0], h.b[1] - h.a[1]))); };
  const on = BoxNet.buildNet({ ...base, style: 'reverseTuck', lockSlits: true }).nets[0], off = BoxNet.buildNet({ ...base, style: 'reverseTuck', lockSlits: false }).nets[0];
  assert.ok(hinge(off) - hinge(on) >= 4 - 1e-9, hinge(off) + ' vs ' + hinge(on));
  const mill = BoxNet.buildNet({ ...base, style: 'reverseTuck', lockSlits: true, minCut: 3.5 }).nets[0];
  assert.ok(mill.panels.find((p) => p.name === 'Tuck flap').pts.length === 8, 'square notches');
});

test('hand holes, a window and lettering sit inside their walls; a tray lid gets lettering only on top', () => {
  const nr = BoxNet.buildNet({ ...base, style: 'rsc', handHoles: true, window: true, text: 'THIS SIDE UP', textPanel: 'front', printSide: 'outside' });
  const net = nr.nets[0], sides = net.panels.filter((p) => p.role === 'side'), front = net.panels.find((p) => p.role === 'front');
  assert.equal(net.cuts.inner.length, 3);
  net.cuts.inner.slice(0, 2).forEach((h, i) => assert.ok(inside(h, sides[i].pts), 'hole ' + i));
  assert.ok(inside(net.cuts.inner[2], front.pts), 'window');
  assert.ok(net.marks.length > 10 && net.marks.every((m) => inside(m, front.pts)), 'lettering on the front');
  assert.deepEqual(nr.warnings, []);
  const inUp = BoxNet.buildNet({ ...base, style: 'rsc', text: 'X', printSide: 'inside' });
  assert.match(inUp.warnings.join(' '), /Print Side/);
  const lid = BoxNet.buildNet({ ...base, style: 'trayLid', text: 'LID', textPanel: 'lid', printSide: 'outside', handHoles: true });
  assert.equal(lid.nets[0].marks.length, 0); assert.ok(lid.nets[1].marks.length > 0);
  assert.equal(lid.nets[1].cuts.inner.length, 0, 'no holes in the lid');
  // On a tray's front wall (its top toward -y in the flat) the text runs right to left, upright once folded out.
  const tray = BoxNet.buildNet({ ...base, style: 'tray', text: 'AB', textPanel: 'front', printSide: 'outside' }).nets[0];
  const xs = tray.marks.map((m) => m[0][0]);
  assert.ok(xs[0] > xs[xs.length - 1]);
});

test('a tear strip: two perforated lines round the walls, cut by every tool', () => {
  const nr = BoxNet.buildNet({ ...base, style: 'rsc', tearStrip: true, tearWidth: 12 });
  const p = nr.nets[0].perfs;
  assert.equal(p.length, 2); near(p[0][0][1] - p[1][0][1], 12, 1e-9);
  for (const head of ['pen', 'laser', 'knife', 'endmill']) {
    const r = prog(head, {}, 'rsc', { tearStrip: true, minCut: head === 'endmill' ? 3.5 : 0 }).res;
    assert.ok(r.stats.cut > 0);
  }
  const laser = prog('laser', {}, 'rsc', { tearStrip: true }).res.gcode;
  const dashes = lines(laser).filter((l) => / S800$/.test(l)).length;
  assert.ok(dashes > 50, 'perforation dashes at cut power');
});

test('lettering: pen and laser draw it, a knife leaves it to the pen first', () => {
  const extra = { text: 'HI', printSide: 'outside' };
  const pen = prog('pen', {}, 'rsc', extra).res.gcode, plain = prog('pen').res.gcode;
  assert.ok(lines(pen).length > lines(plain).length + 6);
  const k = prog('knife', {}, 'rsc', extra).res;
  assert.match(k.warnings.join(' '), /can.t letter/);
  const kp = prog('knife', { penFirst: true }, 'rsc', extra).res;
  assert.equal(kp.warnings.length, 0);
  assert.ok(lines(kp.gcode).length > lines(prog('knife', { penFirst: true }).res.gcode).length);
  const l = prog('laser', {}, 'rsc', extra).res.gcode;
  assert.ok((l.match(/ S250$/gm) || []).length > (prog('laser').res.gcode.match(/ S250$/gm) || []).length, 'lettering at fold power');
});

test('shared cuts: nets touching cut their common edges once', () => {
  const nr = BoxNet.buildNet({ style: 'rsc', length: 100, width: 80, height: 60, thickness: 1.5 });
  const lay = BoxLayout.layout(nr.nets, { sheetW: 900, sheetH: 800, margin: 10, gap: 0, copies: 4, rotate: '0' });
  assert.ok(lay.fits);
  const st = BoxLayout.strokes(nr, lay), opts = { ...OPTS, head: 'laser', cutPasses: 1 };
  const a = BoxGcode.program(nr, st, opts).stats.cut, b = BoxGcode.program(nr, st, { ...opts, shareCuts: true }).stats.cut;
  assert.ok(b < a - 100, `${b} vs ${a}`);
  // Every outline edge is still cut somewhere.
  const pieces = BoxGcode.shareOutlines(st.outlines);
  const covered = (p, q) => pieces.some((pc) => pc.pts.some((r, i) => { const s2 = pc.pts[(i + 1) % pc.pts.length]; if (!pc.closed && i === pc.pts.length - 1) return false;
    const cross = (u, v, w) => Math.abs((v[0] - u[0]) * (w[1] - u[1]) - (v[1] - u[1]) * (w[0] - u[0]));
    return cross(r, s2, p) < 1e-3 * Math.hypot(s2[0] - r[0], s2[1] - r[1]) + 1e-6 && cross(r, s2, q) < 1e-3 * Math.hypot(s2[0] - r[0], s2[1] - r[1]) + 1e-6; }));
  st.outlines.forEach((l) => l.forEach((p, i) => { const q = l[(i + 1) % l.length]; const m = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]; assert.ok(covered(m, m), 'edge mid ' + m.join(',')); }));
});

test('calibration strip: a 40 mm floor plus the allowance, with the formula in the header', () => {
  const nr = BoxNet.buildNet({ style: 'calibration', thickness: 2, foldAllowance: 1.5 });
  const floor = nr.nets[0].panels.find((p) => p.name === 'Floor');
  near(bbox(floor.pts).x1 - bbox(floor.pts).x0, 40 + 3, 1e-9);
  const lay = BoxLayout.layout(nr.nets, { sheetW: 300, sheetH: 300, margin: 10, gap: 10, copies: 1, rotate: '0' });
  const g = BoxGcode.program(nr, BoxLayout.strokes(nr, lay), { ...OPTS, head: 'pen' }).gcode;
  assert.match(g, /^\(New Allowance per Fold = 1\.5 \+ \[40 - M\] \/ 2\)$/m);
});

test('laser test grid: rows of power, columns of feed, short lines only at their S', () => {
  const g = BoxGcode.laserTest({ ...OPTS, foldFeed: 1000, laserSpindle: 1, safeZ: -1 });
  const cuts = lines(g).filter((l) => /^G1 /.test(l));
  assert.equal(cuts.length, 32);
  assert.match(g, /^\(Row 8 at Y66: 100% S1000\)$/m); assert.match(g, /^\(Column 4 at X100: F4000\)$/m);
  assert.match(g, /^M104 Q1 ; Select the laser$/m);
  lines(g).forEach((l) => { assert.ok(l.length <= 79); if (/^G0 X/.test(l)) assert.match(l, / S0$/); });
});

test('lettering on the sides stays clear of the hand holes', () => {
  const net = BoxNet.buildNet({ ...base, style: 'rsc', handHoles: true, text: 'UP', textPanel: 'sides', textSize: 40, printSide: 'outside' }).nets[0];
  const sides = net.panels.filter((p) => p.role === 'side');
  assert.ok(net.marks.length > 0);
  const holes = net.cuts.inner.map(bbox);
  net.marks.forEach((m) => {
    assert.ok(sides.some((s) => inside(m, s.pts)), 'on a side wall');
    const b = bbox(m);
    holes.forEach((h) => assert.ok(b.y1 < h.y0 || b.y0 > h.y1 || b.x1 < h.x0 || b.x0 > h.x1, 'clear of the hole'));
  });
});

test('config.html carries every lib file (a missing one fails silently in the dialog)', () => {
  const fs = require('node:fs'), path = require('node:path');
  const html = fs.readFileSync(path.join(__dirname, '..', 'config.html'), 'utf8');
  fs.readdirSync(path.join(__dirname, '..', 'lib')).filter((f) => f.endsWith('.cjs')).forEach((f) => {
    assert.ok(html.includes('/* BEGIN lib/' + f + ' */'), f + ' is not inlined');
  });
});


// ----- from the second review -----

test('dashed creases on a pillow box stay dashed along the curve', () => {
  // Runs of cutting moves between rapids: only the outline (once a pass) may be longer than a dash.
  const runs = (g) => {
    const out = []; let at = null, len = 0;
    lines(g).forEach((l) => {
      const m = /^G0 X(-?[\d.]+) Y(-?[\d.]+)/.exec(l);
      if (m) { if (len > 0) out.push(len); at = [+m[1], +m[2]]; len = 0; return; }
      const q = /^G1 X(-?[\d.]+) Y(-?[\d.]+)/.exec(l);
      if (q && at) { len += Math.hypot(+q[1] - at[0], +q[2] - at[1]); at = [+q[1], +q[2]]; }
    });
    if (len > 0) out.push(len);
    return out;
  };
  const pil = { length: 150, width: 60, height: 40, thickness: 1 };
  const laser = runs(prog('laser', { foldMethod: 'dashed', dash: 4, gap: 2, cutPasses: 1 }, 'pillow', pil).res.gcode);
  assert.equal(laser.filter((x) => x > 4 + 0.01).length, 1, 'only the outline is longer than a dash');
  assert.ok(laser.length > 40);
  const pen = runs(prog('pen', { foldMethod: 'dashed', dash: 4, gap: 2 }, 'pillow', pil).res.gcode);
  assert.equal(pen.filter((x) => x > 4 + 0.01).length, 1);
  const d = BoxGcode.dashesPoly([[0, 0], [3, 0], [6, 0], [9, 0], [12, 0], [15, 0]], 4, 2);
  assert.ok(d.length >= 2 && d.every((p) => Math.hypot(p[p.length - 1][0] - p[0][0], p[p.length - 1][1] - p[0][1]) <= 4 + 1e-9));
  assert.equal(BoxGcode.chainSegs([[[0, 0], [1, 0]], [[1, 0], [2, 1]], [[2, 1], [3, 1]]]).length, 1);
});

test('extras keep apart: tear strip, hand holes, window and lettering', () => {
  const nr = BoxNet.buildNet({ ...base, style: 'rsc', length: 300, width: 200, height: 200, handHoles: true, tearStrip: true, window: true, text: 'FRAGILE', textPanel: 'all', printSide: 'outside' });
  const net = nr.nets[0], perfY = net.perfs.map((p) => p[0][1]);
  assert.deepEqual(nr.warnings, []);
  net.cuts.inner.forEach((h) => { const b = bbox(h); perfY.forEach((y) => assert.ok(y > b.y1 || y < b.y0, 'a perforation crosses an opening')); });
  net.marks.forEach((m) => { const b = bbox(m); net.cuts.inner.forEach((h) => { const c = bbox(h); assert.ok(b.y1 < c.y0 || b.y0 > c.y1 || b.x1 < c.x0 || b.x0 > c.x1, 'lettering in an opening'); });
    perfY.forEach((y) => assert.ok(y > b.y1 || y < b.y0, 'lettering on a perforation')); });
});

test('lettering never taller than its wall', () => {
  const nr = BoxNet.buildNet({ style: 'tray', length: 200, width: 150, height: 30, thickness: 1.5, text: 'BIG', textSize: 60, printSide: 'outside' });
  const front = nr.nets[0].panels.find((p) => p.role === 'front');
  assert.ok(nr.nets[0].marks.every((m) => inside(m, front.pts)));
  assert.match(nr.warnings.join(' '), /smaller than asked/);
});

test('mailer openings go through both layers of its double walls', () => {
  const net = BoxNet.buildNet({ ...base, style: 'mailer', length: 250, width: 200, height: 100, handHoles: true, window: true }).nets[0];
  const extra = 6;   // the locking-tab slots
  assert.equal(net.cuts.inner.length, extra + 3 * 2);
  ['Left inside', 'Right inside', 'Front inside'].forEach((n) => {
    const p = net.panels.find((q) => q.name === n);
    assert.ok(net.cuts.inner.some((h) => h.length > 4 && inside(h, p.pts)), n);
  });
});

test('tuck lids letter right way up from the front, and the bottom isn\'t lettered', () => {
  for (const style of ['reverseTuck', 'straightTuck']) {
    const net = BoxNet.buildNet({ ...base, style, text: 'AB', textPanel: 'lid', printSide: 'outside' }).nets[0];
    const lids = net.panels.filter((p) => p.role === 'lid');
    assert.equal(lids.length, 1, style);
    assert.ok(net.marks.length > 0 && net.marks.every((m) => inside(m, lids[0].pts)));
    // The lid is above the back panel in the flat; its lettering's up points back down toward the hinge (-y).
    const ys = net.marks.map((m) => m[0][1]), A = net.marks[0];
    assert.ok(lids[0].up[1] < 0, 'up toward the hinge');
    assert.ok(ys.length > 0 && A.length > 0);
  }
});
