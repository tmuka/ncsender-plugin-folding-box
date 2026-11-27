// Folding Box Maker: placing nets on the sheet. Pure functions; config.html
// copies this file in between BEGIN/END markers. Sizes in mm.
//
// X0 Y0 is the sheet's front left corner. Every net of the box (a tray and its
// lid are two) is placed `copies` times, in rows from the front left, each
// turned 90 degrees when that fits better (or as asked), with `gap` between
// them and `margin` from the sheet's edges.
var BoxLayout = (function () {
  'use strict';

  // nets: [{ size: { w, h } }]; opts: { sheetW, sheetH, margin, gap, copies, rotate: 'auto'|'0'|'90' }
  // -> { placed: [{ net, copy, x, y, rot, w, h }], fits, usedW, usedH, problem }
  function layout(nets, opts) {
    var W = Number(opts.sheetW), H = Number(opts.sheetH), m = Math.max(0, Number(opts.margin) || 0), g = Math.max(0, Number(opts.gap) || 0);
    var copies = Math.max(1, Math.min(100, Math.round(Number(opts.copies) || 1)));
    if (!(W > 0 && H > 0)) return { placed: [], fits: false, problem: 'Set the sheet size' };
    var items = [];
    for (var c = 0; c < copies; c++) nets.forEach(function (n, i) { items.push({ net: i, copy: c, w: n.size.w, h: n.size.h }); });
    var room = { w: W - 2 * m, h: H - 2 * m };
    items.forEach(function (it) {
      var fit0 = it.w <= room.w + 1e-9 && it.h <= room.h + 1e-9, fit90 = it.h <= room.w + 1e-9 && it.w <= room.h + 1e-9;
      var rot = opts.rotate === '90' ? 90 : opts.rotate === '0' ? 0
        : fit0 && fit90 ? ((it.w >= it.h) === (room.w >= room.h) ? 0 : 90) : fit90 && !fit0 ? 90 : 0;
      it.rot = rot;
      if (rot === 90) { var t = it.w; it.w = it.h; it.h = t; }
    });
    // Shelves: tallest first, left to right, a new row when the next doesn't fit.
    var order = items.slice().sort(function (a, b) { return b.h - a.h || a.net - b.net || a.copy - b.copy; });
    var x = m, y = m, rowH = 0, placed = [], problem = '';
    order.forEach(function (it) {
      if (x > m && x + it.w > W - m + 1e-9) { x = m; y += rowH + g; rowH = 0; }
      it.x = x; it.y = y;
      x += it.w + g; rowH = Math.max(rowH, it.h);
      placed.push(it);
    });
    var usedW = 0, usedH = 0;
    placed.forEach(function (p) { usedW = Math.max(usedW, p.x + p.w); usedH = Math.max(usedH, p.y + p.h); });
    var fits = usedW <= W - m + 1e-6 && usedH <= H - m + 1e-6;
    if (!fits) {
      var one = items.some(function (it) { return it.w > room.w + 1e-9 || it.h > room.h + 1e-9; });
      problem = one ? 'The box doesn’t fit the sheet: it needs ' + r1(Math.min(nets[0].size.w, nets[0].size.h)) + ' x ' +
        r1(Math.max(nets[0].size.w, nets[0].size.h)) + ' mm plus the margins'
        : 'Only some copies fit the sheet: try fewer copies or a bigger sheet';
    }
    return { placed: placed, fits: fits, usedW: usedW, usedH: usedH, problem: problem };
  }
  function r1(v) { return Math.round(v * 10) / 10; }

  // A net point to sheet coordinates for a placement.
  function place(p, it, net) {
    if (it.rot === 90) return [it.x + (net.size.h - p[1]), it.y + p[0]];
    return [it.x + p[0], it.y + p[1]];
  }

  // Everything to cut and fold, in sheet coordinates:
  // { folds: [[a, b]], inner: [loop], outlines: [loop], open: [polyline] }
  function strokes(netResult, lay) {
    var out = { folds: [], inner: [], outlines: [], open: [] };
    lay.placed.forEach(function (it) {
      var net = netResult.nets[it.net], f = function (p) { return place(p, it, net); };
      net.folds.forEach(function (s) { out.folds.push([f(s.a), f(s.b)]); });
      net.cuts.inner.forEach(function (l) { out.inner.push(l.map(f)); });
      if (net.cuts.outline) out.outlines.push(net.cuts.outline.map(f));
      net.cuts.open.forEach(function (l) { out.open.push(l.map(f)); });
    });
    return out;
  }

  return { layout: layout, place: place, strokes: strokes };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = BoxLayout;
