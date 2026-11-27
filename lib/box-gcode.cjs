// Folding Box Maker: the G-code. Pure functions; config.html copies this file in
// between BEGIN/END markers, with drag-knife.cjs and clipper (for the end mill's
// offsets) before it. Sizes in mm; programs are written in mm (G21).
//
// Order: folds first (marked, scored, creased or dashed), then inside cuts,
// then each net's outline last, so the net stays held while the rest is cut.
// Every line is 79 characters or fewer, plain ASCII, with no ! ? or ~ (they are
// realtime commands to Grbl, grblHAL and FluidNC).
var BoxGcode = (function () {
  'use strict';

  var Knife = typeof DragKnife !== 'undefined' ? DragKnife : (typeof require === 'function' ? require('./drag-knife.cjs') : null);
  var Clip = typeof ClipperLib !== 'undefined' ? ClipperLib : (typeof require === 'function' ? safeRequire('clipper-lib') : null);
  function safeRequire(m) { try { return require(m); } catch (e) { return null; } }

  var HEADS = { pen: 'Pen', laser: 'Laser', knife: 'Drag knife', endmill: 'End mill' };
  // Fold methods each head offers; the first is its default.
  var FOLDS = {
    pen: ['mark', 'dashed', 'crease', 'none'],
    laser: ['line', 'dashed', 'none'],
    knife: ['score', 'none'],
    endmill: ['groove', 'dashed', 'none']
  };
  var FOLD_NAMES = { mark: 'Mark', dashed: 'Dashed', crease: 'Crease', none: 'None', line: 'Low-power line', score: 'Score', groove: 'Groove' };

  function f3(v) { var s = (Math.round(v * 1000) / 1000).toFixed(3); return s === '-0.000' ? '0.000' : s; }
  function f0(v) { return String(Math.round(v)); }
  // A comment: plain ASCII, no parentheses inside, no ! ? ~, at most 79 characters.
  function comment(text) {
    var t = String(text).replace(/[^\x20-\x7e]/g, '').replace(/[()]/g, '').replace(/[!?~]/g, '').replace(/\s+/g, ' ').trim();
    return '(' + t.slice(0, 77) + ')';
  }
  function dist(a, b) { return Math.hypot(b[0] - a[0], b[1] - a[1]); }
  function loopLen(l) { var s = 0; for (var i = 0; i < l.length; i++) s += dist(l[i], l[(i + 1) % l.length]); return s; }

  // ----- ordering -----

  // Strokes ordered nearest first from `from`; loops start at their nearest
  // corner, lines run from their nearer end. Each: { pts, closed }.
  function nearest(items, from) {
    var left = items.slice(), out = [], at = from;
    while (left.length) {
      var best = -1, bestD = Infinity, bestStart = 0, bestRev = false;
      left.forEach(function (it, i) {
        if (it.closed) {
          it.pts.forEach(function (p, k) { var d = dist(at, p); if (d < bestD) { bestD = d; best = i; bestStart = k; bestRev = false; } });
        } else {
          var d0 = dist(at, it.pts[0]), d1 = dist(at, it.pts[it.pts.length - 1]);
          if (d0 < bestD) { bestD = d0; best = i; bestRev = false; }
          if (d1 < bestD) { bestD = d1; best = i; bestRev = true; }
        }
      });
      var it = left.splice(best, 1)[0], pts;
      if (it.closed) pts = it.pts.slice(bestStart).concat(it.pts.slice(0, bestStart), [it.pts[bestStart]]);
      else pts = bestRev ? it.pts.slice().reverse() : it.pts.slice();
      out.push({ pts: pts, closed: it.closed, kind: it.kind });
      at = pts[pts.length - 1];
    }
    return out;
  }
  // Fold pieces joined end to end through points where only two meet, so a
  // curved crease (a pillow box's) is one stroke, dashed along its length.
  function chainSegs(segs) {
    var key = function (p) { return Math.round(p[0] * 1000) + ',' + Math.round(p[1] * 1000); };
    var deg = {}, adj = {}, used = [], out = [];
    segs.forEach(function (sg, i) { [key(sg[0]), key(sg[1])].forEach(function (k) { deg[k] = (deg[k] || 0) + 1; (adj[k] = adj[k] || []).push(i); }); });
    var walk = function (i, from) {
      used[i] = true;
      var sg = segs[i], pts = key(sg[0]) === from ? [sg[0], sg[1]] : [sg[1], sg[0]];
      for (var guard = 0; guard < segs.length; guard++) {
        var k = key(pts[pts.length - 1]);
        if (deg[k] !== 2) break;
        var next = adj[k].filter(function (j) { return !used[j]; })[0];
        if (next === undefined) break;
        used[next] = true;
        var n = segs[next];
        pts.push(key(n[0]) === k ? n[1] : n[0]);
      }
      return pts;
    };
    // Start at the ends (points where other than two meet), then any loops left.
    segs.forEach(function (sg, i) {
      if (used[i]) return;
      var k0 = key(sg[0]), k1 = key(sg[1]);
      if (deg[k0] !== 2) out.push(walk(i, k0));
      else if (deg[k1] !== 2) out.push(walk(i, k1));
    });
    segs.forEach(function (sg, i) { if (!used[i]) out.push(walk(i, key(sg[0]))); });
    return out;
  }
  // A polyline split into dashes of `dash` mm with `gap` mm between, starting
  // and ending on a dash, the gaps spread evenly: [polyline].
  function dashesPoly(pts, dash, gap) {
    var cum = [0];
    for (var i = 1; i < pts.length; i++) cum.push(cum[i - 1] + dist(pts[i - 1], pts[i]));
    var L = cum[cum.length - 1];
    if (!(dash > 0) || L <= dash) return [pts];
    var n = Math.max(1, Math.floor((L + gap) / (dash + gap)));
    var g = n > 1 ? (L - n * dash) / (n - 1) : 0, d = n > 1 ? dash : L;
    if (g < 0) { g = 0; d = L / n; }
    var at = function (s) {
      for (var k = 1; k < pts.length; k++) if (cum[k] >= s - 1e-9) { var u = (s - cum[k - 1]) / Math.max(1e-12, cum[k] - cum[k - 1]); return [pts[k - 1][0] + (pts[k][0] - pts[k - 1][0]) * u, pts[k - 1][1] + (pts[k][1] - pts[k - 1][1]) * u]; }
      return pts[pts.length - 1];
    };
    var out = [];
    for (var j = 0; j < n; j++) {
      var s0 = j * (d + g), s1 = Math.min(L, s0 + d), piece = [at(s0)];
      for (var k = 1; k < pts.length; k++) if (cum[k] > s0 + 1e-9 && cum[k] < s1 - 1e-9) piece.push(pts[k]);
      piece.push(at(s1));
      out.push(piece);
    }
    return out;
  }
  // A line split into dashes: [[a, b], ...] of `dash` mm with `gap` mm between.
  function dashes(a, b, dash, gap) {
    var L = dist(a, b), out = [], s = 0;
    if (!(dash > 0)) return [[a, b]];
    // Start and end on a dash, the gaps spread evenly.
    var n = Math.max(1, Math.floor((L + gap) / (dash + gap)));
    var g = n > 1 ? (L - n * dash) / (n - 1) : 0, d = n > 1 ? dash : L;
    if (g < 0) { g = 0; d = L / n; }
    for (var i = 0; i < n; i++) {
      s = i * (d + g);
      var u0 = s / L, u1 = Math.min(1, (s + d) / L);
      out.push([[a[0] + (b[0] - a[0]) * u0, a[1] + (b[1] - a[1]) * u0], [a[0] + (b[0] - a[0]) * u1, a[1] + (b[1] - a[1]) * u1]]);
    }
    return out;
  }

  // ----- the end mill's offsets -----

  var SCALE = 1000;
  function offsetLoops(loops, by) {
    if (!Clip) throw new Error('The end mill needs ClipperLib');
    var co = new Clip.ClipperOffset(2, 0.25 * SCALE / 100);
    loops.forEach(function (l) {
      co.AddPath(l.map(function (p) { return { X: Math.round(p[0] * SCALE), Y: Math.round(p[1] * SCALE) }; }), Clip.JoinType.jtRound, Clip.EndType.etClosedPolygon);
    });
    var sol = new Clip.Paths();
    co.Execute(sol, by * SCALE);
    return sol.map(function (path) { return path.map(function (q) { return [q.X / SCALE, q.Y / SCALE]; }); });
  }

  // ----- the program -----

  // st: BoxLayout.strokes(...); o: the settings (see DEFAULTS in config.html).
  function program(netResult, st, o) {
    var head = HEADS[o.head] ? o.head : 'pen';
    var methods = FOLDS[head], fm = methods.indexOf(o.foldMethod) >= 0 ? o.foldMethod : methods[0];
    var penFirst = !!o.penFirst && head !== 'pen';
    if (penFirst) fm = 'none';
    var t = netResult.inputs.thickness, warn = [];
    o = Object.assign({}, o, { thickness: t });
    if (head === 'knife' && o.maxPlunge > 0 && o.maxPlunge < Math.abs(o.cutDepth > 0 ? o.cutDepth : t + 0.2) - 1e-9) {
      warn.push('The knife\u2019s Max plunge (' + r(o.maxPlunge) + ' mm) stops it before it cuts through');
    }
    var folds = chainSegs(st.folds).map(function (s) { return { pts: s, closed: false, kind: 'fold' }; });
    var inner = st.inner.map(function (l) { return { pts: l, closed: true, kind: 'cut' }; })
      .concat(st.open.map(function (l) { return { pts: l, closed: false, kind: 'cut' }; }));
    var outlines = st.outlines.map(function (l) { return { pts: l, closed: true, kind: 'outline' }; });
    // Shared cuts: nets touching edge to edge cut each shared edge once.
    if (o.shareCuts && head !== 'endmill') outlines = shareOutlines(st.outlines).map(function (p) { return { pts: p.pts, closed: p.closed, kind: 'outline' }; });
    var marks = (st.marks || []).map(function (l) { return { pts: l, closed: false, kind: 'mark' }; });
    var perfs = (st.perfs || []).map(function (l) { return { pts: l, closed: false, kind: 'perf' }; });
    if (marks.length && head === 'knife' && !penFirst) { warn.push('A drag knife can\u2019t letter: mark the lettering with the pen first'); marks = []; }
    var header = headerLines(netResult, o, head, fm, penFirst);
    var body = [], stats = { cut: 0, fold: 0, minutes: 0 };

    // The pen marking the folds first, before another tool.
    var penBlock = [];
    if (penFirst) {
      penBlock = penStrokes(nearest(folds.concat(marks), [0, 0]), Object.assign({}, o, { foldMethod: 'mark' }), stats, true);
      marks = [];
      var swap = [], changer = o.atc && o.penTool > 0;
      if (head === 'laser') swap = changer ? [toolChange(0, 'put the pen away')] : ['M0 ' + comment('Pause: take the pen out, then resume')];
      else if (changer && o.mainTool > 0) swap = [toolChange(o.mainTool, HEADS[head])];
      else swap = ['M0 ' + comment('Pause: fit the ' + HEADS[head].toLowerCase() + ', set its Z0 on the sheet, resume'), 'G0 Z' + f3(o.travelZ)];
      penBlock = [comment('Fold lines with the pen')].concat(
        changer ? [toolChange(o.penTool, 'pen')] : ['M0 ' + comment('Pause: fit the pen, set its Z0 on the sheet, resume')],
        ['G0 Z' + f3(o.travelZ)], penBlock, ['G0 Z' + f3(o.travelZ)], swap);
    }

    var plan = nearest((fm === 'none' ? [] : folds).concat(marks), [0, 0]);
    var at = plan.length ? plan[plan.length - 1].pts[plan[plan.length - 1].pts.length - 1] : [0, 0];
    var cutsIn = nearest(perfs.concat(inner), at);
    at = cutsIn.length ? cutsIn[cutsIn.length - 1].pts[cutsIn[cutsIn.length - 1].pts.length - 1] : at;
    var cutsOut = nearest(outlines, at);
    var all = plan.concat(cutsIn, cutsOut);

    var text;
    if (head === 'pen') {
      body = penStrokes(all, Object.assign({}, o, { foldMethod: fm }), stats, false);
      text = assemble(header, (o.atc && o.penTool > 0 ? [toolChange(o.penTool, 'pen')] : []).concat(['G0 Z' + f3(o.travelZ)]), body, footer(o, false));
    } else if (head === 'laser') {
      body = laserStrokes(all, o, fm, stats);
      text = assemble(header, penBlock.concat(laserStart(o)), body, laserEnd(o));
    } else if (head === 'knife') {
      body = knifeStrokes(all, o, fm, t, stats);
      var tip = assemble(header, ['G21 G90 G17', 'G0 Z' + f3(o.travelZ)], body, ['G0 Z' + f3(o.travelZ), 'M30']);
      if (!Knife) throw new Error('The drag knife needs DragKnife');
      var settings = Object.assign({}, Knife.DEFAULTS, o.knifeSettings || {}, { zZero: 'top', thickness: t, lineUp: false, saveToFileManager: false });
      var res = Knife.process(tip, settings);
      var lines = res.text.replace(/\n$/, '').split('\n');
      // The tool, the pen block and safe Z go in front of the knife's first move.
      var first = lines.findIndex(function (l) { return /^G[01]\b/.test(l.trim()); });
      var pre = (o.mainTool > 0 && o.atc && !penFirst ? [toolChange(o.mainTool, 'drag knife')] : []).concat(penBlock);
      if (first < 0) first = lines.length;
      lines = lines.slice(0, first).concat(pre, lines.slice(first));
      // The knife's own M30 is replaced by the plugin's ending.
      var m30 = lines.lastIndexOf('M30');
      if (m30 >= 0) lines = lines.slice(0, m30).concat(footer(o, false));
      text = lines.join('\n') + '\n';
    } else {
      body = millStrokes(all, o, fm, t, stats, warn);
      text = assemble(header, penBlock.concat(millStart(o)), body, footer(o, true));
    }
    stats.minutes = estimate(text, o);
    var bad = text.split('\n').filter(function (l) { return l.length > 79 || /[^\x20-\x7e]/.test(l) || /[!?~]/.test(l.replace(/^\(.*\)$/, '')); });
    if (bad.length) throw new Error('A line broke the G-code rules: ' + bad[0].slice(0, 40));
    return { gcode: text, stats: stats, warnings: warn, foldMethod: fm, head: head };
  }
  // Outline loops with their touching edges cut once: each edge less what an
  // earlier one already covers, joined back into strokes.
  function shareOutlines(loops) {
    var kept = [];
    loops.forEach(function (l) {
      for (var i = 0; i < l.length; i++) {
        var a = l[i], b = l[(i + 1) % l.length], dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy;
        if (L2 < 1e-12) continue;
        var cover = [];
        kept.forEach(function (k) {
          var off = function (p) { return Math.abs((p[0] - a[0]) * dy - (p[1] - a[1]) * dx) / Math.sqrt(L2); };
          if (off(k[0]) > 0.02 || off(k[1]) > 0.02) return;
          var u0 = ((k[0][0] - a[0]) * dx + (k[0][1] - a[1]) * dy) / L2, u1 = ((k[1][0] - a[0]) * dx + (k[1][1] - a[1]) * dy) / L2;
          var lo = Math.max(0, Math.min(u0, u1)), hi = Math.min(1, Math.max(u0, u1));
          if (hi > lo + 1e-9) cover.push([lo, hi]);
        });
        cover.sort(function (p, q) { return p[0] - q[0]; });
        var at = 0, pieces = [];
        cover.forEach(function (c) { if (c[0] > at + 1e-6) pieces.push([at, c[0]]); at = Math.max(at, c[1]); });
        if (at < 1 - 1e-6) pieces.push([at, 1]);
        pieces.forEach(function (pc) {
          if ((pc[1] - pc[0]) * Math.sqrt(L2) < 0.05) return;
          kept.push([[a[0] + dx * pc[0], a[1] + dy * pc[0]], [a[0] + dx * pc[1], a[1] + dy * pc[1]]]);
        });
      }
    });
    // Join the pieces end to end.
    var key = function (p) { return Math.round(p[0] * 100) + ',' + Math.round(p[1] * 100); };
    var used = [], adj = {}, out = [];
    kept.forEach(function (k, i) { [key(k[0]), key(k[1])].forEach(function (q) { (adj[q] = adj[q] || []).push(i); }); });
    kept.forEach(function (k, i) {
      if (used[i]) return;
      used[i] = true;
      var pts = [k[0], k[1]], end = k[1];
      for (var guard = 0; guard < kept.length; guard++) {
        var next = (adj[key(end)] || []).filter(function (j) { return !used[j]; })[0];
        if (next === undefined) break;
        used[next] = true;
        var s2 = kept[next];
        end = key(s2[0]) === key(end) ? s2[1] : s2[0];
        pts.push(end);
      }
      var closed = pts.length > 3 && key(pts[0]) === key(pts[pts.length - 1]);
      out.push({ pts: closed ? pts.slice(0, -1) : pts, closed: closed });
    });
    return out;
  }

  // A test grid for the laser: rows of power, columns of feed, a short line
  // each, to find the fold line's power on a scrap of the material.
  function laserTest(o) {
    var powers = [10, 20, 30, 40, 50, 60, 80, 100], f = o.foldFeed > 0 ? o.foldFeed : 1500;
    var cap = o.rapid > 0 ? o.rapid : Infinity;
    var feeds = [Math.round(f / 2), f, Math.round(f * 2), Math.round(f * 4)].map(function (v) { return Math.min(v, cap); });
    var x0 = 10, y0 = 10, len = 20, dx = 30, dy = 8;
    var L = [comment('Folding Box Maker: laser test grid for fold lines'), comment('X0 Y0 front left of a scrap, Z0 its top; ' + (powers.length) + ' rows x ' + feeds.length + ' columns'),
      comment('Pick the line that folds cleanly without cutting through'), comment('Laser: never leave it alone while it runs')];
    powers.forEach(function (p, i) { L.push(comment('Row ' + (i + 1) + ' at Y' + (y0 + i * dy) + ': ' + p + '% S' + sOf(p, o))); });
    feeds.forEach(function (fd, j) { L.push(comment('Column ' + (j + 1) + ' at X' + (x0 + j * dx) + ': F' + fd)); });
    L.push('G21 ; mm', 'G90 G17 G94');
    L = L.concat(laserStart(o));
    powers.forEach(function (p, i) {
      feeds.forEach(function (fd, j) {
        var x = x0 + j * dx, y = y0 + i * dy;
        L.push('G0 X' + f3(x) + ' Y' + f3(y) + ' S0', 'G1 X' + f3(x + len) + ' Y' + f3(y) + ' F' + f0(fd) + ' S' + sOf(p, o));
      });
    });
    L = L.concat(laserEnd(o));
    var text = L.join('\n') + '\n';
    if (text.split('\n').some(function (l) { return l.length > 79 || /[^\x20-\x7e]/.test(l) || /[!?~]/.test(l); })) throw new Error('A line broke the G-code rules');
    return text;
  }

  function assemble(header, start, body, end) { return header.concat(start, body, end).join('\n') + '\n'; }
  function toolChange(n, what) { return 'M6 T' + n + ' ; ' + String(what).replace(/[^\x20-\x7e]|[!?~]/g, '').slice(0, 40); }

  function headerLines(nr, o, head, fm, penFirst) {
    var i = nr.inputs, out = nr.outside;
    var L = [
      comment('Folding Box Maker: ' + nr.styleName + ', ' + nr.code),
      comment('Inside ' + r(i.length) + ' x ' + r(i.width) + ' x ' + r(i.height) + ' mm, outside ' + r(out.length) + ' x ' + r(out.width) + ' x ' + r(out.height) + ' mm'),
      comment('Material ' + r(i.thickness) + ' mm, ' + (i.joint === 'glue' ? 'glue tab' : 'tape joint') + ', allowance ' + r(i.foldAllowance) + ' t per fold'),
      comment('Tool: ' + HEADS[head] + (penFirst ? ', folds marked with a pen first' : ', folds: ' + FOLD_NAMES[fm])),
      comment('Sheet ' + r(o.sheetW) + ' x ' + r(o.sheetH) + ' mm, X0 Y0 its front left corner, Z0 its top')
    ];
    if (nr.style === 'trayLid') L.push(comment('The lid fits over the base with ' + r(i.clearance) + ' mm clearance'));
    if (nr.style === 'calibration') {
      L.push(comment('Calibration strip: fold both folds 90 deg the same way, into a U'));
      L.push(comment('Measure M, the inside between the two walls: it should be 40 mm'));
      L.push(comment('New Allowance per Fold = ' + r(i.foldAllowance) + ' + [40 - M] / ' + r(i.thickness)));
    }
    if (o.shareCuts && head !== 'endmill') L.push(comment('Shared cuts: edges that touch are cut once'));
    if (nr.inputs.printSide === 'outside') L.push(comment('Outside face up: folds bend away from you'));
    if (head === 'laser') L.push(comment('Laser: never leave it alone while it cuts cardboard or paper'));
    L.push('G21 ; mm', 'G90 G17 G94');
    return L;
  }
  function r(v) { return String(Math.round(v * 100) / 100); }
  function footer(o, spindle) {
    var L = ['G0 Z' + f3(o.travelZ)];
    if (spindle) L.push('M5 ; Spindle off');
    if (o.safeZ != null && isFinite(o.safeZ)) L.push('G53 G0 Z' + f3(o.safeZ) + ' ; Safe Z');
    if (o.imperial) L.push('G20 ; Back to inches');
    L.push('M30');
    return L;
  }

  // ----- pen -----

  function penStrokes(all, o, stats, foldsOnly) {
    var L = [], down = -Math.abs(o.penDown || 0), crease = -Math.abs(o.creaseDepth || 0.5);
    all.forEach(function (s) {
      if (foldsOnly && s.kind !== 'fold' && s.kind !== 'mark') return;
      var z = s.kind === 'fold' && o.foldMethod === 'crease' ? crease : down;
      var parts = (s.kind === 'fold' && o.foldMethod === 'dashed') || s.kind === 'perf' ? dashesPoly(s.pts, o.dash, o.gap) : [s.pts];
      parts.forEach(function (pts) {
        L.push('G0 X' + f3(pts[0][0]) + ' Y' + f3(pts[0][1]));
        L.push('G1 Z' + f3(z) + ' F' + f0(o.penPlunge));
        for (var i = 1; i < pts.length; i++) L.push('G1 X' + f3(pts[i][0]) + ' Y' + f3(pts[i][1]) + (i === 1 ? ' F' + f0(o.penFeed) : ''));
        L.push('G0 Z' + f3(o.travelZ));
        stats[s.kind === 'fold' || s.kind === 'mark' ? 'fold' : 'cut'] += polyLen(pts);
      });
    });
    return L;
  }
  function polyLen(pts) { var s = 0; for (var i = 1; i < pts.length; i++) s += dist(pts[i - 1], pts[i]); return s; }

  // ----- laser -----

  function sOf(pct, o) {
    if (!(pct > 0)) return 0;
    var max = o.sMax > 0 ? o.sMax : 1000, min = o.sMin > 0 ? o.sMin : 0;
    return Math.round(min + (max - min) * Math.min(100, pct) / 100);
  }
  function safeLine(o) { return o.safeZ != null && isFinite(o.safeZ) ? 'G53 G0 Z' + f3(o.safeZ) + ' ; Safe Z' : 'G0 Z' + f3(Math.max(o.travelZ || 3, (o.focusZ || 0) + 3)); }
  function laserStart(o) {
    var L = [];
    // grblHAL with more than one spindle: select the laser's (it may move the
    // head by the laser's offset, so at safe Z first).
    if (o.laserSpindle > 0) L.push(safeLine(o), 'M104 Q' + Math.round(o.laserSpindle) + ' ; Select the laser');
    L.push('G0 Z' + f3(o.focusZ || 0));
    if (o.air === 'M7' || o.air === 'M8') L.push(o.air + ' ; Air assist');
    L.push('M4 S0 ; Laser on at 0, dynamic power');
    return L;
  }
  function laserEnd(o) {
    var L = ['M5 S0 ; Laser off'];
    if (o.air === 'M7' || o.air === 'M8') L.push('M9');
    L.push(safeLine(o));
    if (o.laserSpindle > 0) L.push('M104 Q0 ; Back to the spindle');
    if (o.imperial) L.push('G20 ; Back to inches');
    L.push('M30');
    return L;
  }
  function laserStrokes(all, o, fm, stats) {
    var L = [], z0 = o.focusZ || 0;
    var zStep = o.zStep > 0 ? Math.min(o.zStep, (o.thickness || 1) / Math.max(1, (o.cutPasses || 1) - 1)) : 0;
    o = Object.assign({}, o, { zStep: zStep });
    all.forEach(function (s) {
      var fold = s.kind === 'fold' || s.kind === 'mark', low = s.kind === 'mark' || (s.kind === 'fold' && fm === 'line');
      var power = low ? o.foldPower : o.cutPower;
      var feed = low ? o.foldFeed : o.cutFeed;
      var passes = Math.max(1, Math.round(low ? o.foldPasses : o.cutPasses));
      var parts = (s.kind === 'fold' && fm === 'dashed') || s.kind === 'perf' ? dashesPoly(s.pts, o.dash, o.gap) : [s.pts];
      var S = sOf(power, o);
      for (var p = 0; p < passes; p++) {
        if (o.zStep > 0 && !fold) L.push('G0 Z' + f3(z0 - p * o.zStep));
        parts.forEach(function (pts) {
          L.push('G0 X' + f3(pts[0][0]) + ' Y' + f3(pts[0][1]) + ' S0');
          for (var i = 1; i < pts.length; i++) L.push('G1 X' + f3(pts[i][0]) + ' Y' + f3(pts[i][1]) + (i === 1 ? ' F' + f0(feed) + ' S' + S : ''));
          stats[fold ? 'fold' : 'cut'] += polyLen(pts);
        });
      }
      if (o.zStep > 0 && !fold && passes > 1) L.push('G0 Z' + f3(z0));
    });
    return L;
  }

  // ----- drag knife (the blade tip's path; DragKnife adds the offset) -----

  function knifeStrokes(all, o, fm, t, stats) {
    var L = [], cut = -Math.abs(o.cutDepth > 0 ? o.cutDepth : t + 0.2), score = -Math.abs(o.scoreDepth > 0 ? o.scoreDepth : t * 0.4);
    if (o.maxPlunge > 0) { cut = Math.max(cut, -o.maxPlunge); score = Math.max(score, -o.maxPlunge); }
    all.forEach(function (s) {
      var z = s.kind === 'fold' ? score : cut;
      var parts = s.kind === 'perf' ? dashesPoly(s.pts, Math.max(o.dash, 6), o.gap) : [s.pts];
      parts.forEach(function (pts) {
        L.push('G0 X' + f3(pts[0][0]) + ' Y' + f3(pts[0][1]));
        L.push('G1 Z' + f3(z) + ' F' + f0(o.knifePlunge));
        for (var i = 1; i < pts.length; i++) L.push('G1 X' + f3(pts[i][0]) + ' Y' + f3(pts[i][1]) + (i === 1 ? ' F' + f0(o.knifeFeed) : ''));
        L.push('G0 Z' + f3(o.travelZ));
        stats[s.kind === 'fold' ? 'fold' : 'cut'] += polyLen(pts);
      });
    });
    return L;
  }

  // ----- end mill -----

  function millStart(o) {
    var L = [];
    if (o.mainTool > 0 && o.atc && !o.penFirst) L.push(toolChange(o.mainTool, 'end mill'));
    L.push('G0 Z' + f3(o.travelZ));
    L.push('M3 S' + f0(o.rpm) + ' ; Spindle on');
    if (o.spindleDelay > 0) L.push('G4 P' + r(o.spindleDelay));
    return L;
  }
  function levels(depth, step) {
    var n = Math.max(1, Math.ceil(depth / Math.max(0.05, step) - 1e-9)), out = [];
    for (var i = 1; i <= n; i++) out.push(depth * i / n);
    return out;
  }
  function millStrokes(all, o, fm, t, stats, warn) {
    var L = [], br = (o.bit || 3.175) / 2, depth = o.millDepth > 0 ? o.millDepth : t + 0.3;
    var lv = levels(depth, o.passDepth > 0 ? o.passDepth : depth);
    var groove = o.grooveDepth > 0 ? Math.min(o.grooveDepth, t * 0.9) : t * 0.5;
    // Tabs: their top is tabHeight above the stock's bottom (Z -t); none when that's not below the top.
    var zTab = o.tabHeight > 0 && o.tabHeight < t ? -(t - o.tabHeight) : null;
    var cutLoop = function (pts, tabs) {
      var closed = pts.slice(0, -1);
      lv.forEach(function (d, k) {
        var last = k === lv.length - 1;
        L.push('G0 X' + f3(pts[0][0]) + ' Y' + f3(pts[0][1]));
        L.push('G1 Z' + f3(-d) + ' F' + f0(o.plunge));
        if (tabs && zTab != null && -d < zTab - 1e-9) emitTabbed(L, pts, -d, zTab, tabs, o);
        else for (var i = 1; i < pts.length; i++) L.push('G1 X' + f3(pts[i][0]) + ' Y' + f3(pts[i][1]) + (i === 1 ? ' F' + f0(o.feed) : ''));
        L.push('G0 Z' + f3(o.travelZ));
      });
      stats.cut += polyLen(pts);
      return closed;
    };
    all.forEach(function (s) {
      if (s.kind === 'mark') {
        L.push('G0 X' + f3(s.pts[0][0]) + ' Y' + f3(s.pts[0][1]));
        L.push('G1 Z' + f3(-Math.min(groove, 0.5)) + ' F' + f0(o.plunge));
        for (var i = 1; i < s.pts.length; i++) L.push('G1 X' + f3(s.pts[i][0]) + ' Y' + f3(s.pts[i][1]) + (i === 1 ? ' F' + f0(o.feed) : ''));
        L.push('G0 Z' + f3(o.travelZ));
        stats.fold += polyLen(s.pts);
        return;
      }
      if (s.kind === 'fold' || s.kind === 'perf') {
        // Dashed: each dash is a slot the bit's width, so the gaps are the bit
        // wider (or the slots would join), and cut through in the passes.
        var dashed = fm === 'dashed' || s.kind === 'perf';
        var parts = dashed ? dashesPoly(s.pts, Math.max(0.1, o.dash - 2 * br), o.gap + 2 * br) : [s.pts];
        var zs = dashed ? lv : levels(groove, o.passDepth > 0 ? o.passDepth : groove);
        parts.forEach(function (pts) {
          L.push('G0 X' + f3(pts[0][0]) + ' Y' + f3(pts[0][1]));
          // Down a pass, along; down the next, back.
          zs.forEach(function (d, k) {
            var run = k % 2 ? pts.slice().reverse().slice(1) : pts.slice(1);
            L.push('G1 Z' + f3(-d) + ' F' + f0(o.plunge));
            run.forEach(function (q, i) { L.push('G1 X' + f3(q[0]) + ' Y' + f3(q[1]) + (i === 0 ? ' F' + f0(o.feed) : '')); });
          });
          L.push('G0 Z' + f3(o.travelZ));
          stats.fold += polyLen(pts);
        });
        return;
      }
      var loop = s.closed ? s.pts.slice(0, -1) : null;
      if (!loop) return;
      var off = offsetLoops([loop], s.kind === 'outline' ? br : -br);
      if (!off.length) { warn.push('A cut ' + (s.kind === 'outline' ? 'outline' : 'opening') + ' is too small for a ' + r(2 * br) + ' mm bit: left out'); return; }
      off.forEach(function (p) {
        var c = p.concat([p[0]]);
        var tabs = s.kind === 'outline' && o.tabs > 0 && o.tabHeight > 0 && o.tabHeight < depth ? tabSpans(c, o.tabs, o.tabWidth + 2 * br) : null;
        cutLoop(c, tabs);
      });
    });
    return L;
  }
  function tabSpans(pts, n, w) {
    var total = polyLen(pts), out = [];
    if (total < n * w * 2) return null;
    for (var i = 0; i < n; i++) { var c = total * (i + 0.5) / n; out.push([c - w / 2, c + w / 2]); }
    return out;
  }
  // The last pass with the tabs left standing: up to the tab's top over each span.
  function emitTabbed(L, pts, zCut, zTab, spans, o) {
    var s = 0, inTab = false, first = true;
    var zAt = function (u) { return spans.some(function (sp) { return u > sp[0] + 1e-9 && u < sp[1] - 1e-9; }) ? zTab : zCut; };
    for (var i = 1; i < pts.length; i++) {
      var a = pts[i - 1], b = pts[i], l = dist(a, b), cuts = [0, l];
      spans.forEach(function (sp) { [sp[0], sp[1]].forEach(function (u) { if (u > s && u < s + l) cuts.push(u - s); }); });
      cuts.sort(function (x, y) { return x - y; });
      for (var k = 1; k < cuts.length; k++) {
        if (cuts[k] - cuts[k - 1] < 1e-9) continue;
        var mid = s + (cuts[k - 1] + cuts[k]) / 2, z = zAt(mid), u = cuts[k] / l;
        var tab = z === zTab;
        if (tab !== inTab) { L.push('G1 Z' + f3(z) + ' F' + f0(o.plunge)); inTab = tab; }
        L.push('G1 X' + f3(a[0] + (b[0] - a[0]) * u) + ' Y' + f3(a[1] + (b[1] - a[1]) * u) + (first ? ' F' + f0(o.feed) : ''));
        first = false;
      }
      s += l;
    }
  }

  // Run time in minutes: feed moves at their F, rapids at the machine's max feed.
  function estimate(text, o) {
    var x = 0, y = 0, z = 0, f = 1000, min = 0, rapid = o.rapid > 0 ? o.rapid : 3000;
    text.split('\n').forEach(function (line) {
      var code = line.replace(/\(.*?\)/g, '').replace(/;.*/, '');
      var g = /\bG0*([0-3])\b/.exec(code);
      if (/\bG53\b/.test(code)) return;
      var w = function (k) { var m = new RegExp(k + '(-?[\\d.]+)').exec(code); return m ? +m[1] : null; };
      var nf = w('F'); if (nf) f = nf;
      var p = /\bG4\b/.test(code) ? w('P') : null; if (p) { min += p / 60; return; }
      var nx = w('X'), ny = w('Y'), nz = w('Z');
      if (nx == null && ny == null && nz == null) return;
      var X = nx == null ? x : nx, Y = ny == null ? y : ny, Z = nz == null ? z : nz;
      var d = Math.sqrt((X - x) * (X - x) + (Y - y) * (Y - y) + (Z - z) * (Z - z));
      min += d / (g && g[1] === '0' ? rapid : f);
      x = X; y = Y; z = Z;
    });
    return min;
  }

  return { HEADS: HEADS, FOLDS: FOLDS, FOLD_NAMES: FOLD_NAMES, program: program, laserTest: laserTest, shareOutlines: shareOutlines, chainSegs: chainSegs, dashesPoly: dashesPoly, comment: comment, dashes: dashes, nearest: nearest,
    offsetLoops: offsetLoops, estimate: estimate, levels: levels };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = BoxGcode;
