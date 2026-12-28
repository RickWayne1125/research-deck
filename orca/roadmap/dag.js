/* Research Deck · roadmap dependency graph: grid layout and edge routing (no DOM, no SVG markup).
   Classic script. It defines globalThis.RoadmapDAG (window.RoadmapDAG in a page; module.exports too under Node):

   layout(tasks, visibleKeys, selected)
     tasks        [{ key, needs: [keys this task depends on] }]  (not modified)
     visibleKeys  keys of the tasks in view (a stage)
     selected     a key, or nothing
     -> { columns, rows, nodes: [{ key, col, row, related }], edges: [[fromKey, toKey]], free: [keys] }
     The graph holds the visible tasks, everything they depend on (transitively) and the tasks that directly depend
     on a visible task, with every dependency among those. Edges point upstream -> downstream (left -> right): a node's
     column is one past its furthest dependency, and a task that depends on nothing sits just left of its nearest
     dependent. Rows keep a chain on one row; separate chains get separate rows. col and row are 1-based CSS grid
     lines, one node per cell. free lists the visible tasks with no dependency either way (not placed on the grid).
     related: the selected task and everything up- or downstream of it; all true when no placed task is selected.
     Throws (err.code) DUPLICATE_KEY, UNKNOWN_KEY (a dependency or a visible key that is no task) or CYCLE.

   path(fromBox, toBox, boxes)
     Boxes are { left, right, top, bottom } in one coordinate space; boxes lists every node box, the two ends included.
     -> an SVG path "d": from the right middle of fromBox to 3 px before the left middle of toBox (room for an arrow
     head). Neighboring columns get one cubic; an edge that skips columns runs along a clear horizontal channel (a row
     gap, or 7 px outside the outermost boxes) and bends inside the column gaps, so it never crosses a box. Assumes
     grid cards: equal heights within a row, a column gap of at least 18 px and a row gap of at least 14 px. */
