// Folding Box Maker: placing nets on the sheet. Pure functions; config.html
// copies this file in between BEGIN/END markers (with ClipperLib before it).
// Sizes in mm.
//
// X0 Y0 is the sheet's front left corner. The nets (a tray and its lid are two)
// are nested by their real outlines, not their boxes: each, biggest first, goes
// as far to the front and then the left as it fits, turned whichever way fits
// best, `gap` from the others and `margin` from the edges. So a cross-shaped
// net's corners take the next net's flaps. `copies` of everything, or as many
// as fit (`fill`).
var BoxLayout = (function () {
  'use strict';

  var Clip = typeof ClipperLib !== 'undefined' ? ClipperLib : (typeof require === 'function' ? tryRequire('clipper-lib') : null);
  function tryRequire(m) { try { return require(m); } catch (e) { return null; } }
  var S = 100;   // clipper's integer units: 0.01 mm

  // A net's outline turned by rot (0, 90, 180, 270), its box moved to 0, 0.
  function turned(pts, size, rot) {
    return pts.map(function (p) { return turn(p, size, rot); });
  }
  function turn(p, size, rot) {
    if (rot === 90) return [size.h - p[1], p[0]];
    if (rot === 180) return [size.w - p[0], size.h - p[1]];
    if (rot === 270) return [p[1], size.w - p[0]];
    return [p[0], p[1]];
  }
  function toPath(pts, dx, dy) { return pts.map(function (p) { return { X: Math.round((p[0] + (dx || 0)) * S), Y: Math.round((p[1] + (dy || 0)) * S) }; }); }
  function outward(path) { return Clip.Clipper.Orientation(path) ? path : path.slice().reverse(); }

  // nets: [{ size: { w, h }, cuts: { outline } }]
  // opts: { sheetW, sheetH, margin, gap, copies, fill, rotate: 'auto'|'0'|'90' }
  // -> { placed: [{ net, copy, x, y, rot, w, h }], fits, usedW, usedH, used (share of the sheet), problem }
  function layout(nets, opts) {
    // Filling the sheet with turns free: the greedy nesting can do better with
    // all the nets one way, so try each rule and keep the most copies.
    if (opts.fill && (opts.rotate || 'auto') === 'auto') {
      var best = null;
      ['auto', '0', '90'].forEach(function (rule) {
        var r = layoutWith(nets, Object.assign({}, opts, { rotate: rule }));
        if (!best || (r.copies || 0) > (best.copies || 0) || ((r.copies || 0) === (best.copies || 0) && r.used > best.used + 1e-9)) best = r;
      });
      return best;
    }
    return layoutWith(nets, opts);
  }
  function layoutWith(nets, opts) {
    var W = Number(opts.sheetW), H = Number(opts.sheetH), m = Math.max(0, Number(opts.margin) || 0), g = Math.max(0, Number(opts.gap) || 0);
    if (!(W > 0 && H > 0)) return { placed: [], fits: false, problem: 'Set the sheet size' };
    var rots = opts.rotate === '0' ? [0, 180] : opts.rotate === '90' ? [90, 270] : [0, 90, 180, 270];
    var fill = !!opts.fill, copies = fill ? 200 : Math.max(1, Math.min(100, Math.round(Number(opts.copies) || 1)));
    var room = { w: W - 2 * m, h: H - 2 * m };
    var biggest = nets.reduce(function (a, n) { return n.size.w * n.size.h > a.size.w * a.size.h ? n : a; }, nets[0]);
    var fitsOne = function (n) {
      return rots.some(function (r) { var w = r % 180 ? n.size.h : n.size.w, h = r % 180 ? n.size.w : n.size.h; return w <= room.w + 1e-9 && h <= room.h + 1e-9; });
    };
    if (!nets.every(fitsOne)) {
      return { placed: [], fits: false, usedW: 0, usedH: 0, used: 0,
        problem: 'The box doesn’t fit the sheet: it needs ' + r1(Math.min(biggest.size.w, biggest.size.h)) + ' x ' + r1(Math.max(biggest.size.w, biggest.size.h)) + ' mm plus the margins' };
    }
    var placed = [], missed = 0;
    var nest = Clip && nets.every(function (n) { return n.cuts && n.cuts.outline; });
    var cache = {};
    outer:
    for (var c = 0; c < copies; c++) {
      // Biggest nets first in each copy.
      var order = nets.map(function (n, i) { return i; }).sort(function (a, b) { return nets[b].size.w * nets[b].size.h - nets[a].size.w * nets[a].size.h; });
      for (var k = 0; k < order.length; k++) {
        var i = order[k], best = nest ? nestOne(nets, i, placed, rots, W, H, m, g, cache) : shelfOne(nets[i], placed, rots, W, H, m, g);
        if (!best) { missed++; if (fill) break outer; continue; }
        best.net = i; best.copy = c;
        placed.push(best);
      }
    }
    if (fill) {
      // Whole copies only: drop a part-copy (a lid without its base).
      var per = nets.length, whole = Math.floor(placed.length / per);
      var counts = {};
      placed.forEach(function (p) { counts[p.copy] = (counts[p.copy] || 0) + 1; });
      placed = placed.filter(function (p) { return counts[p.copy] === per; });
      missed = 0;
      if (!whole) missed = 1;
    }
    var usedW = 0, usedH = 0, area = 0;
    placed.forEach(function (p) { usedW = Math.max(usedW, p.x + p.w); usedH = Math.max(usedH, p.y + p.h); area += p.area; });
    var fits = missed === 0 && placed.length > 0;
    return { placed: placed, fits: fits, usedW: usedW, usedH: usedH, used: area / (W * H), copies: fill ? (placed.length / nets.length) : copies,
      problem: fits ? '' : 'Only ' + Math.floor(placed.length / nets.length) + ' of ' + copies + ' copies fit the sheet: try fewer copies or a bigger sheet' };
  }
  function r1(v) { return Math.round(v * 10) / 10; }

  // Where net i goes: the lowest, then leftmost, spot its outline fits (no-fit
  // polygons with every net placed, inside the sheet), over the turns allowed.
  function nestOne(nets, i, placed, rots, W, H, m, g, cache) {
    var net = nets[i], best = null;
    rots.forEach(function (rot) {
      var w = rot % 180 ? net.size.h : net.size.w, h = rot % 180 ? net.size.w : net.size.h;
      var x0 = m, x1 = W - m - w, y0 = m, y1 = H - m - h;
      if (x1 < x0 - 1e-9 || y1 < y0 - 1e-9) return;
      var q = outward(toPath(turned(net.cuts.outline, net.size, rot)));
      // Positions where the net would touch a placed one (grown by the gap).
      var c = new Clip.Clipper();
      placed.forEach(function (p) {
        var key = p.net + ':' + p.rot + ':' + i + ':' + rot, nfp = cache[key];
        if (!nfp) {
          var grown = grow(outward(toPath(turned(nets[p.net].cuts.outline, nets[p.net].size, p.rot))), g);
          nfp = [];
          grown.forEach(function (gp) { Clip.Clipper.MinkowskiDiff(q, gp).forEach(function (path) { nfp.push(outward(path)); }); });
          cache[key] = nfp;
        }
        nfp.forEach(function (path) { c.AddPath(path.map(function (pt) { return { X: pt.X + Math.round(p.x * S), Y: pt.Y + Math.round(p.y * S) }; }), Clip.PolyType.ptClip, true); });
      });
      var box = [{ X: Math.round(x0 * S), Y: Math.round(y0 * S) }, { X: Math.round(x1 * S), Y: Math.round(y0 * S) }, { X: Math.round(x1 * S), Y: Math.round(y1 * S) }, { X: Math.round(x0 * S), Y: Math.round(y1 * S) }];
      var free = new Clip.Paths();
      if (!placed.length) free = [box];
      else {
        c.AddPath(box, Clip.PolyType.ptSubject, true);
        c.Execute(Clip.ClipType.ctDifference, free, Clip.PolyFillType.pftNonZero, Clip.PolyFillType.pftNonZero);
      }
      free.forEach(function (path) {
        path.forEach(function (pt) {
          var x = pt.X / S, y = pt.Y / S;
          // Exactly on the box's edge or a little inside it (clipper rounds).
          if (x < x0 - 0.02 || x > x1 + 0.02 || y < y0 - 0.02 || y > y1 + 0.02) return;
          x = Math.max(x0, Math.min(x1, x)); y = Math.max(y0, Math.min(y1, y));
          if (!best || y < best.y - 0.01 || (Math.abs(y - best.y) <= 0.01 && x < best.x - 0.01)) {
            best = { x: x, y: y, rot: rot, w: w, h: h, area: Math.abs(Clip.Clipper.Area(q)) / (S * S) };
          }
        });
      });
    });
    return best;
  }
  function grow(path, g) {
    if (!(g > 0)) return [path];
    var co = new Clip.ClipperOffset(2, 0.25 * S);
    co.AddPath(path, Clip.JoinType.jtMiter, Clip.EndType.etClosedPolygon);
    var out = new Clip.Paths();
    co.Execute(out, g * S);
    return out;
  }
  // Without clipper: by the nets' boxes, in rows.
  function shelfOne(net, placed, rots, W, H, m, g) {
    var best = null;
    rots.forEach(function (rot) {
      var w = rot % 180 ? net.size.h : net.size.w, h = rot % 180 ? net.size.w : net.size.h;
      var ys = [m].concat(placed.map(function (p) { return p.y + p.h + g; }));
      var xs = [m].concat(placed.map(function (p) { return p.x + p.w + g; }));
      ys.forEach(function (y) {
        xs.forEach(function (x) {
          if (x + w > W - m + 1e-9 || y + h > H - m + 1e-9) return;
          var clash = placed.some(function (p) { return x < p.x + p.w + g - 1e-9 && p.x < x + w + g - 1e-9 && y < p.y + p.h + g - 1e-9 && p.y < y + h + g - 1e-9; });
          if (clash) return;
          if (!best || y < best.y || (y === best.y && x < best.x)) best = { x: x, y: y, rot: rot, w: w, h: h, area: net.size.w * net.size.h };
        });
      });
    });
    return best;
  }

  // Auto sheet size: nest within bound { w, h } (the machine's travel and the
  // stock, either may be null for no limit), then the sheet is what the nets
  // reach plus the margin. Several copies try narrower rows too and keep the
  // smallest sheet. When they don't fit the bound, nest again as wide as the
  // bound (or the biggest net) and as long as needed: inBound false, and the
  // size says how big a sheet it would take.
  // -> { lay, sheetW, sheetH, inBound }
  function autoSheet(nets, opts, bound) {
    var m = Math.max(0, Number(opts.margin) || 0), g = Math.max(0, Number(opts.gap) || 0);
    var bw = bound && bound.w > 0 ? bound.w : null, bh = bound && bound.h > 0 ? bound.h : null;
    var big = nets.reduce(function (a, n) { return Math.max(a, n.size.w, n.size.h); }, 0);
    var small = nets.reduce(function (a, n) { return Math.max(a, Math.min(n.size.w, n.size.h)); }, 0);
    var sized = function (lay) {
      var w = lay.usedW + m, h = lay.usedH + m, area = lay.placed.reduce(function (a, p) { return a + p.area; }, 0);
      lay.used = w * h > 0 ? area / (w * h) : 0;   // the share of this sheet, not of the room it was nested in
      return { lay: lay, sheetW: w, sheetH: h };
    };
    var run = function (w, h) { return layout(nets, Object.assign({}, opts, { sheetW: w, sheetH: h })); };
    var best = null;
    if (opts.fill) {
      // Filling needs a sheet to fill: the bound, or a common sheet size.
      var fl = run(bw || 1000, bh || 700);
      if (fl.fits) best = sized(fl);
    } else {
      var copies = Math.max(1, Math.min(100, Math.round(Number(opts.copies) || 1)));
      var total = nets.reduce(function (a, n) { return a + n.size.w * n.size.h; }, 0) * copies;
      var maxW = bw || Math.max(big + 2 * m, Math.sqrt(total) * 1.5 + 2 * m), minW = small + 2 * m;
      var widths = [maxW];
      if (copies > 1 && copies <= 20) for (var k = 1; k <= 3; k++) widths.push(minW + (maxW - minW) * k / 4);
      widths.forEach(function (w) {
        if (!(w >= minW - 1e-9)) return;
        var r = run(w, bh || 100000);
        if (!r.fits) return;
        var c = sized(r);
        if (!best || c.sheetW * c.sheetH < best.sheetW * best.sheetH - 1e-6) best = c;
      });
    }
    if (best) { best.inBound = true; return best; }
    // Too big for the bound: as wide as the bound allows (or the biggest net) and as long as it takes.
    // (Filling, one copy: how big a sheet one box needs.)
    var overOpts = opts.fill ? { fill: false, copies: 1 } : {};
    var over = layout(nets, Object.assign({}, opts, overOpts, { sheetW: Math.max(bw || 0, big + 2 * m), sheetH: 100000 }));
    var out = over.fits ? sized(over) : { lay: over, sheetW: 0, sheetH: 0 };
    out.inBound = false;
    return out;
  }

  // A net point to sheet coordinates for a placement.
  function place(p, it, net) {
    var q = turn(p, net.size, it.rot || 0);
    return [it.x + q[0], it.y + q[1]];
  }

  // Everything to cut and fold, in sheet coordinates:
  // { folds: [[a, b]], inner: [loop], outlines: [loop], open: [polyline], marks: [polyline], perfs: [[a, b]] }
  function strokes(netResult, lay) {
    var out = { folds: [], inner: [], outlines: [], open: [], marks: [], perfs: [] };
    lay.placed.forEach(function (it) {
      var net = netResult.nets[it.net], f = function (p) { return place(p, it, net); };
      net.folds.forEach(function (s) { out.folds.push([f(s.a), f(s.b)]); });
      (net.marks || []).forEach(function (l) { out.marks.push(l.map(f)); });
      (net.perfs || []).forEach(function (l) { out.perfs.push(l.map(f)); });
      net.cuts.inner.forEach(function (l) { out.inner.push(l.map(f)); });
      if (net.cuts.outline) out.outlines.push(net.cuts.outline.map(f));
      net.cuts.open.forEach(function (l) { out.open.push(l.map(f)); });
    });
    return out;
  }

  return { layout: layout, autoSheet: autoSheet, place: place, strokes: strokes, turned: turned };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = BoxLayout;
