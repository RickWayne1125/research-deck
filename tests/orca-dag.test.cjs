// Unit tests for orca/roadmap/dag.js (RoadmapDAG.layout and RoadmapDAG.path). Run: node --test tests/orca-dag.test.cjs
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

require(path.join(__dirname, '..', 'orca', 'roadmap', 'dag.js'));
const DAG = globalThis.RoadmapDAG;

/* ---------- helpers ---------- */
const T = (key, ...needs) => ({ key, needs });
const byKey = (out) => Object.fromEntries(out.nodes.map((n) => [n.key, n]));
const keysOf = (out) => out.nodes.map((n) => n.key).sort();

function deepFreeze(o) {
  if (o && typeof o === 'object') { Object.values(o).forEach(deepFreeze); Object.freeze(o); }
  return o;
}
function rng(seed) { // mulberry32
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function shuffle(list, rand) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

/* the documented scope, computed independently: visible + all upstream + direct downstream of visible */
function expectedScope(tasks, visible) {
  const needs = new Map(tasks.map((t) => [t.key, [...new Set(t.needs)]]));
  const scope = new Set(visible);
  const stack = [...visible];
  while (stack.length) for (const n of needs.get(stack.pop())) if (!scope.has(n)) { scope.add(n); stack.push(n); }
  for (const t of tasks) if (t.needs.some((n) => visible.includes(n))) scope.add(t.key);
  const edges = [];
  for (const t of tasks) if (scope.has(t.key)) for (const n of needs.get(t.key)) if (scope.has(n)) edges.push(`${n}>${t.key}`);
  const touched = new Set(edges.flatMap((e) => e.split('>')));
  const free = [...scope].filter((k) => !touched.has(k));
  return { scope, edges: edges.sort(), free: free.sort(), placed: [...touched].sort() };
}

/* CSS grid cells, as the UI lays them out: equal-height cards per row */
const DESKTOP = { w: 200, colGap: 18, h: 72, rowGap: 14 };
const MOBILE = { w: 132, colGap: 18, h: 96, rowGap: 14 };
function cell(m, col, row) {
  const left = (col - 1) * (m.w + m.colGap), top = (row - 1) * (m.h + m.rowGap);
  return { left, right: left + m.w, top, bottom: top + m.h };
}

/* sample an SVG d made of M, L and C into points */
function sample(d) {
  const tok = d.match(/[MCL]|-?\d+(?:\.\d+)?/g);
  assert.ok(tok && tok[0] === 'M', `path must start with M: ${d}`);
  const pts = [];
  let i = 0, cur = null;
  const xy = () => [Number(tok[i++]), Number(tok[i++])];
  while (i < tok.length) {
    const c = tok[i++];
    if (c === 'M') { cur = xy(); pts.push(cur); }
    else if (c === 'L') {
      const p = xy();
      for (let k = 1; k <= 24; k++) pts.push([cur[0] + (p[0] - cur[0]) * k / 24, cur[1] + (p[1] - cur[1]) * k / 24]);
      cur = p;
    } else if (c === 'C') {
      const p1 = xy(), p2 = xy(), p3 = xy();
      for (let k = 1; k <= 48; k++) {
        const t = k / 48, u = 1 - t;
        pts.push([0, 1].map((j) => u * u * u * cur[j] + 3 * u * u * t * p1[j] + 3 * u * t * t * p2[j] + t * t * t * p3[j]));
      }
      cur = p3;
    } else assert.fail(`unexpected token ${c} in ${d}`);
  }
  return pts;
}
const inside = (p, b, tol = 0.5) => p[0] > b.left + tol && p[0] < b.right - tol && p[1] > b.top + tol && p[1] < b.bottom - tol;

function assertRoute(d, from, to, boxes) {
  const pts = sample(d);
  const [sx, sy] = pts[0], [ex, ey] = pts[pts.length - 1];
  assert.ok(Math.abs(sx - from.right) < 0.06 && Math.abs(sy - (from.top + from.bottom) / 2) < 0.06, `start of ${d}`);
  assert.ok(Math.abs(ex - (to.left - 3)) < 0.06 && Math.abs(ey - (to.top + to.bottom) / 2) < 0.06, `end of ${d}`);
  for (const p of pts) for (const b of boxes) assert.ok(!inside(p, b), `${d} enters box ${JSON.stringify(b)} at ${p}`);
}

/* ---------- layout ---------- */
test('a chain runs left to right on one row', () => {
  const out = DAG.layout([T('a'), T('b', 'a'), T('c', 'b')], ['a', 'b', 'c'], null);
  assert.deepEqual(out, {
    columns: 3, rows: 1,
    nodes: [
      { key: 'a', col: 1, row: 1, related: true },
      { key: 'b', col: 2, row: 1, related: true },
      { key: 'c', col: 3, row: 1, related: true }
    ],
    edges: [['a', 'b'], ['b', 'c']],
    free: []
  });
});

test('separate chains each keep their own row', () => {
  const out = DAG.layout([T('a'), T('b', 'a'), T('c'), T('d', 'c'), T('e', 'd')], ['a', 'b', 'c', 'd', 'e'], '');
  const n = byKey(out);
  assert.equal(n.a.row, n.b.row);
  assert.equal(n.c.row, n.d.row);
  assert.equal(n.d.row, n.e.row);
  assert.notEqual(n.a.row, n.c.row);
  assert.equal(out.rows, 2);
  assert.equal(out.columns, 3);
});

test('branches and joins: one node per cell, every edge points right', () => {
  const tasks = [T('a'), T('b', 'a'), T('c', 'a'), T('d', 'b', 'c'), T('e', 'a', 'd')];
  const out = DAG.layout(tasks, tasks.map((t) => t.key), null);
  const n = byKey(out);
  assert.equal(new Set(out.nodes.map((x) => `${x.col}:${x.row}`)).size, out.nodes.length);
  for (const [f, t] of out.edges) assert.ok(n[f].col < n[t].col, `${f} -> ${t}`);
  assert.deepEqual([n.a.col, n.b.col, n.c.col, n.d.col, n.e.col], [1, 2, 2, 3, 4]);
  assert.equal(n.d.row, n.a.row, 'a join takes the row of its highest dependency');
  assert.deepEqual(out.edges.map((e) => e.join('>')).sort(), ['a>b', 'a>c', 'a>e', 'b>d', 'c>d', 'd>e']);
});

test('a task with no dependencies sits next to its nearest dependent', () => {
  const out = DAG.layout([T('a'), T('b', 'a'), T('c', 'b'), T('d', 'c', 'x'), T('x')], ['a', 'b', 'c', 'd', 'x'], null);
  const n = byKey(out);
  assert.equal(n.x.col, n.d.col - 1);
  assert.equal(n.d.row, n.a.row);
  assert.notEqual(n.x.row, n.c.row);
});

test('a displaced branch does not push another chain off its row', () => {
  const tasks = [T('p1'), T('p2'), T('x', 'p1'), T('y', 'p1'), T('z', 'p2'), T('j', 'x', 'z')];
  const n = byKey(DAG.layout(tasks, tasks.map((t) => t.key), null));
  assert.equal(n.x.row, n.p1.row);
  assert.equal(n.z.row, n.p2.row);
  assert.notEqual(n.y.row, n.x.row);
  assert.notEqual(n.y.row, n.z.row);
});

test('scope: visible tasks, all upstream, direct downstream; nothing unrelated', () => {
  const tasks = [
    T('a'), T('b', 'a'), T('c', 'b'),       // c is visible; a, b upstream
    T('d', 'c'), T('e', 'd'),               // d depends on c (shown); e only on d (not shown)
    T('w', 'c', 'x'), T('x'),               // w depends on c (shown); x feeds only w (not shown)
    T('z', 'a'),                            // z depends on an upstream task only (not shown)
    T('u'), T('v', 'u')                     // unrelated
  ];
  const out = DAG.layout(tasks, ['c'], null);
  assert.deepEqual(keysOf(out), ['a', 'b', 'c', 'd', 'w']);
  assert.deepEqual(out.edges.map((e) => e.join('>')).sort(), ['a>b', 'b>c', 'c>d', 'c>w']);
  assert.deepEqual(out.free, []);
});

test('free holds only visible tasks with no dependency either way', () => {
  const tasks = [T('a'), T('b', 'a'), T('solo'), T('later', 'solo2'), T('solo2')];
  const out = DAG.layout(tasks, ['b', 'solo', 'solo2'], null);
  assert.deepEqual(out.free, ['solo']);
  assert.deepEqual(keysOf(out), ['a', 'b', 'later', 'solo2']);
  assert.ok(!out.nodes.some((x) => x.key === 'solo'));
});

test('nothing visible, or only free tasks: an empty grid', () => {
  assert.deepEqual(DAG.layout([T('a'), T('b', 'a')], [], null), { columns: 0, rows: 0, nodes: [], edges: [], free: [] });
  assert.deepEqual(DAG.layout([T('a'), T('b')], ['b', 'a'], 'a'), { columns: 0, rows: 0, nodes: [], edges: [], free: ['a', 'b'] });
});

test('related: the selected task with its whole up- and downstream', () => {
  const tasks = [T('a'), T('b', 'a'), T('c', 'b', 'd'), T('d'), T('e', 'c'), T('f', 'd')];
  const keys = tasks.map((t) => t.key);
  const rel = (sel) => Object.fromEntries(DAG.layout(tasks, keys, sel).nodes.map((x) => [x.key, x.related]));
  assert.deepEqual(rel('b'), { a: true, b: true, c: true, d: false, e: true, f: false });
  assert.deepEqual(rel('d'), { a: false, b: false, c: true, d: true, e: true, f: true });
  for (const none of [null, undefined, '', 'missing']) assert.ok(Object.values(rel(none)).every(Boolean), String(none));
  const withFree = DAG.layout(tasks.concat(T('solo')), keys.concat('solo'), 'solo');
  assert.ok(withFree.nodes.every((x) => x.related), 'a selected free task leaves the graph fully related');
});

test('rejects cycles, unknown keys and duplicates', () => {
  const code = (fn, c) => assert.throws(fn, (e) => e.code === c, c);
  code(() => DAG.layout([T('a', 'b'), T('b', 'a')], ['a'], null), 'CYCLE');
  code(() => DAG.layout([T('a', 'a')], ['a'], null), 'CYCLE');
  code(() => DAG.layout([T('a'), T('b', 'a', 'd'), T('c', 'b'), T('d', 'c')], ['a'], null), 'CYCLE');
  code(() => DAG.layout([T('a'), T('q', 'r'), T('r', 'q')], ['a'], null), 'CYCLE');
  assert.throws(() => DAG.layout([T('a', 'b'), T('b', 'a')], [], null), /b -> a -> b|a -> b -> a/);
  code(() => DAG.layout([T('a', 'nope')], ['a'], null), 'UNKNOWN_KEY');
  code(() => DAG.layout([T('a')], ['a', 'nope'], null), 'UNKNOWN_KEY');
  code(() => DAG.layout([T('a'), T('a')], ['a'], null), 'DUPLICATE_KEY');
  assert.throws(() => DAG.layout(null, [], null), TypeError);
  assert.throws(() => DAG.layout([T('a')], 'a', null), TypeError);
  assert.throws(() => DAG.layout([{ key: '' }], [], null), TypeError);
  assert.throws(() => DAG.layout([{ key: 'a', needs: 'b' }], [], null), TypeError);
});

test('inputs are not modified and the result does not depend on visible order', () => {
  const tasks = deepFreeze([T('a'), T('b', 'a', 'a'), T('c', 'b'), T('d', 'a'), T('e')]);
  const visible = deepFreeze(['c', 'd', 'e', 'c']);
  const before = JSON.stringify([tasks, visible]);
  const one = DAG.layout(tasks, visible, 'b');
  assert.equal(JSON.stringify([tasks, visible]), before);
  assert.deepEqual(DAG.layout(tasks, ['e', 'd', 'c'], 'b'), one);
  assert.deepEqual(DAG.layout(tasks, visible, 'b'), one);
  assert.deepEqual(one.edges, [['a', 'b'], ['a', 'd'], ['b', 'c']], 'repeated needs give one edge');
});

test('random graphs: scope, cells, order, relations and routes', () => {
  for (let seed = 1; seed <= 250; seed++) {
    const rand = rng(seed);
    const n = 4 + Math.floor(rand() * 22), p = 0.05 + rand() * 0.25;
    const made = [];
    for (let i = 0; i < n; i++) {
      const needs = [];
      for (let j = 0; j < i; j++) if (rand() < p) needs.push(`t${j}`);
      made.push(T(`t${i}`, ...needs));
    }
    const tasks = deepFreeze(shuffle(made, rand));
    const visible = tasks.filter(() => rand() < 0.5).map((t) => t.key);
    const want = expectedScope(tasks, visible);
    const out = DAG.layout(tasks, visible, null);
    const where = byKey(out);
    const msg = `seed ${seed}`;

    assert.deepEqual(keysOf(out), want.placed, msg);
    assert.deepEqual(out.edges.map((e) => e.join('>')).sort(), want.edges, msg);
    assert.deepEqual([...out.free].sort(), want.free, msg);
    assert.ok(out.free.every((k) => visible.includes(k)), msg);
    const cells = new Set();
    for (const x of out.nodes) {
      assert.ok(Number.isInteger(x.col) && x.col >= 1 && x.col <= out.columns, msg);
      assert.ok(Number.isInteger(x.row) && x.row >= 1 && x.row <= out.rows, msg);
      assert.ok(!cells.has(`${x.col}:${x.row}`), `${msg}: duplicate cell`);
      cells.add(`${x.col}:${x.row}`);
      assert.equal(x.related, true, msg);
    }
    if (out.nodes.length) {
      assert.equal(out.columns, Math.max(...out.nodes.map((x) => x.col)), msg);
      assert.equal(out.rows, Math.max(...out.nodes.map((x) => x.row)), msg);
      for (let c = 1; c <= out.columns; c++) assert.ok(out.nodes.some((x) => x.col === c), `${msg}: empty column ${c}`);
    } else assert.deepEqual([out.columns, out.rows], [0, 0], msg);
    for (const [f, t] of out.edges) assert.ok(where[f].col < where[t].col, `${msg}: ${f} -> ${t}`);

    if (out.nodes.length) { // related matches reachability in the drawn graph
      const sel = out.nodes[Math.floor(rand() * out.nodes.length)].key;
      const reach = (dir) => {
        const seen = new Set([sel]), todo = [sel];
        while (todo.length) {
          const at = todo.pop();
          for (const e of out.edges) {
            const [from, to] = dir ? e : [e[1], e[0]];
            if (from === at && !seen.has(to)) { seen.add(to); todo.push(to); }
          }
        }
        return seen;
      };
      const rel = new Set([...reach(true), ...reach(false)]);
      for (const x of DAG.layout(tasks, visible, sel).nodes) assert.equal(x.related, rel.has(x.key), `${msg}: related ${x.key}`);
    }

    for (const m of [DESKTOP, MOBILE]) { // every edge reaches its target without crossing a card
      const box = Object.fromEntries(out.nodes.map((x) => [x.key, cell(m, x.col, x.row)]));
      const all = Object.values(box);
      for (const [f, t] of out.edges) assertRoute(DAG.path(box[f], box[t], all), box[f], box[t], all);
    }
  }
});

/* ---------- path ---------- */
test('neighboring columns: one cubic from the right middle to 3 px before the left middle', () => {
  const a = cell(DESKTOP, 1, 1), b = cell(DESKTOP, 2, 1), c = cell(DESKTOP, 2, 2);
  assert.equal(DAG.path(a, b, [a, b, c]), 'M200 36 C207.5 36 207.5 36 215 36');
  assert.equal(DAG.path(a, c, [a, b, c]), 'M200 36 C207.5 36 207.5 122 215 122');
});

test('a skip edge goes around the card in between, through a row gap', () => {
  const a = cell(DESKTOP, 1, 1), mid = cell(DESKTOP, 2, 1), b = cell(DESKTOP, 3, 1), low = cell(DESKTOP, 2, 2);
  for (const boxes of [[a, mid, b], [a, mid, b, low]]) {
    const d = DAG.path(a, b, boxes);
    assert.match(d, / L/);
    assertRoute(d, a, b, boxes);
    const ys = sample(d).map((q) => q[1]);
    assert.ok(Math.max(...ys) > mid.bottom && Math.max(...ys) < mid.bottom + 14, `${d} uses the gap under the row`);
  }
});

test('a skip edge whose way is clear stays a single cubic', () => {
  const a = cell(MOBILE, 1, 1), b = cell(MOBILE, 3, 1), low = cell(MOBILE, 2, 2);
  const d = DAG.path(a, b, [a, b, low]);
  assert.doesNotMatch(d, /L/);
  assertRoute(d, a, b, [a, b, low]);
});

test('a skip across rows bends only inside the column gaps', () => {
  const m = MOBILE;
  const a = cell(m, 1, 3), b = cell(m, 4, 1);
  const boxes = [a, b, cell(m, 2, 1), cell(m, 2, 2), cell(m, 2, 3), cell(m, 3, 1), cell(m, 3, 2), cell(m, 3, 3), cell(m, 1, 1), cell(m, 4, 3)];
  const d = DAG.path(a, b, boxes);
  assertRoute(d, a, b, boxes);
  assert.equal(d, DAG.path(a, b, boxes.slice().reverse()), 'deterministic, whatever the order of boxes');
});

test('the two ends are recognized in boxes by identity or by value', () => {
  const a = cell(DESKTOP, 1, 1), b = cell(DESKTOP, 2, 1);
  const plain = DAG.path(a, b, []);
  assert.equal(DAG.path(a, b, [a, b]), plain);
  assert.equal(DAG.path(a, b, [{ ...a }, { ...b }]), plain);
  assert.equal(DAG.path(a, b), plain);
});

test('path rejects malformed boxes', () => {
  const a = cell(DESKTOP, 1, 1), b = cell(DESKTOP, 2, 1);
  assert.throws(() => DAG.path(null, b, []), TypeError);
  assert.throws(() => DAG.path(a, { left: 0, right: 'x', top: 0, bottom: 1 }, []), TypeError);
  assert.throws(() => DAG.path(a, b, [{ left: 5, right: 1, top: 0, bottom: 1 }]), TypeError);
  assert.throws(() => DAG.path(a, b, 'boxes'), TypeError);
});
