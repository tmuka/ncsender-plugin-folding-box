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
    hsc: { name: 'Half slotted carton', code: 'FEFCO 0200' },
    fol: { name: 'Full overlap carton', code: 'FEFCO 0203' },
    tray: { name: 'Tray', code: 'FEFCO 0300 family' },
    trayLid: { name: 'Tray with lid', code: 'FEFCO 0320 style' },
    reverseTuck: { name: 'Reverse tuck end', code: 'ECMA A20' },
    straightTuck: { name: 'Straight tuck end', code: 'ECMA A15' },
    mailer: { name: 'Mailer', code: 'FEFCO 0427 style' },
    snapLock: { name: 'Snap-lock bottom carton', code: 'ECMA B-series style' },
    pillow: { name: 'Pillow box', code: 'curved ends', noFold: true },
    dividers: { name: 'Dividers', code: 'slotted partitions', noFold: true },
    calibration: { name: 'Calibration strip', code: 'fold test', hidden: true }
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
    lidHeight: 0, clearance: 1, tuckDepth: 0, flapGap: 0, minCut: 0,
    lockSlits: true, handHoles: false, handHoleW: 0, handHoleH: 0, window: false, windowW: 0, windowH: 0,
    tearStrip: false, tearPos: 0, tearWidth: 0, printSide: 'inside', text: '', textSize: 0, textPanel: 'front',
    rows: 2, cols: 3
  };
  var TEXT_PANELS = ['front', 'back', 'sides', 'all', 'lid'];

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
    ['length', 'width', 'height', 'thickness', 'foldAllowance', 'slot', 'tabWidth', 'tabTaper', 'lidHeight', 'clearance', 'tuckDepth', 'flapGap', 'minCut',
      'handHoleW', 'handHoleH', 'windowW', 'windowH', 'tearPos', 'tearWidth', 'textSize', 'rows', 'cols']
      .forEach(function (key) { o[key] = num(o[key], DEFAULTS[key]); });
    ['lockSlits', 'handHoles', 'window', 'tearStrip'].forEach(function (key) { o[key] = o[key] === true || o[key] === 'true'; });
    o.printSide = o.printSide === 'outside' ? 'outside' : 'inside';
    o.textPanel = TEXT_PANELS.indexOf(o.textPanel) >= 0 ? o.textPanel : 'front';
    o.text = String(o.text || '').toUpperCase().replace(/[^A-Z0-9 .%\/+-]/g, '').slice(0, 40).trim();
    o.rows = Math.max(1, Math.min(12, Math.round(o.rows))); o.cols = Math.max(1, Math.min(12, Math.round(o.cols)));
    if (o.style === 'dividers' && o.rows * o.cols < 2) throw new Error('Dividers need at least 2 rows or columns');
    if (!(o.thickness > 0) || o.thickness > 20) throw new Error('Thickness must be more than 0 and at most 20 mm');
    if (o.foldAllowance < 0 || o.foldAllowance > 4) throw new Error('Allowance per fold must be 0 to 4 thicknesses');
    o.joint = o.joint === 'glue' ? 'glue' : 'tape';
    o.sizeIs = o.sizeIs === 'outside' ? 'outside' : 'inside';
    o.tabTaper = Math.max(0, Math.min(45, o.tabTaper));
    var t = o.thickness;
    // Outside sizes: what the walls add (two layers each side for L and W; the
    // flaps' layers top and bottom for H).
    var add = outsideAdds(o.style, t);
    if (o.style === 'calibration') { o.length = 40; o.width = 30; o.height = 25; o.sizeIs = 'inside'; }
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
    if (style === 'fol') return { L: 2 * t, W: 2 * t, H: 6 * t };
    if (style === 'hsc') return { L: 2 * t, W: 2 * t, H: 2 * t };
    if (style === 'pillow' || style === 'dividers' || style === 'calibration') return { L: 0, W: 0, H: 0 };
    if (style === 'mailer') return { L: 4 * t, W: 4 * t, H: 2 * t };
    if (style === 'tray' || style === 'trayLid') return { L: 2 * t, W: 2 * t, H: t };
    return { L: 2 * t, W: 2 * t, H: 2 * t };
  }
  function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
  function fmt(v) { return String(Math.round(v * 100) / 100); }

  // ----- styles: each returns { panels: [{ name, pts, parent, angle }], extraCuts: [loop], notes } -----

  var ROLES = ['front', 'side', 'back', 'side'];
  // RSC (flaps top and bottom meeting in the middle), HSC (bottom flaps only,
  // open top) and FOL (the long flaps the full width, overlapping).
  function rscPanels(o, kind) {
    var a = o.a, s = o.slot, P = [o.length + a, o.width + a, o.length + a, o.width + a];
    var Hb = o.height + (kind === 'hsc' ? a : 2 * a), F = (o.width + a) / 2 - o.flapGap / 2, FL = kind === 'fol' ? o.width + a : F;
    var bottom = FL, xs = [0]; P.forEach(function (w) { xs.push(xs[xs.length - 1] + w); });
    var panels = [], names = ['Front', 'Side', 'Back', 'Side'];
    for (var i = 0; i < 4; i++) {
      panels.push({ name: names[i], pts: rect(xs[i], bottom, xs[i + 1], bottom + Hb), parent: i ? i - 1 : -1, angle: 90, role: ROLES[i], up: [0, 1] });
    }
    for (i = 0; i < 4; i++) {
      var x0 = xs[i] + s / 2, x1 = xs[i + 1] - s / 2, long = i % 2 === 0, fh = long ? FL : F;
      // The long flaps fold last (a hair short of square in the view); full overlap ones one over the other.
      var ang = !long ? 90 : kind === 'fol' ? (i === 0 ? 88 : 89) : 89;
      panels.push({ name: (long ? 'Outer' : 'Inner') + ' flap', pts: rect(x0, bottom - fh, x1, bottom), parent: i, angle: ang });
      if (kind !== 'hsc') panels.push({ name: (long ? 'Outer' : 'Inner') + ' flap', pts: rect(x0, bottom + Hb, x1, bottom + Hb + fh), parent: i, angle: ang });
    }
    if (o.joint === 'glue') panels.push({ name: 'Glue tab', pts: tabPoly(0, bottom, bottom + Hb, o.tabWidth, o.tabTaper, -1), parent: 0, angle: 90 });
    return { panels: panels, extraCuts: [], body: { x0: 0, x1: xs[4], y0: bottom, y1: bottom + Hb } };
  }
  // A tab on a vertical hinge at x from y0 to y1, sticking out to side (-1 left).
  function tabPoly(x, y0, y1, w, taperDeg, side) {
    var d = Math.min(w * Math.tan(taperDeg * Math.PI / 180), (y1 - y0) / 3);
    return [[x, y0], [x + side * w, y0 + d], [x + side * w, y1 - d], [x, y1]];
  }

  function trayPanels(o, L, W, H, prefix, withCorners) {
    var a = o.a, BL = L + a, BW = W + a, h = H + a, s = o.slot, p = prefix === 'lid' ? '' : (prefix || '');
    var panels = [
      { name: p + 'Base', pts: rect(0, 0, BL, BW), parent: -1, angle: 0, role: prefix === 'lid' ? 'lid' : 'base', up: [0, 1] },
      { name: p + 'Front', pts: rect(0, -h, BL, 0), parent: 0, angle: 90, role: 'front', up: [0, -1] },
      { name: p + 'Back', pts: rect(0, BW, BL, BW + h), parent: 0, angle: 90, role: 'back', up: [0, 1] },
      { name: p + 'Left', pts: rect(-h, 0, 0, BW), parent: 0, angle: 90, role: 'side', up: [-1, 0] },
      { name: p + 'Right', pts: rect(BL, 0, BL + h, BW), parent: 0, angle: 90, role: 'side', up: [1, 0] }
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
    for (var i = 0; i < 4; i++) panels.push({ name: names[i], pts: rect(xs[i], y0, xs[i + 1], y1), parent: i ? i - 1 : -1, angle: 90, role: ROLES[i], up: [0, 1] });
    // Top: closure on the back panel (2), its tuck, dust flaps on the sides.
    addClosure(panels, 2, xs[2], xs[3], y1, 1, C, tk, t, o.lockSlits, o.minCut);
    // Bottom: on the front (reverse tuck) or the back (straight tuck).
    var bi = reverse ? 0 : 2;
    addClosure(panels, bi, xs[bi], xs[bi + 1], y0, -1, C, tk, t, o.lockSlits, o.minCut, 'bottom');
    [1, 3].forEach(function (k) {
      panels.push({ name: 'Dust flap', pts: dustPoly(xs[k] + s / 2, xs[k + 1] - s / 2, y1, 1, dust), parent: k, angle: 90 });
      panels.push({ name: 'Dust flap', pts: dustPoly(xs[k] + s / 2, xs[k + 1] - s / 2, y0, -1, dust), parent: k, angle: 90 });
    });
    if (o.joint === 'glue') panels.push({ name: 'Glue tab', pts: tabPoly(0, y0, y1, o.tabWidth, o.tabTaper, -1), parent: 0, angle: 90 });
    return { panels: panels, extraCuts: [] };
  }
  // A closure panel and its tuck flap. With lock slits the tuck's hinge is
  // shorter than its shoulders: the slits at each end of the fold catch the
  // dust flaps, so the tuck clicks shut (a friction lock).
  function addClosure(panels, parent, x0, x1, y, dir, C, tk, t, locks, minCut, role) {
    var idx = panels.length, e = Math.max(t, 0.5), ch = Math.max(0, Math.min(tk * 0.45, (x1 - x0 - 2 * e) / 2 - 1));
    if (x1 - x0 - 2 * e < 3) throw new Error('The box is too narrow for its tuck flaps at this thickness');
    // Its lettering reads from the front: its top toward the hinge (the back).
    panels.push({ name: 'Closure', pts: ccw([[x0, y], [x1, y], [x1, y + dir * C], [x0, y + dir * C]]), parent: parent, angle: 90, role: role || 'lid', up: [0, -dir] });
    // An end mill opens the slit as wide as it cuts.
    var yt = y + dir * C, L = locks ? Math.max(2, Math.min(6, (x1 - x0) * 0.08), minCut || 0) : 0, d = locks ? Math.max(Math.min(Math.max(t, 0.6), tk * 0.25), minCut || 0) : 0;
    var room = L > 0 && x1 - x0 - 2 * e - 2 * L > 4 && d < tk * 0.6;
    // A wedge slit for a knife, laser or pen; a square notch an end mill can clear.
    var pts = !room ? [[x0 + e, yt], [x1 - e, yt], [x1 - e - ch, yt + dir * tk], [x0 + e + ch, yt + dir * tk]]
      : minCut > 0 ? [[x0 + e + L, yt], [x1 - e - L, yt], [x1 - e - L, yt + dir * d], [x1 - e, yt + dir * d], [x1 - e - ch, yt + dir * tk], [x0 + e + ch, yt + dir * tk], [x0 + e, yt + dir * d], [x0 + e + L, yt + dir * d]]
      : [[x0 + e + L, yt], [x1 - e - L, yt], [x1 - e, yt + dir * d], [x1 - e - ch, yt + dir * tk], [x0 + e + ch, yt + dir * tk], [x0 + e, yt + dir * d]];
    panels.push({ name: 'Tuck flap', pts: ccw(pts), parent: idx, angle: 90 });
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
      { name: 'Front', pts: rect(0, -h, BL, 0), parent: 0, angle: 90, role: 'front', up: [0, -1] },     // 1
      { name: 'Front inside', pts: rect(0, -h - hi, BL, -h), parent: 1, angle: 178 },                  // 2
      { name: 'Left', pts: rect(-h, 0, 0, BW), parent: 0, angle: 90, role: 'side', up: [-1, 0] },      // 3
      { name: 'Left inside', pts: rect(-h - hi, 0, -h, BW), parent: 3, angle: 178 },                   // 4
      { name: 'Right', pts: rect(BL, 0, BL + h, BW), parent: 0, angle: 90, role: 'side', up: [1, 0] },  // 5
      { name: 'Right inside', pts: rect(BL + h, 0, BL + h + hi, BW), parent: 5, angle: 178 },          // 6
      { name: 'Back', pts: rect(0, BW, BL, BW + h), parent: 0, angle: 90, role: 'back', up: [0, 1] },  // 7
      { name: 'Lid', pts: rect(0, BW + h, BL, 2 * BW + h - 2 * t), parent: 7, angle: 90, role: 'lid', up: [0, -1] } // 8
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

  // A tuck-top carton with a snap-lock bottom: the front flap's tongue goes
  // through a slot in the back flap; the side flaps tuck under first.
  function snapLockPanels(o) {
    var a = o.a, s = o.slot, t = o.thickness, g = s / 2;
    var P = [o.length + a, o.width + a, o.length + a, o.width + a], C = o.width + a, Hb = o.height + 2 * a;
    var tk = o.tuckDepth, dust = Math.min(C * 0.55, Hb * 0.45), D = C / 2;
    var ext = Math.max(4, Math.min(12, C / 5)), tw = Math.max(8, Math.min(40, P[0] / 3)), y0 = D + ext + 1, y1 = y0 + Hb;
    var xs = [0]; P.forEach(function (w) { xs.push(xs[xs.length - 1] + w); });
    var panels = [], names = ['Front', 'Side', 'Back', 'Side'];
    for (var i = 0; i < 4; i++) panels.push({ name: names[i], pts: rect(xs[i], y0, xs[i + 1], y1), parent: i ? i - 1 : -1, angle: 90, role: ROLES[i], up: [0, 1] });
    addClosure(panels, 2, xs[2], xs[3], y1, 1, C, tk, t, o.lockSlits, o.minCut);
    [1, 3].forEach(function (k) {
      panels.push({ name: 'Dust flap', pts: dustPoly(xs[k] + g, xs[k + 1] - g, y1, 1, dust), parent: k, angle: 90 });
      panels.push({ name: 'Bottom side flap', pts: dustPoly(xs[k] + g, xs[k + 1] - g, y0, -1, D), parent: k, angle: 90 });
    });
    var cx = (xs[0] + xs[1]) / 2, c = Math.min(tw / 4, ext * 0.6);
    panels.push({ name: 'Bottom front flap', pts: ccw([[xs[0] + g, y0], [xs[1] - g, y0], [xs[1] - g, y0 - D], [cx + tw / 2, y0 - D],
      [cx + tw / 2 - c, y0 - D - ext], [cx - tw / 2 + c, y0 - D - ext], [cx - tw / 2, y0 - D], [xs[0] + g, y0 - D]]), parent: 0, angle: 88 });
    panels.push({ name: 'Bottom back flap', pts: rect(xs[2] + g, y0 - D, xs[3] - g, y0), parent: 2, angle: 89 });
    // The slot the tongue goes through, where it lands once both are folded.
    var sh = Math.max(t + 1, o.minCut), sw = Math.max(tw + 2, o.minCut), cx2 = (xs[2] + xs[3]) / 2, ds = D - ext / 2 - sh / 2;
    if (o.joint === 'glue') panels.push({ name: 'Glue tab', pts: tabPoly(0, y0, y1, o.tabWidth, o.tabTaper, -1), parent: 0, angle: 90 });
    return { panels: panels, extraCuts: [rect(cx2 - sw / 2, y0 - ds - sh, cx2 + sw / 2, y0 - ds)] };
  }

  // A pillow box: two faces side by side, each end a lens between a curved
  // crease and a curved cut. It flexes closed, so it has no folded view.
  function pillowPanels(o) {
    var W = o.width, L = o.length, H = o.height, n = 24;
    var arc = function (x0, x1, y, sag) {
      var out = [];
      for (var i = 0; i <= n; i++) { var u = i / n; out.push([x0 + (x1 - x0) * u, y + sag * 4 * u * (1 - u)]); }
      return out;
    };
    var panels = [];
    [0, 1].forEach(function (k) {
      var x0 = k * W, x1 = x0 + W;
      var lowC = arc(x0, x1, 0, -H / 2), highC = arc(x0, x1, L, H / 2);
      panels.push({ name: k ? 'Back' : 'Front', pts: lowC.concat(highC.slice().reverse()), parent: k ? 0 : -1, angle: 180, role: k ? 'back' : 'front', up: [0, 1] });
      var lowCut = arc(x0, x1, 0, -H), highCut = arc(x0, x1, L, H);
      panels.push({ name: 'End', pts: lowC.concat(lowCut.slice(1, -1).reverse()), parent: panels.length - 1, angle: 90 });
      panels.push({ name: 'End', pts: highC.concat(highCut.slice(1, -1).reverse()), parent: panels.length - 2, angle: 90 });
    });
    if (o.joint === 'glue') panels.push({ name: 'Glue tab', pts: tabPoly(0, 0, L, o.tabWidth, o.tabTaper, -1), parent: 0, angle: 90 });
    return { panels: panels, extraCuts: [] };
  }

  // Dividers: strips that slot together into rows x cols cells, as tall as the
  // box less 1 mm. Long strips run the length and are slotted from the top;
  // short ones across, slotted from the bottom.
  function dividerParts(o) {
    var t = o.thickness, h = o.height - 1, sw = Math.max(t + 0.3, o.minCut), parts = [];
    var strip = function (len, cuts, fromTop) {
      var pts = [[0, 0]];
      var edge = fromTop ? h : 0;
      if (fromTop) pts.push([len, 0], [len, h]);
      cuts.slice().sort(function (p, q) { return fromTop ? q - p : p - q; }).forEach(function (c) {
        var a = c - sw / 2, b = c + sw / 2, d = fromTop ? h / 2 : h / 2;
        if (fromTop) pts.push([b, h], [b, h - d], [a, h - d], [a, h]);
        else pts.push([a, 0], [a, d], [b, d], [b, 0]);
      });
      if (fromTop) pts.push([0, h]);
      else pts.push([len, 0], [len, h], [0, h]);
      return { panels: [{ name: 'Divider', pts: fromTop ? pts : pts.slice(1).concat([[0, 0]]).filter(function (p, i, arr) { return i === 0 || p[0] !== arr[i - 1][0] || p[1] !== arr[i - 1][1]; }), parent: -1, angle: 0 }], extraCuts: [] };
    };
    var L = o.length - 1, W = o.width - 1, colsX = [], rowsY = [];
    for (var c = 1; c < o.cols; c++) colsX.push(L * c / o.cols);
    for (var r = 1; r < o.rows; r++) rowsY.push(W * r / o.rows);
    for (r = 1; r < o.rows; r++) parts.push({ name: 'Long divider', p: strip(L, colsX, true) });
    for (c = 1; c < o.cols; c++) parts.push({ name: 'Short divider', p: strip(W, rowsY, false) });
    return parts;
  }

  // ----- what goes on the walls: hand holes, a window, a tear strip, lettering -----

  function frame(p) {
    var u = p.up || [0, 1], v = [u[1], -u[0]];
    var V = p.pts.map(function (q) { return q[0] * v[0] + q[1] * v[1]; }), U = p.pts.map(function (q) { return q[0] * u[0] + q[1] * u[1]; });
    var f = { u: u, v: v, v0: Math.min.apply(null, V), v1: Math.max.apply(null, V), u0: Math.min.apply(null, U), u1: Math.max.apply(null, U) };
    f.at = function (V2, U2) { return [V2 * v[0] + U2 * u[0], V2 * v[1] + U2 * u[1]]; };
    return f;
  }
  function stadium(f, cv, cu, w, h) {
    var r = h / 2, a = Math.max(0, w / 2 - r), pts = [];
    for (var i = 0; i <= 12; i++) { var th = -Math.PI / 2 + Math.PI * i / 12; pts.push(f.at(cv + a + r * Math.cos(th), cu + r * Math.sin(th))); }
    for (i = 0; i <= 12; i++) { th = Math.PI / 2 + Math.PI * i / 12; pts.push(f.at(cv - a + r * Math.cos(th), cu + r * Math.sin(th))); }
    return ccw(pts);
  }
  function roundRect(f, cv, cu, w, h, r) {
    var pts = [], cs = [[cv + w / 2 - r, cu - h / 2 + r, -90], [cv + w / 2 - r, cu + h / 2 - r, 0], [cv - w / 2 + r, cu + h / 2 - r, 90], [cv - w / 2 + r, cu - h / 2 + r, 180]];
    cs.forEach(function (c) { for (var i = 0; i <= 4; i++) { var th = (c[2] + 90 * i / 4) * Math.PI / 180; pts.push(f.at(c[0] + r * Math.cos(th), c[1] + r * Math.sin(th))); } });
    return ccw(pts);
  }
  // Mirrored across a line (a fold), for an opening through a wall folded double.
  function mirror(p, a, b) {
    var dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy, u = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2;
    var fx = a[0] + u * dx, fy = a[1] + u * dy;
    return [2 * fx - p[0], 2 * fy - p[1]];
  }
  // The extras, in order so they don't collide: a tear strip near the top of
  // the walls, hand holes below it, a window below that, then lettering in the
  // biggest clear band of its wall. On a double wall (the mailer's) openings go
  // through both layers.
  function decorate(net, o, style, isLid) {
    var t = o.thickness, edge = 2 * t + 5, warn = [];
    net.marks = []; net.perfs = []; net.warnings = warn;
    // A tray's lid: lettering on its top only.
    var byRole = function (r) { return net.panels.filter(function (p) { return p.role === r && (!isLid || r === 'lid'); }); };
    if (isLid) o = Object.assign({}, o, { handHoles: false, window: false, tearStrip: false, text: o.textPanel === 'lid' ? o.text : '' });
    var busy = {};   // panel index -> [[u0, u1]] taken
    var take = function (p, a, b) { var i = net.panels.indexOf(p); (busy[i] = busy[i] || []).push([a, b]); };
    var through = function (p, loop) {
      net.cuts.inner.push(loop);
      var pi = net.panels.indexOf(p);
      net.panels.forEach(function (c, ci) {
        if (c.parent !== pi || c.angle < 170) return;
        var h = net.hinges.filter(function (hg) { return hg.panels.indexOf(pi) >= 0 && hg.panels.indexOf(ci) >= 0; })[0];
        if (!h) return;
        var m = ccw(loop.map(function (q) { return mirror(q, h.a, h.b); }));
        var f = frame(c), ok = m.every(function (q) {
          var V = q[0] * f.v[0] + q[1] * f.v[1], U = q[0] * f.u[0] + q[1] * f.u[1];
          return V > f.v0 + 1 && V < f.v1 - 1 && U > f.u0 + 1 && U < f.u1 - 1;
        });
        if (ok) net.cuts.inner.push(m); else warn.push('An opening doesn\u2019t fit the ' + c.name.toLowerCase() + ' layer');
      });
    };
    // Tear strip: two perforated lines round the walls, near the top.
    var tear = null;
    if (o.tearStrip && (style === 'rsc' || style === 'hsc' || style === 'fol')) {
      var body = byRole('front').concat(byRole('side'), byRole('back'));
      var x0 = Math.min.apply(null, body.map(function (p) { return frame(p).v0; })), x1 = Math.max.apply(null, body.map(function (p) { return frame(p).v1; }));
      var top = Math.max.apply(null, body.map(function (p) { return frame(p).u1; })), bot = Math.min.apply(null, body.map(function (p) { return frame(p).u0; }));
      var Hb = top - bot, tw = o.tearWidth > 0 ? o.tearWidth : Math.min(15, Hb / 5), tp = o.tearPos > 0 ? o.tearPos : Math.max(edge, Math.min(20, Hb * 0.12));
      if (tp + tw > Hb - 3 * edge || tp < edge) warn.push('The tear strip doesn\u2019t fit the walls');
      else {
        net.perfs.push([[x0, top - tp], [x1, top - tp]], [[x0, top - tp - tw], [x1, top - tp - tw]]);
        tear = [top - tp - tw - 2, top - tp + 2];
        body.forEach(function (p) { take(p, tear[0], tear[1]); });
      }
    } else if (o.tearStrip) warn.push('Tear strips are for slotted cartons');
    var below = function (f) { return tear ? Math.min(f.u1, tear[0]) : f.u1; };
    if (o.handHoles) {
      var sides = byRole('side');
      if (!sides.length) warn.push('This style has no side walls for hand holes');
      sides.forEach(function (p) {
        var f = frame(p), wv = f.v1 - f.v0, room = below(f) - f.u0;
        var w = o.handHoleW > 0 ? o.handHoleW : Math.min(90, wv * 0.55), h = o.handHoleH > 0 ? o.handHoleH : Math.min(28, (f.u1 - f.u0) * 0.2);
        // High on the wall (a quarter down), or just under the tear strip.
        var cu = tear ? below(f) - edge - h / 2 : f.u0 + (f.u1 - f.u0) * 0.75;
        if (w > wv - 2 * edge || cu + h / 2 > below(f) - edge + 1e-9 || cu - h / 2 < f.u0 + edge || h < 8 || room < h + 2 * edge) { warn.push('The hand holes don\u2019t fit the side walls'); return; }
        through(p, stadium(f, (f.v0 + f.v1) / 2, cu, w, h));
        take(p, cu - h / 2 - 2, cu + h / 2 + 2);
      });
    }
    if (o.window) {
      var front = byRole('front')[0];
      if (!front) warn.push('This style has no front wall for a window');
      else {
        var fr = frame(front), wv2 = fr.v1 - fr.v0, hu2 = below(fr) - fr.u0;
        var ww = o.windowW > 0 ? o.windowW : wv2 * 0.6, wh = o.windowH > 0 ? o.windowH : hu2 * 0.5;
        if (ww > wv2 - 2 * edge || wh > hu2 - 2 * edge) warn.push('The window doesn\u2019t fit the front wall');
        else {
          // In the upper part of the room below the tear strip, so lettering fits under it.
          var cu2 = Math.min(fr.u0 + hu2 * 0.6, below(fr) - edge - wh / 2);
          through(front, roundRect(fr, (fr.v0 + fr.v1) / 2, cu2, ww, wh, Math.min(5, ww / 6, wh / 6)));
          take(front, cu2 - wh / 2 - 2, cu2 + wh / 2 + 2);
        }
      }
    }
    if (o.text) {
      var roles = o.textPanel === 'all' ? ['front', 'back', 'side'] : o.textPanel === 'sides' ? ['side'] : [o.textPanel];
      var targets = net.panels.filter(function (p) { return roles.indexOf(p.role) >= 0 && (!isLid || p.role === 'lid'); });
      if (!targets.length && !(style === 'trayLid' && o.textPanel === 'lid')) warn.push('This style has no ' + (o.textPanel === 'all' ? 'walls' : o.textPanel + ' panel') + ' for the lettering');
      targets.forEach(function (p) {
        var f = frame(p), wv = f.v1 - f.v0, pad = Math.max(2, t + 1);
        // The biggest clear band of the wall.
        var taken = (busy[net.panels.indexOf(p)] || []).slice().sort(function (a, b) { return a[0] - b[0]; });
        var at = f.u0 + pad, best = [0, 0];
        taken.concat([[f.u1 - pad, Infinity]]).forEach(function (b) { if (b[0] - at > best[1] - best[0]) best = [at, b[0]]; at = Math.max(at, b[1]); });
        var room = best[1] - best[0];
        var h = o.textSize > 0 ? o.textSize : Math.min(room * 0.6, (f.u1 - f.u0) * 0.2, 25);
        if (h > room * 0.85) { h = room * 0.85; if (o.textSize > 0) warn.push('The lettering is smaller than asked: it\u2019s fitted between the other things on its wall'); }
        var w = textW(o.text, h);
        if (w > wv * 0.85) { h = h * wv * 0.85 / w; w = textW(o.text, h); }
        if (h < 2.5) { warn.push('The lettering doesn\u2019t fit its panel'); return; }
        var sv = (f.v0 + f.v1) / 2 - w / 2, su = (best[0] + best[1]) / 2 - h / 2;
        strokesOf(o.text, h).forEach(function (line) { net.marks.push(line.map(function (q) { return f.at(sv + q[0], su + q[1]); })); });
      });
    }
  }
  function textW(text, h) { return String(text).length ? (String(text).length * 6 - 2) * h / 6 : 0; }
  // The single-stroke font (lib/stroke-font.cjs, a global in config.html).
  function strokesOf(text, h) {
    var font = typeof STROKE_FONT !== 'undefined' ? STROKE_FONT : (typeof require === 'function' ? require('./stroke-font.cjs').STROKE_FONT : {});
    var k = h / 6, out = [];
    String(text).toUpperCase().split('').forEach(function (ch, i) {
      (font[ch] || []).forEach(function (line) { out.push(line.map(function (p) { return [(i * 6 + p[0]) * k, p[1] * k]; })); });
    });
    return out;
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
    // Curved creases (a pillow box's) stay as short pieces; straight ones join.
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
    if (o.style === 'rsc' || o.style === 'hsc' || o.style === 'fol') parts = [{ name: 'Box', p: rscPanels(o, o.style) }];
    else if (o.style === 'snapLock') parts = [{ name: 'Box', p: snapLockPanels(o) }];
    else if (o.style === 'pillow') parts = [{ name: 'Box', p: pillowPanels(o) }];
    else if (o.style === 'dividers') parts = dividerParts(o);
    else if (o.style === 'calibration') {
      // Two 25 mm walls on a 40 mm floor (score to score 40 + the allowance), 30 mm wide.
      var mid = 40 + o.a;
      parts = [{ name: 'Strip', p: { panels: [
        { name: 'Floor', pts: rect(25, 0, 25 + mid, 30), parent: -1, angle: 0 },
        { name: 'Wall', pts: rect(0, 0, 25, 30), parent: 0, angle: 90 },
        { name: 'Wall', pts: rect(25 + mid, 0, 50 + mid, 30), parent: 0, angle: 90 }], extraCuts: [] } }];
    }
    else if (o.style === 'tray') parts = [{ name: 'Tray', p: trayPanels(o, o.length, o.width, o.height, '', o.joint === 'glue') }];
    else if (o.style === 'trayLid') {
      var lidIn = { L: o.length + 2 * o.thickness + o.clearance, W: o.width + 2 * o.thickness + o.clearance };
      parts = [{ name: 'Base', p: trayPanels(o, o.length, o.width, o.height, '', o.joint === 'glue') },
        { name: 'Lid', p: trayPanels(o, lidIn.L, lidIn.W, o.lidHeight, 'lid', o.joint === 'glue'), lidInside: lidIn }];
    } else if (o.style === 'reverseTuck') parts = [{ name: 'Box', p: tuckPanels(o, true) }];
    else if (o.style === 'straightTuck') parts = [{ name: 'Box', p: tuckPanels(o, false) }];
    else parts = [{ name: 'Box', p: mailerPanels(o) }];
    var nets = parts.map(function (part) {
      var n = finish(part.name, part.p, o);
      decorate(n, o, o.style, part.name === 'Lid');
      n.foldSign = o.printSide === 'outside' ? -1 : 1;
      return n;
    });
    var warnings = [];
    nets.forEach(function (n) { n.warnings.forEach(function (w) { if (warnings.indexOf(w) < 0) warnings.push(w); }); });
    if (o.text && o.printSide === 'inside') warnings.push('The lettering is on the face up, the box\u2019s inside: set Print Side to Outside up');
    return { style: o.style, styleName: STYLES[o.style].name, code: STYLES[o.style].code, inputs: o, nets: nets, outside: outsideOf(o),
      noFold: !!STYLES[o.style].noFold, folds: o.printSide === 'outside' ? 'mountain' : 'valley', warnings: warnings };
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
    // Folds that fold back flat (double walls) drawn apart from the rest.
    var flatFold = function (f) {
      var a = p.panels[f.panels[0]], b = p.panels[f.panels[1]];
      var child = a.parent === f.panels[1] ? a : b.parent === f.panels[0] ? b : null;
      return child && child.angle >= 170;
    };
    var folds = mergeFolds(cls.folds.filter(function (f) { return !flatFold(f); }))
      .concat(mergeFolds(cls.folds.filter(flatFold)).map(function (f) { f.flat = true; return f; }));
    return {
      name: name, panels: p.panels, folds: folds, hinges: cls.folds,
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
      var th = (crossZ >= 0 ? 1 : -1) * (net.foldSign || 1) * p.angle * progress * Math.PI / 180;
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

  return { STYLES: STYLES, MATERIALS: MATERIALS, DEFAULTS: DEFAULTS, TEXT_PANELS: TEXT_PANELS, textWidth: textW, readInputs: readInputs, buildNet: buildNet, fold: fold,
    outsideAdds: outsideAdds, area: area, _internal: { classify: classify, chainLoops: chainLoops, mergeFolds: mergeFolds, rect: rect } };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = BoxNet;