(function (root) {
  'use strict';

  var ARROW = 3;     // the path stops this far before the target box
  var PAD = 2;       // clearance kept from a box
  var OUTSIDE = 7;   // a channel above or below every box sits this far out
  var LANE = 3;      // within a row gap, edges coming from above run a little higher, from below a little lower

  function fail(code, message) {
    var err = new Error(message);
    err.code = code;
    throw err;
  }

  /* ---------- layout ---------- */

  function readGraph(tasks) {
    if (!Array.isArray(tasks)) throw new TypeError('tasks must be an array');
    var rank = new Map();
    tasks.forEach(function (t, i) {
      if (!t || typeof t.key !== 'string' || t.key === '') throw new TypeError('task ' + i + ' needs a non-empty string key');
      if (rank.has(t.key)) fail('DUPLICATE_KEY', 'duplicate task key: ' + t.key);
      rank.set(t.key, i);
    });
    var needs = new Map(), children = new Map();
    tasks.forEach(function (t) { children.set(t.key, []); });
    tasks.forEach(function (t) {
      var list = t.needs == null ? [] : t.needs;
      if (!Array.isArray(list)) throw new TypeError('needs of ' + t.key + ' must be an array');
      var own = [];
      list.forEach(function (k) {
        if (typeof k !== 'string' || !rank.has(k)) fail('UNKNOWN_KEY', 'unknown dependency ' + String(k) + ' of ' + t.key);
        if (own.indexOf(k) < 0) own.push(k);
      });
      own.sort(function (a, b) { return rank.get(a) - rank.get(b); });
      needs.set(t.key, own);
      own.forEach(function (k) { children.get(k).push(t.key); });
    });
    checkAcyclic(tasks, needs, children);
    return { rank: rank, needs: needs, children: children };
  }

  function checkAcyclic(tasks, needs, children) {
    var left = new Map(), queue = [], done = 0;
    tasks.forEach(function (t) {
      left.set(t.key, needs.get(t.key).length);
      if (!needs.get(t.key).length) queue.push(t.key);
    });
    while (queue.length) {
      var k = queue.pop();
      done++;
      children.get(k).forEach(function (c) {
        left.set(c, left.get(c) - 1);
        if (left.get(c) === 0) queue.push(c);
      });
    }
    if (done === tasks.length) return;
    /* every task still waiting depends on another waiting one: walk those links until one repeats */
    var start = null;
    tasks.forEach(function (t) { if (start === null && left.get(t.key) > 0) start = t.key; });
    var trail = [], at = start;
    while (trail.indexOf(at) < 0) {
      trail.push(at);
      at = needs.get(at).filter(function (k) { return left.get(k) > 0; })[0];
    }
    var loop = trail.slice(trail.indexOf(at)).reverse();
    fail('CYCLE', 'dependency cycle: ' + loop.concat(loop[0]).join(' -> '));
  }

  function layout(tasks, visibleKeys, selected) {
    var g = readGraph(tasks);
    if (!Array.isArray(visibleKeys)) throw new TypeError('visibleKeys must be an array');
    var byRank = function (a, b) { return g.rank.get(a) - g.rank.get(b); };

    var visible = [];
    visibleKeys.forEach(function (k) {
      if (typeof k !== 'string' || !g.rank.has(k)) fail('UNKNOWN_KEY', 'unknown visible task ' + String(k));
      if (visible.indexOf(k) < 0) visible.push(k);
    });
    visible.sort(byRank);

    /* scope: the visible tasks, all they depend on, and their direct dependents */
    var inScope = new Set(visible), stack = visible.slice();
    while (stack.length) {
      g.needs.get(stack.pop()).forEach(function (k) { if (!inScope.has(k)) { inScope.add(k); stack.push(k); } });
    }
    visible.forEach(function (k) { g.children.get(k).forEach(function (c) { inScope.add(c); }); });
    var scope = Array.from(inScope).sort(byRank);

    var parents = new Map(), kids = new Map(), edges = [];
    scope.forEach(function (k) { parents.set(k, []); kids.set(k, []); });
    scope.forEach(function (k) {
      g.needs.get(k).forEach(function (n) {
        if (!inScope.has(n)) return;
        parents.get(k).push(n);
        kids.get(n).push(k);
        edges.push([n, k]);
      });
    });
    var free = scope.filter(function (k) { return !parents.get(k).length && !kids.get(k).length; });
    var placed = scope.filter(function (k) { return parents.get(k).length || kids.get(k).length; });

    /* columns: longest path from the sources, then each source moves next to its nearest dependent */
    var order = topoOrder(placed, parents, kids, g.rank);
    var col = new Map();
    order.forEach(function (k) {
      var c = 1;
      parents.get(k).forEach(function (p) { c = Math.max(c, col.get(p) + 1); });
      col.set(k, c);
    });
    placed.forEach(function (k) {
      if (parents.get(k).length) return;
      var nearest = Infinity;
      kids.get(k).forEach(function (c) { nearest = Math.min(nearest, col.get(c)); });
      col.set(k, nearest - 1);
    });

    /* rows: one band of rows per connected group, a node on the row of its highest dependency where that cell is free */
    var group = components(placed, parents, kids);
    var row = new Map(), taken = new Set(), nextBase = 1;
    group.forEach(function (members) {
      var base = nextBase, maxCol = 0;
      members.forEach(function (k) { maxCol = Math.max(maxCol, col.get(k)); });
      for (var c = 1; c <= maxCol; c++) {
        var here = members.filter(function (k) { return col.get(k) === c; }).map(function (k) {
          var want = null;
          parents.get(k).forEach(function (p) { want = want === null ? row.get(p) : Math.min(want, row.get(p)); });
          return { key: k, want: want };
        });
        here.sort(function (a, b) {
          var wa = a.want === null ? Infinity : a.want, wb = b.want === null ? Infinity : b.want;
          return wa - wb || g.rank.get(a.key) - g.rank.get(b.key);
        });
        var waiting = [];
        here.forEach(function (n) {
          if (n.want !== null && !taken.has(c + ':' + n.want)) place(n.key, c, n.want);
          else waiting.push(n);
        });
        waiting.forEach(function (n) { place(n.key, c, nearestFree(c, n.want === null ? base : n.want, base)); });
      }
      members.forEach(function (k) { nextBase = Math.max(nextBase, row.get(k) + 1); });
    });
    function place(k, c, r) { row.set(k, r); taken.add(c + ':' + r); }
    function nearestFree(c, from, base) {
      for (var step = 0; ; step++) {
        if (!taken.has(c + ':' + (from + step))) return from + step;
        if (step && from - step >= base && !taken.has(c + ':' + (from - step))) return from - step;
      }
    }

    /* related: the selected task and its whole up- and downstream */
    var related = null;
    if (typeof selected === 'string' && row.has(selected)) {
      related = new Set([selected]);
      [parents, kids].forEach(function (links) {
        var todo = [selected];
        while (todo.length) {
          links.get(todo.pop()).forEach(function (k) { if (!related.has(k)) { related.add(k); todo.push(k); } });
        }
      });
    }

    var columns = 0, rows = 0;
    var nodes = placed.map(function (k) {
      columns = Math.max(columns, col.get(k));
      rows = Math.max(rows, row.get(k));
      return { key: k, col: col.get(k), row: row.get(k), related: related ? related.has(k) : true };
    });
    nodes.sort(function (a, b) { return a.col - b.col || a.row - b.row; });
    edges.sort(function (a, b) {
      return col.get(a[0]) - col.get(b[0]) || row.get(a[0]) - row.get(b[0]) || col.get(a[1]) - col.get(b[1]) || row.get(a[1]) - row.get(b[1]);
    });
    return { columns: columns, rows: rows, nodes: nodes, edges: edges, free: free };
  }

  function topoOrder(keys, parents, kids, rank) {
    var left = new Map(), ready = [], out = [];
    keys.forEach(function (k) { left.set(k, parents.get(k).length); if (!left.get(k)) ready.push(k); });
    while (ready.length) {
      ready.sort(function (a, b) { return rank.get(a) - rank.get(b); });
      var k = ready.shift();
      out.push(k);
      kids.get(k).forEach(function (c) { left.set(c, left.get(c) - 1); if (!left.get(c)) ready.push(c); });
    }
    return out;
  }

  /* connected groups (ignoring direction), each in task order, ordered by their first task */
  function components(keys, parents, kids) {
    var seen = new Set(), out = [];
    keys.forEach(function (k) {
      if (seen.has(k)) return;
      var members = [], todo = [k];
      seen.add(k);
      while (todo.length) {
        var at = todo.pop();
        members.push(at);
        parents.get(at).concat(kids.get(at)).forEach(function (n) { if (!seen.has(n)) { seen.add(n); todo.push(n); } });
      }
      out.push(members.sort(function (a, b) { return keys.indexOf(a) - keys.indexOf(b); }));
    });
    return out;
  }

  /* ---------- path ---------- */

  function readBox(b, name) {
    if (!b || typeof b !== 'object') throw new TypeError(name + ' must be a box');
    var o = { left: Number(b.left), right: Number(b.right), top: Number(b.top), bottom: Number(b.bottom) };
    if (![o.left, o.right, o.top, o.bottom].every(isFinite) || o.right < o.left || o.bottom < o.top) {
      throw new TypeError(name + ' must have finite left <= right and top <= bottom');
    }
    return o;
  }
  function sameBox(a, b) { return a.left === b.left && a.right === b.right && a.top === b.top && a.bottom === b.bottom; }
  function num(v) { var r = Math.round(v * 10) / 10; return String(r === 0 ? 0 : r); }
  function pt(x, y) { return num(x) + ' ' + num(y); }

  function path(fromBox, toBox, boxes) {
    var a = readBox(fromBox, 'fromBox'), b = readBox(toBox, 'toBox');
    if (boxes == null) boxes = [];
    if (!Array.isArray(boxes)) throw new TypeError('boxes must be an array');
    var x0 = a.right, y0 = (a.top + a.bottom) / 2, x1 = b.left - ARROW, y1 = (b.top + b.bottom) / 2;

    /* the boxes standing between the two columns */
    var obstacles = [], top = Math.min(a.top, b.top), bottom = Math.max(a.bottom, b.bottom);
    boxes.forEach(function (raw, i) {
      if (raw === fromBox || raw === toBox) return;
      var o = readBox(raw, 'boxes[' + i + ']');
      top = Math.min(top, o.top); bottom = Math.max(bottom, o.bottom);
      if (sameBox(o, a) || sameBox(o, b)) return;
      if (o.left < x1 && o.right > x0) obstacles.push(o);
    });
    var lo = Math.min(y0, y1) - PAD, hi = Math.max(y0, y1) + PAD;
    var clear = !obstacles.some(function (o) { return o.top < hi && o.bottom > lo; });
    if (clear || x1 <= x0) {
      var dx = x1 > x0 ? (x1 - x0) / 2 : 12;
      return 'M' + pt(x0, y0) + ' C' + pt(x0 + dx, y0) + ' ' + pt(x1 - dx, y1) + ' ' + pt(x1, y1);
    }

    /* the free horizontal channels across all of them: row gaps, outside the outermost boxes, or the ends' own rows */
    var spans = obstacles.map(function (o) { return [o.top, o.bottom]; }).sort(function (p, q) { return p[0] - q[0] || p[1] - q[1]; });
    var merged = [];
    spans.forEach(function (s) {
      var last = merged[merged.length - 1];
      if (last && s[0] < last[1] + 2 * PAD) last[1] = Math.max(last[1], s[1]);
      else merged.push([s[0], s[1]]);
    });
    var channels = [
      { y: merged[0][0] - OUTSIDE, half: OUTSIDE },
      { y: merged[merged.length - 1][1] + OUTSIDE, half: OUTSIDE }
    ];
    for (var i = 0; i + 1 < merged.length; i++) {
      channels.push({ y: (merged[i][1] + merged[i + 1][0]) / 2, half: (merged[i + 1][0] - merged[i][1]) / 2 });
    }
    [y0, y1].forEach(function (y) {
      var free = merged.every(function (m) { return y <= m[0] - PAD || y >= m[1] + PAD; });
      if (free) channels.push({ y: y, half: 0 });
    });
    /* the shortest detour; on a tie one inside the whole graph's height, then the lower one */
    channels.forEach(function (ch) {
      ch.cost = Math.abs(y0 - ch.y) + Math.abs(ch.y - y1);
      ch.outside = ch.y <= top || ch.y >= bottom ? 1 : 0;
    });
    channels.sort(function (p, q) { return p.cost - q.cost || p.outside - q.outside || q.y - p.y; });
    var ch = channels[0];
    var shift = ch.half ? Math.min(LANE, Math.max(0, ch.half - 2 * PAD)) : 0;
    var yc = ch.y + (y0 < ch.y ? -shift : y0 > ch.y ? shift : 0);

    var xa = Infinity, xb = -Infinity;
    obstacles.forEach(function (o) { xa = Math.min(xa, o.left); xb = Math.max(xb, o.right); });
    xa = Math.max(xa, x0); xb = Math.min(Math.max(xb, xa), x1);

    var d = 'M' + pt(x0, y0);
    if (Math.abs(yc - y0) >= 0.5) {
      var ma = (x0 + xa) / 2;
      d += ' C' + pt(ma, y0) + ' ' + pt(ma, yc) + ' ' + pt(xa, yc);
    }
    d += ' L' + pt(xb, yc);
    if (Math.abs(y1 - yc) >= 0.5) {
      var mb = (xb + x1) / 2;
      d += ' C' + pt(mb, yc) + ' ' + pt(mb, y1) + ' ' + pt(x1, y1);
    } else d += ' L' + pt(x1, y1);
    return d;
  }

  // Keep the two graphs disjoint, even when a story and a task have the same key.
  // refs are membership, never dependency edges. Only ledger acceptance clears needs.
  function overview(doc) {
    const { stages, stories, tasks } = doc;
    const graph = readGraph(tasks);
    const byKey = new Map(tasks.map(t => [t.key, t]));
    const questions = new Map();
    const groups = stages.map(() => new Set());
    const membership = new Map();
    const unmet = new Map();
    const research = stories.map(q => {
      if (!Number.isInteger(q.stage) || !groups[q.stage]) fail('UNKNOWN_STAGE', 'stage of ' + q.key);
      questions.set(q.key, { story: q, tasks: [], next: [] });
      return { key: q.key, needs: [...new Set(q.prev)] };
    });
    let lineage;
    try {
      lineage = layout(research, research.map(q => q.key));
    } catch (error) {
      // The ledger permits a loop in research context. Preserve the actual links
      // as a list without presenting a false topological order or blocking work.
      if (error.code !== 'CYCLE') throw error;
      lineage = { cycle: true, nodes: [], free: research.map(q => q.key), edges: [] };
    }
    for (const q of research) {
      for (const k of q.needs) {
        questions.get(k).next.push(q.key);
        if (lineage.cycle) lineage.edges.push([k, q.key]);
      }
    }
    for (const t of tasks) {
      const indices = new Set();
      for (const k of new Set(t.refs)) {
        const entry = questions.get(k);
        if (!entry) fail('UNKNOWN_REF', 'unknown story ' + k + ' of ' + t.key);
        entry.tasks.push(t);
        indices.add(entry.story.stage);
        groups[entry.story.stage].add(t);
      }
      membership.set(t.key, [...indices].sort((a, b) => a - b));
      unmet.set(t.key, graph.needs.get(t.key).filter(k => byKey.get(k).state !== 'done'));
    }
    function progress(list) {
      return { tasks: list, done: list.filter(t => t.state === 'done').length, total: list.length };
    }
    // A filtered chain includes every upstream and downstream task and the
    // prerequisites of visible joins. Do not pull in siblings of upstream tasks.
    function scope(keys) {
      const seen = new Set(keys);
      for (const links of [graph.children, graph.needs]) {
        const queue = [...seen];
        while (queue.length) {
          for (const k of links.get(queue.pop())) {
            if (!seen.has(k)) { seen.add(k); queue.push(k); }
          }
        }
      }
      return tasks.filter(t => seen.has(t.key));
    }
    return {
      overall: progress(tasks), stages: groups.map(group => progress([...group])),
      questions, membership, unmet, lineage, scope, byKey,
      needs: graph.needs, children: graph.children,
    };
  }

  var api = { layout: layout, path: path, overview: overview };
  root.RoadmapDAG = api;
  if (typeof module === 'object' && module && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
