'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const DAG = require('../orca/roadmap/dag.js')
const example = require('./orca-overview.fixture.cjs')

test('membership is many-to-many, with distinct global and stage denominators', () => {
  const doc = example()
  const snapshot = structuredClone(doc)
  const m = DAG.overview(doc)
  assert.equal(m.questions.size, 6)
  assert.equal(m.lineage.edges.length, 7)
  for (const [a, b] of m.lineage.edges) assert.notEqual(m.questions.get(a).story.stage, m.questions.get(b).story.stage)
  assert.equal([...m.needs.values()].flat().length, 4)
  assert.deepEqual(m.membership.get('S1'), [0, 1])
  assert.deepEqual([m.overall.done, m.overall.total], [4, 16])
  assert.deepEqual(m.stages.map(p => [p.done, p.total]), [[2, 4], [2, 5], [0, 4], [1, 4]])
  assert.deepEqual(m.questions.get('Q1').next, ['Q3', 'Q4'])
  assert.deepEqual(doc, snapshot)
})

test('focused and filtered scopes retain both branches and prerequisites across stages', () => {
  const m = DAG.overview(example())
  const scope = m.scope(['C1'])
  assert.deepEqual(scope.map(x => x.key), ['S1', 'C1', 'V1', 'C2', 'E2'])
  assert.equal(DAG.layout(scope, scope.map(t => t.key)).edges.length, 4)
  assert.deepEqual(m.scope(['W2']).map(x => x.key), ['W2'])
  assert.deepEqual(m.unmet.get('E4'), [])
  assert.deepEqual(m.unmet.get('W2'), [])
  assert.deepEqual(m.unmet.get('V1'), [])
  assert.deepEqual(m.unmet.get('E2'), ['V1', 'C2'])
  assert.deepEqual(m.unmet.get('C2'), ['C1'])
  // Raw ledger state, never navigation, stage order, Worker completion or review.
  const doc = example()
  const c1 = doc.tasks.find(t => t.key === 'C1')
  c1.run = { state: 'succeeded' }
  for (const state of ['changes', 'review', 'verified', 'done']) {
    c1.state = state
    const m = DAG.overview(doc)
    assert.deepEqual(m.unmet.get('C2'), state === 'done' ? [] : ['C1'])
  }
})

test('duplicate links collapse independently, repeated task identities are rejected', () => {
  const doc = example()
  doc.tasks[0].refs.push('Q1', 'Q2')
  doc.tasks[4].needs.push('S1')
  doc.stories[2].prev.push('Q1')
  const m = DAG.overview(doc)
  assert.equal(m.stages[0].total, 4)
  assert.equal(m.questions.get('Q1').tasks.length, 2)
  assert.equal(m.lineage.edges.length, 7)
  assert.deepEqual(m.needs.get('V1'), ['S1'])
  doc.tasks.push(doc.tasks[0])
  assert.throws(() => DAG.overview(doc), { code: 'DUPLICATE_KEY' })
})

test('missing references, duplicate questions, invalid stages and cycles are distinguished', () => {
  for (const [change, code] of [
    [d => d.tasks[0].refs.push('missing'), 'UNKNOWN_REF'],
    [d => d.stories[0].prev.push('missing'), 'UNKNOWN_KEY'],
    [d => d.stories.push(d.stories[0]), 'DUPLICATE_KEY'],
    [d => { d.stories[0].stage = 999 }, 'UNKNOWN_STAGE'],
    [d => d.tasks[0].needs.push('missing'), 'UNKNOWN_KEY'],
    [d => d.tasks[0].needs.push('E2'), 'CYCLE'],
  ]) {
    const doc = example()
    change(doc)
    assert.throws(() => DAG.overview(doc), { code })
  }
  const doc = example()
  doc.stories[0].prev.push('Q6')
  const m = DAG.overview(doc)
  assert.ok(m.lineage.cycle)
  assert.equal(m.lineage.edges.length, 8)
  assert.deepEqual(m.unmet.get('W2'), [])
})

test('zero, one and many stages, isolated questions, identical story/task keys, long chains', () => {
  for (const n of [0, 1, 3, 9, 41]) {
    const keys = Array.from({ length: n }, (_, i) => 'K' + i)
    const m = DAG.overview({
      stages: keys.map(title => ({ title })),
      stories: keys.map((key, stage) => ({ key, stage, prev: [] })),
      tasks: keys.map((key, i) => ({ key, refs: [key], state: 'done', needs: keys.slice(Math.max(0, i - 1), i) })),
    })
    assert.equal(m.stages.length, n)
    assert.equal(m.lineage.free.length, n)
    assert.equal(m.overall.done, n)
    assert.equal(m.scope(keys.slice(0, 1)).length, n)
    assert.ok(m.stages.every(p => p.total === 1 && p.done === 1))
  }
})
