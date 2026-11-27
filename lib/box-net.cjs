// Folding Box Maker: box nets. Pure functions, no DOM; used by config.html
// (copied in between BEGIN/END markers) and by the tests. All sizes in mm.
//
// A style builds its panels: polygons in the flat sheet (x right, y up), each
// with a parent panel and the angle it folds by. An edge two panels share is a
// fold; an edge only one panel has is a cut. So slots, notches and trims come
// out right by themselves, and the folds double as the hinges the folded view
// turns about. Extra cuts (slits, slots for locking tabs) are added as loops.
var BoxNet = (function () {
  'use strict';

  var EPS = 1e-6;
  var STYLES = {
    rsc: { name: 'Regular slotted carton', code: 'FEFCO 0201' },
    tray: { name: 'Tray', code: 'FEFCO 0300 family' },
    trayLid: { name: 'Tray with lid', code: 'FEFCO 0320 style' },
    reverseTuck: { name: 'Reverse tuck end', code: 'ECMA A20' },
    straightTuck: { name: 'Straight tuck end', code: 'ECMA A15' },
    mailer: { name: 'Mailer', code: 'FEFCO 0427 style' }
  };
  // Material presets: thickness (mm) and the fold method each tool starts with.
  var MATERIALS = {
    paper: { name: 'Paper', t: 0.1 },
    cardstock: { name: 'Cardstock', t: 0.3 },
    paperboard: { name: 'Paperboard (cereal box)', t: 0.5 },
    chipboard: { name: 'Chipboard', t: 1.5 },
    eFlute: { name: 'Corrugated E flute', t: 1.6, corrugated: true },
    bFlute: { name: 'Corrugated B flute', t: 3, corrugated: true },
    cFlute: { name: 'Corrugated C flute', t: 4, corrugated: true },
    doubleWall: { name: 'Corrugated double wall', t: 7, corrugated: true }
  };

  var DEFAULTS = {
    style: 'rsc', sizeIs: 'inside', length: 200, width: 150, height: 100,
    thickness: 3, foldAllowance: 1, slot: 0, joint: 'tape', tabWidth: 0, tabTaper: 20,
    lidHeight: 0, clearance: 1, tuckDepth: 0, flapGap: 0, minCut: 0
  };

  function num(v, d) { v = Number(v); return isFinite(v) ? v : d; }
  function rect(x0, y0, x1, y1) { return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]; }
  function area(pts) {
    var s = 0;
    for (var i = 0; i < pts.length; i++) { var a = pts[i], b = pts[(i + 1) % pts.length]; s += a[0] * b[1] - b[0] * a[1]; }
    return s / 2;
  }
  function ccw(pts) { return area(pts) < 0 ? pts.slice().reverse() : pts; }

  // Settings read and checked: numbers, sensible ranges, mm. Throws a plain
  // message for what can't make a box.
  function readInputs(raw) {
    var o = {}, k;
    for (k in DEFAULTS) o[k] = DEFAULTS[k];
    for (k in raw || {}) if (raw[k] !== undefined && raw[k] !== null && raw[k] !== '') o[k] = raw[k];
    if (!STYLES[o.style]) o.style = 'rsc';
    ['length', 'width', 'height', 'thickness', 'foldAllowance', 'slot', 'tabWidth', 'tabTaper', 'lidHeight', 'clearance', 'tuckDepth', 'flapGap', 'minCut']
      .forEach(function (key) { o[key] = num(o[key], DEFAULTS[key]); });
    if (!(o.thickness > 0) || o.thickness > 20) throw new Error('Thickness must be more than 0 and at most 20 mm');
    if (o.foldAllowance < 0 || o.foldAllowance > 4) throw new Error('Allowance per fold must be 0 to 4 thicknesses');
    o.joint = o.joint === 'glue' ? 'glue' : 'tape';
    o.sizeIs = o.sizeIs === 'outside' ? 'outside' : 'inside';
    o.tabTaper = Math.max(0, Math.min(45, o.tabTaper));
    var t = o.thickness;
    // Outside sizes: what the walls add (two layers each side for L and W; the
    // flaps' layers top and bottom for H).
    var add = outsideAdds(o.style, t);
    if (o.sizeIs === 'outside') { o.length -= add.L; o.width -= add.W; o.height -= add.H; }
    ['length', 'width', 'height'].forEach(function (key) {
      if (!(o[key] > 3 * t) || !(o[key] >= 5)) throw new Error(cap(key) + ' is too small for this material (inside ' + fmt(o[key]) + ' mm)');
      if (o[key] > 3000) throw new Error(cap(key) + ' must be at most 3000 mm');
    });
    o.a = o.foldAllowance * t;
    if (!(o.slot > 0)) o.slot = Math.max(1, 2 * t);
    // Flaps are trimmed by half the slot each side: an end mill needs that half
    // at least as wide as its cut, or the gap is never cut open.
    if (o.minCut > 0) o.slot = Math.max(o.slot, 2 * o.minCut);
    if (!(o.tabWidth > 0)) o.tabWidth = Math.max(10, Math.min(35, 8 + 7 * t));
    if (!(o.tuckDepth > 0)) o.tuckDepth = Math.max(8, Math.min(25, 0.45 * o.width));
    if (!(o.lidHeight > 0)) o.lidHeight = Math.round(Math.min(o.height, Math.max(15, o.height / 3)));
    o.lidHeight = Math.min(o.lidHeight, o.height);
    if (!(o.clearance >= 0)) o.clearance = 1;
    return o;
  }
  function outsideAdds(style, t) {
    if (style === 'rsc') return { L: 2 * t, W: 2 * t, H: 4 * t };
    if (style === 'mailer') return { L: 4 * t, W: 4 * t, H: 2 * t };
    if (style === 'tray' || style === 'trayLid') return { L: 2 * t, W: 2 * t, H: t };
    return { L: 2 * t, W: 2 * t, H: 2 * t };
  }
  function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
  function fmt(v) { return String(Math.round(v * 100) / 100); }

  // ----- styles: each returns { panels: [{ name, pts, parent, angle }], extraCuts: [loop], notes } -----

  function rscPanels(o) {
    var a = o.a, s = o.slot, P = [o.length + a, o.width + a, o.length + a, o.width + a];
    var Hb = o.height + 2 * a, F = (o.width + a) / 2 - o.flapGap / 2;
    var xs = [0]; P.forEach(function (w) { xs.push(xs[xs.length - 1] + w); });
    var panels = [], names = ['Front', 'Side', 'Back', 'Side'];
    for (var i = 0; i < 4; i++) {
      panels.push({ name: names[i], pts: rect(xs[i], F, xs[i + 1], F + Hb), parent: i ? i - 1 : -1, angle: 90 });
    }
    for (i = 0; i < 4; i++) {
      var x0 = xs[i] + s / 2, x1 = xs[i + 1] - s / 2, long = i % 2 === 0;
      panels.push({ name: (long ? 'Outer' : 'Inner') + ' flap', pts: rect(x0, 0, x1, F), parent: i, angle: long ? 89 : 90 });
      panels.push({ name: (long ? 'Outer' : 'Inner') + ' flap', pts: rect(x0, F + Hb, x1, 2 * F + Hb), parent: i, angle: long ? 89 : 90 });
    }
    if (o.joint === 'glue') panels.push({ name: 'Glue tab', pts: tabPoly(0, F, F + Hb, o.tabWidth, o.tabTaper, -1), parent: 0, angle: 90 });
    return { panels: panels, extraCuts: [], body: { width: xs[4], height: Hb, flap: F } };
  }
  // A tab on a vertical hinge at x from y0 to y1, sticking out to side (-1 left).
  function tabPoly(x, y0, y1, w, taperDeg, side) {
    var d = Math.min(w * Math.tan(taperDeg * Math.PI / 180), (y1 - y0) / 3);
    return [[x, y0], [x + side * w, y0 + d], [x + side * w, y1 - d], [x, y1]];
  }

  function trayPanels(o, L, W, H, prefix, withCorners) {
    var a = o.a, BL = L + a, BW = W + a, h = H + a, s = o.slot, p = prefix || '';
    var panels = [
      { name: p + 'Base', pts: rect(0, 0, BL, BW), parent: -1, angle: 0 },
      { name: p + 'Front', pts: rect(0, -h, BL, 0), parent: 0, angle: 90 },
      { name: p + 'Back', pts: rect(0, BW, BL, BW + h), parent: 0, angle: 90 },
      { name: p + 'Left', pts: rect(-h, 0, 0, BW), parent: 0, angle: 90 },
      { name: p + 'Right', pts: rect(BL, 0, BL + h, BW), parent: 0, angle: 90 }
    ];
    if (withCorners) {
      // Corner flaps on the front and back walls' ends: they fold in behind the
      // side walls (glued or taped there). Narrower than the side wall's depth.
      var cf = Math.max(5, Math.min(h * 0.9, BW / 2 - s)), g = s / 2, d = Math.min(cf * 0.35, h / 4);
      var fl = function (x, side, yBase, dir) {
        // yBase: the wall's edge at the base; dir: -1 front (wall goes down), +1 back.
        var yA = yBase + dir * g, yB = yBase + dir * h;
        return [[x, yA], [x + side * cf, yA + dir * d], [x + side * cf, yB - dir * d], [x, yB]];
      };
      panels.push({ name: p + 'Corner flap', pts: fl(0, -1, 0, -1), parent: 1, angle: 90 });
      panels.push({ name: p + 'Corner flap', pts: fl(BL, 1, 0, -1), parent: 1, angle: 90 });
      panels.push({ name: p + 'Corner flap', pts: fl(0, -1, BW, 1), parent: 2, angle: 90 });
      panels.push({ name: p + 'Corner flap', pts: fl(BL, 1, BW, 1), parent: 2, angle: 90 });
    }
    return { panels: panels, extraCuts: [] };
  }

  function tuckPanels(o, reverse) {
    var a = o.a, s = o.slot, t = o.thickness;
    var P = [o.length + a, o.width + a, o.length + a, o.width + a], C = o.width + a, Hb = o.height + 2 * a;
    var tk = o.tuckDepth, dust = Math.min(C * 0.55, Hb * 0.45);
    var y0 = C + tk, y1 = y0 + Hb;                      // the body, above the bottom closure
    var xs = [0]; P.forEach(function (w) { xs.push(xs[xs.length - 1] + w); });
    var panels = [], names = ['Front', 'Side', 'Back', 'Side'];
    for (var i = 0; i < 4; i++) panels.push({ name: names[i], pts: rect(xs[i], y0, xs[i + 1], y1), parent: i ? i - 1 : -1, angle: 90 });
    // Top: closure on the back panel (2), its tuck, dust flaps on the sides.
    addClosure(panels, 2, xs[2], xs[3], y1, 1, C, tk, t);
    // Bottom: on the front (reverse tuck) or the back (straight tuck).
    var bi = reverse ? 0 : 2;
    addClosure(panels, bi, xs[bi], xs[bi + 1], y0, -1, C, tk, t);
    [1, 3].forEach(function (k) {
      panels.push({ name: 'Dust flap', pts: dustPoly(xs[k] + s / 2, xs[k + 1] - s / 2, y1, 1, dust), parent: k, angle: 90 });
      panels.push({ name: 'Dust flap', pts: dustPoly(xs[k] + s / 2, xs[k + 1] - s / 2, y0, -1, dust), parent: k, angle: 90 });
    });
    if (o.joint === 'glue') panels.push({ name: 'Glue tab', pts: tabPoly(0, y0, y1, o.tabWidth, o.tabTaper, -1), parent: 0, angle: 90 });
    return { panels: panels, extraCuts: [] };
  }
  function addClosure(panels, parent, x0, x1, y, dir, C, tk, t) {
    var idx = panels.length, e = Math.max(t, 0.5), ch = Math.max(0, Math.min(tk * 0.45, (x1 - x0 - 2 * e) / 2 - 1));
    if (x1 - x0 - 2 * e < 3) throw new Error('The box is too narrow for its tuck flaps at this thickness');
    panels.push({ name: 'Closure', pts: ccw([[x0, y], [x1, y], [x1, y + dir * C], [x0, y + dir * C]]), parent: parent, angle: 90 });
    var yt = y + dir * C;
    panels.push({ name: 'Tuck flap', pts: ccw([[x0 + e, yt], [x1 - e, yt], [x1 - e - ch, yt + dir * tk], [x0 + e + ch, yt + dir * tk]]), parent: idx, angle: 90 });
  }
  function dustPoly(x0, x1, y, dir, h) {
    var b = Math.min(h * 0.6, (x1 - x0) * 0.4);
    return ccw([[x0, y], [x1, y], [x1, y + dir * h * 0.55], [x1 - b, y + dir * h], [x0, y + dir * h]]);
  }

  function mailerPanels(o) {
    var a = o.a, t = o.thickness, s = o.slot;
    var BL = o.length + a, BW = o.width + a, h = o.height + a, hi = h - t;
    // Locking tabs go on straight through slots in the base: as long as the board is thick.
    var lw = Math.max(6, Math.min(25, BL / 5, BW / 5)), tl = Math.max(1, t);
    var ear = Math.max(5, h - t - s), g = s / 2, d = Math.min(ear * 0.35, h / 4);
    var panels = [
      { name: 'Base', pts: rect(0, 0, BL, BW), parent: -1, angle: 0 },                                 // 0
      { name: 'Front', pts: rect(0, -h, BL, 0), parent: 0, angle: 90 },                                // 1
      { name: 'Front inside', pts: rect(0, -h - hi, BL, -h), parent: 1, angle: 178 },                  // 2
      { name: 'Left', pts: rect(-h, 0, 0, BW), parent: 0, angle: 90 },                                 // 3
      { name: 'Left inside', pts: rect(-h - hi, 0, -h, BW), parent: 3, angle: 178 },                   // 4
      { name: 'Right', pts: rect(BL, 0, BL + h, BW), parent: 0, angle: 90 },                           // 5
      { name: 'Right inside', pts: rect(BL + h, 0, BL + h + hi, BW), parent: 5, angle: 178 },          // 6
      { name: 'Back', pts: rect(0, BW, BL, BW + h), parent: 0, angle: 90 },                            // 7
      { name: 'Lid', pts: rect(0, BW + h, BL, 2 * BW + h - 2 * t), parent: 7, angle: 90 }             // 8
    ];
    // The lid's front tuck folds down inside the double front wall (2t in).
    var yT = 2 * BW + h - 2 * t, tk = Math.max(5, Math.min(hi - 1, 40)), e = Math.max(t, 0.5) + s / 2, ch = Math.min(tk * 0.45, BL / 4);
    panels.push({ name: 'Tuck flap', pts: [[e, yT], [BL - e, yT], [BL - e - ch, yT + tk], [e + ch, yT + tk]], parent: 8, angle: 90 });
    // Ears: on the front and back walls' ends, folding in between the side walls' layers.
    var earPoly = function (x, side, yBase, dir) {
      var yA = yBase + dir * g, yB = yBase + dir * h;
      return ccw([[x, yA], [x + side * ear, yA + dir * d], [x + side * ear, yB - dir * d], [x, yB]]);
    };
    panels.push({ name: 'Ear', pts: earPoly(0, -1, 0, -1), parent: 1, angle: 90 });
    panels.push({ name: 'Ear', pts: earPoly(BL, 1, 0, -1), parent: 1, angle: 90 });
    panels.push({ name: 'Ear', pts: earPoly(0, -1, BW, 1), parent: 7, angle: 90 });
    panels.push({ name: 'Ear', pts: earPoly(BL, 1, BW, 1), parent: 7, angle: 90 });
    // Locking tabs on the inside walls' far edges, into slots in the base.
    var extra = [], sw = Math.max(lw + 1, o.minCut), sh = Math.max(t + 0.5, o.minCut);
    var tabsX = [BL * 0.3, BL * 0.7], tabsY = [BW * 0.3, BW * 0.7];
    tabsX.forEach(function (cx) {
      panels.push({ name: 'Locking tab', pts: rect(cx - lw / 2, -h - hi - tl, cx + lw / 2, -h - hi), parent: 2, angle: 0 });
      extra.push(rect(cx - sw / 2, t, cx + sw / 2, t + sh));
    });
    tabsY.forEach(function (cy) {
      panels.push({ name: 'Locking tab', pts: rect(-h - hi - tl, cy - lw / 2, -h - hi, cy + lw / 2), parent: 4, angle: 0 });
      extra.push(rect(t, cy - sw / 2, t + sh, cy + sw / 2));
      panels.push({ name: 'Locking tab', pts: rect(BL + h + hi, cy - lw / 2, BL + h + hi + tl, cy + lw / 2), parent: 6, angle: 0 });
      extra.push(rect(BL - t - sh, cy - sw / 2, BL - t, cy + sw / 2));
    });
    return { panels: panels, extraCuts: extra };
  }

  // ----- from panels to lines -----

  function key(p) { return Math.round(p[0] * 1e5) + ',' + Math.round(p[1] * 1e5); }
  function onSeg(p, a, b) {
    var dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy;
    if (L2 < EPS) return false;
    var u = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2;
    if (u <= 1e-9 || u >= 1 - 1e-9) return false;
    var cx = a[0] + u * dx - p[0], cy = a[1] + u * dy - p[1];
    return cx * cx + cy * cy < 1e-10;
  }
  // Every panel edge split at every vertex lying on it, then sorted into folds
  // (shared by two panels) and cuts (one panel's only).
  function classify(panels) {
    var verts = [];
    panels.forEach(function (p) { p.pts.forEach(function (q) { verts.push(q); }); });
    var map = {};
    panels.forEach(function (p, pi) {
      for (var i = 0; i < p.pts.length; i++) {
        var a = p.pts[i], b = p.pts[(i + 1) % p.pts.length];
        var cuts = [];
        verts.forEach(function (v) { if (onSeg(v, a, b)) cuts.push(v); });
        var dx = b[0] - a[0], dy = b[1] - a[1];
        cuts.sort(function (u, v) { return ((u[0] - a[0]) * dx + (u[1] - a[1]) * dy) - ((v[0] - a[0]) * dx + (v[1] - a[1]) * dy); });
        var pts = [a].concat(cuts, [b]);
        for (var j = 0; j + 1 < pts.length; j++) {
          var p0 = pts[j], p1 = pts[j + 1];
          if (Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) < 1e-6) continue;
          var k0 = key(p0), k1 = key(p1), k = k0 < k1 ? k0 + '|' + k1 : k1 + '|' + k0;
          (map[k] = map[k] || { a: p0, b: p1, panels: [] }).panels.push(pi);
        }
      }
    });
    var folds = [], cuts = [];
    Object.keys(map).forEach(function (k) {
      var e = map[k];
      if (e.panels.length >= 2) folds.push({ a: e.a, b: e.b, panels: e.panels.slice(0, 2) });
      else cuts.push({ a: e.a, b: e.b, panel: e.panels[0] });
    });
    return { folds: folds, cuts: cuts };
  }
  // Cut edges joined into closed loops (each a list of points, first not repeated).
  function chainLoops(segs) {
    var adj = {}, used = [], loops = [], open = [];
    segs.forEach(function (s, i) {
      [key(s.a), key(s.b)].forEach(function (k) { (adj[k] = adj[k] || []).push(i); });
    });
    for (var i = 0; i < segs.length; i++) {
      if (used[i]) continue;
      used[i] = true;
      var start = segs[i].a, pts = [segs[i].a, segs[i].b], cur = segs[i].b, closed = false;
      for (var guard = 0; guard < segs.length + 2; guard++) {
        if (key(cur) === key(start)) { closed = true; pts.pop(); break; }
        var next = (adj[key(cur)] || []).filter(function (j) { return !used[j]; })[0];
        if (next === undefined) break;
        used[next] = true;
        var s = segs[next];
        cur = key(s.a) === key(cur) ? s.b : s.a;
        pts.push(cur);
      }
      (closed ? loops : open).push(simplify(pts, closed));
    }
    return { loops: loops, open: open };
  }
  // Points on a straight run dropped.
  function simplify(pts, closed) {
    var out = [];
    for (var i = 0; i < pts.length; i++) {
      var p = pts[(i - 1 + pts.length) % pts.length], c = pts[i], n = pts[(i + 1) % pts.length];
      if ((closed || (i > 0 && i < pts.length - 1)) &&
          Math.abs((c[0] - p[0]) * (n[1] - c[1]) - (c[1] - p[1]) * (n[0] - c[0])) < 1e-9) continue;
      out.push(c);
    }
    return out;
  }
  // Folds on one line that touch are joined into one stroke.
  function mergeFolds(folds) {
    var segs = folds.map(function (f) { return { a: f.a, b: f.b }; }), merged = true;
    while (merged) {
      merged = false;
      for (var i = 0; i < segs.length && !merged; i++) {
        for (var j = i + 1; j < segs.length && !merged; j++) {
          var s = segs[i], r = segs[j], pairs = [[s.a, s.b, r.a, r.b], [s.a, s.b, r.b, r.a], [s.b, s.a, r.a, r.b], [s.b, s.a, r.b, r.a]];
          for (var q = 0; q < 4; q++) {
            var p = pairs[q];   // p[1] === p[2]: join p[0] -> p[3] when straight
            if (key(p[1]) !== key(p[2])) continue;
            var cross = (p[1][0] - p[0][0]) * (p[3][1] - p[1][1]) - (p[1][1] - p[0][1]) * (p[3][0] - p[1][0]);
            var dot = (p[1][0] - p[0][0]) * (p[3][0] - p[1][0]) + (p[1][1] - p[0][1]) * (p[3][1] - p[1][1]);
            if (Math.abs(cross) < 1e-9 && dot > 0) { segs[i] = { a: p[0], b: p[3] }; segs.splice(j, 1); merged = true; break; }
          }
        }
      }
    }
    return segs;
  }

  // The net for the inputs: { style, inputs, nets: [{ name, panels, cuts: { outline, inner }, folds, hinges, bbox, size }] }.
  function buildNet(raw) {
    var o = readInputs(raw), parts;
    if (o.style === 'rsc') parts = [{ name: 'Box', p: rscPanels(o) }];
    else if (o.style === 'tray') parts = [{ name: 'Tray', p: trayPanels(o, o.length, o.width, o.height, '', o.joint === 'glue') }];
    else if (o.style === 'trayLid') {
      var lidIn = { L: o.length + 2 * o.thickness + o.clearance, W: o.width + 2 * o.thickness + o.clearance };
      parts = [{ name: 'Base', p: trayPanels(o, o.length, o.width, o.height, '', o.joint === 'glue') },
        { name: 'Lid', p: trayPanels(o, lidIn.L, lidIn.W, o.lidHeight, '', o.joint === 'glue'), lidInside: lidIn }];
    } else if (o.style === 'reverseTuck') parts = [{ name: 'Box', p: tuckPanels(o, true) }];
    else if (o.style === 'straightTuck') parts = [{ name: 'Box', p: tuckPanels(o, false) }];
    else parts = [{ name: 'Box', p: mailerPanels(o) }];
    var nets = parts.map(function (part) { return finish(part.name, part.p, o); });
    return { style: o.style, styleName: STYLES[o.style].name, code: STYLES[o.style].code, inputs: o, nets: nets, outside: outsideOf(o) };
  }
  function outsideOf(o) {
    var add = outsideAdds(o.style, o.thickness);
    return { length: o.length + add.L, width: o.width + add.W, height: o.height + add.H };
  }
  function finish(name, p, o) {
    // Shift so the net's lower left corner is at 0, 0.
    var all = [];
    p.panels.forEach(function (q) { q.pts = ccw(q.pts); all = all.concat(q.pts); });
    p.extraCuts.forEach(function (l) { all = all.concat(l); });
    var minX = Math.min.apply(null, all.map(function (q) { return q[0]; }));
    var minY = Math.min.apply(null, all.map(function (q) { return q[1]; }));
    var sh = function (q) { return [q[0] - minX, q[1] - minY]; };
    p.panels.forEach(function (q) { q.pts = q.pts.map(sh); });
    var extra = p.extraCuts.map(function (l) { return l.map(sh); });
    var cls = classify(p.panels);
    var chained = chainLoops(cls.cuts);
    var loops = chained.loops.map(function (l) { return ccw(l); });
    loops.sort(function (u, v) { return Math.abs(area(v)) - Math.abs(area(u)); });
    if (!loops.length || chained.open.length) throw new Error('The box is too small for its flaps and tabs at this thickness');
    var outline = loops[0], inner = loops.slice(1).concat(extra);
    var maxX = 0, maxY = 0;
    p.panels.forEach(function (q) { q.pts.forEach(function (r) { maxX = Math.max(maxX, r[0]); maxY = Math.max(maxY, r[1]); }); });
    return {
      name: name, panels: p.panels, folds: mergeFolds(cls.folds), hinges: cls.folds,
      cuts: { outline: outline, inner: inner, open: chained.open },
      size: { w: maxX, h: maxY }
    };
  }

  // ----- folding, for the 3D view and the tests -----

  // Each panel's corners in 3D at a fold progress 0..1: the root panel stays
  // flat, each child turns about its hinge with its parent by angle * progress,
  // toward +z (the box's inside).
  function fold(net, progress) {
    var P = net.panels, mats = new Array(P.length), out = new Array(P.length);
    var hingeOf = function (child, parent) {
      var best = null;
      net.hinges.forEach(function (h) {
        if ((h.panels[0] === child && h.panels[1] === parent) || (h.panels[1] === child && h.panels[0] === parent)) {
          var l = Math.hypot(h.b[0] - h.a[0], h.b[1] - h.a[1]);
          if (!best || l > best.l) best = { a: h.a, b: h.b, l: l };
        }
      });
      return best;
    };
    var get = function (i) {
      if (mats[i]) return mats[i];
      var p = P[i];
      if (p.parent < 0 || p.parent >= P.length) return (mats[i] = ident());
      var pm = get(p.parent), h = hingeOf(i, p.parent);
      if (!h) return (mats[i] = pm);
      var ux = h.b[0] - h.a[0], uy = h.b[1] - h.a[1], ul = Math.hypot(ux, uy);
      ux /= ul; uy /= ul;
      var c = centroid(p.pts), nx = c[0] - h.a[0], ny = c[1] - h.a[1];
      var crossZ = ux * ny - uy * nx;
      var th = (crossZ >= 0 ? 1 : -1) * p.angle * progress * Math.PI / 180;
      return (mats[i] = mul(pm, rotAbout(h.a, [ux, uy, 0], th)));
    };
    for (var i = 0; i < P.length; i++) {
      var m = get(i);
      out[i] = P[i].pts.map(function (q) { return apply(m, [q[0], q[1], 0]); });
    }
    return out;
  }
  function centroid(pts) {
    var x = 0, y = 0;
    pts.forEach(function (p) { x += p[0]; y += p[1]; });
    return [x / pts.length, y / pts.length];
  }
  function ident() { return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]; }
  // 3x4 matrices [r00 r01 r02 tx; r10 ... ty; r20 ... tz].
  function mul(A, B) {
    var R = [];
    for (var r = 0; r < 3; r++) {
      for (var c = 0; c < 4; c++) {
        var v = A[r * 4] * B[c] + A[r * 4 + 1] * B[4 + c] + A[r * 4 + 2] * B[8 + c];
        if (c === 3) v += A[r * 4 + 3];
        R.push(v);
      }
    }
    return R;
  }
  function apply(M, p) {
    return [M[0] * p[0] + M[1] * p[1] + M[2] * p[2] + M[3], M[4] * p[0] + M[5] * p[1] + M[6] * p[2] + M[7], M[8] * p[0] + M[9] * p[1] + M[10] * p[2] + M[11]];
  }
  function rotAbout(o, u, th) {
    var c = Math.cos(th), s = Math.sin(th), x = u[0], y = u[1], z = u[2], C = 1 - c;
    var R = [c + x * x * C, x * y * C - z * s, x * z * C + y * s, 0,
      y * x * C + z * s, c + y * y * C, y * z * C - x * s, 0,
      z * x * C - y * s, z * y * C + x * s, c + z * z * C, 0];
    // translate: R about point o: p' = R(p - o) + o
    var ox = o[0], oy = o[1], oz = 0;
    R[3] = ox - (R[0] * ox + R[1] * oy + R[2] * oz);
    R[7] = oy - (R[4] * ox + R[5] * oy + R[6] * oz);
    R[11] = oz - (R[8] * ox + R[9] * oy + R[10] * oz);
    return R;
  }

  return { STYLES: STYLES, MATERIALS: MATERIALS, DEFAULTS: DEFAULTS, readInputs: readInputs, buildNet: buildNet, fold: fold,
    outsideAdds: outsideAdds, area: area, _internal: { classify: classify, chainLoops: chainLoops, mergeFolds: mergeFolds, rect: rect } };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = BoxNet;
