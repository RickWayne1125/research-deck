import assert from 'node:assert/strict'
import { once } from 'node:events'
import { constants } from 'node:fs'
import fs from 'node:fs/promises'
import { createServer } from 'node:http'
import { homedir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import activate from '../orca/roadmap/worker.mjs'

const project = 'abcdef0123'
const action = { project, op: 'edit', key: 'T1', seq: 0, title: '检查' }
const board = { project, schema: 1, tasks: [] }
const key = 'x'.repeat(48)

async function fixture(t) {
  const requests = []
  const response = { status: 200, value: board }
  const server = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    requests.push({ path: req.url, headers: req.headers, method: req.method, body: Buffer.concat(chunks).toString() })
    res.writeHead(response.status, response.headers)
    res.end(JSON.stringify(response.value))
  })
  t.after(() => server.close())
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const port = server.address().port
  const config = { port, project, control: true, key }
  const registry = { projects: { [project]: '/example/config.json' } }
  const file = { uid: process.getuid(), mode: 0o100600, isFile: () => true, size: 100 }
  const files = new Map([
    [join(homedir(), '.config', 'research-deck', 'orca.json'), registry],
    [registry.projects[project], config],
  ])
  t.mock.method(fs, 'open', async (path, flags) => {
    assert.ok(flags & constants.O_NOFOLLOW)
    return { stat: async () => file, readFile: async () => JSON.stringify(files.get(path)), close: async () => {} }
  })
  let request
  activate({ panels: { handle(name, fn) { assert.equal(name, 'deck'); request = fn } } })
  return { request, requests, response, config, registry, file }
}

test('reads the registered board, forwards the exact action to the same host', async t => {
  const { request, requests, config } = await fixture(t)
  const expected = { ok: true, board }
  assert.deepEqual(await request({ project }), expected)
  assert.deepEqual(await request({ project, action }, { signal: new AbortController().signal }), expected)
  assert.deepEqual(requests.map(r => [r.method, r.path]), [['GET', '/board'], ['POST', '/action']])
  assert.equal(requests[0].body, '')
  assert.deepEqual(JSON.parse(requests[1].body), action)
  for (const r of requests) {
    assert.equal(r.headers['x-deck-key'], key)
    assert.equal(r.headers.origin, 'http://127.0.0.1:' + config.port)
  }
})

test('rejects unsupported actions, other projects and unsafe configuration before any network call', async t => {
  const { request, requests, config, file, registry } = await fixture(t)
  for (const bad of [null, { project: '../other' }, { project: 'aaaaaa1111' },
    ...[{ project: 'eeeeeeeeee' }, { op: 'shell' }, { key: '../' }, { seq: -1 }].map(v => ({ project, action: { ...action, ...v } }))]) {
    assert.equal((await request(bad)).ok, false)
  }
  for (const [obj, name, value] of [[file, 'uid', file.uid + 1], [file, 'mode', 0o644],
    [config, 'control', false], [config, 'project', 'bbbbbb1111'], [config, 'port', 123],
    [config, 'key', 'short'], [registry.projects, project, 'relative/path']]) {
    const prior = obj[name]
    obj[name] = value
    assert.equal((await request({ project })).ok, false)
    obj[name] = prior
  }
  assert.equal(requests.length, 0)
})

test('fails closed on redirects, wrong boards, cancellation and echoed secrets, passes safe conflicts', async t => {
  const { request, requests, response, config } = await fixture(t)
  response.status = 307
  response.headers = { Location: 'http://127.0.0.1:' + config.port + '/elsewhere' }
  assert.equal((await request({ project, action })).ok, false)
  assert.equal(requests.length, 1)
  response.headers = { 'X-Deck-Control': 'off' }
  response.status = 200
  assert.equal((await request({ project })).ok, false)
  response.headers = {}
  response.value = { ...board, project: 'bbbbbb1111' }
  assert.equal((await request({ project })).ok, false)
  response.value = { ...board, title: key }
  assert.equal((await request({ project })).ok, false)
  response.status = 409
  response.value = { error: key }
  assert.ok(!JSON.stringify(await request({ project, action })).includes(key))
  response.value = { error: '版本冲突' }
  assert.deepEqual(await request({ project, action }), { ok: false, error: '版本冲突' })
  const count = requests.length
  assert.equal((await request({ project, action }, { signal: AbortSignal.abort() })).ok, false)
  assert.equal(requests.length, count)
})

test('theme forwarding uses only a fixed protected route, separate from board actions', async t => {
  const { request, requests, response } = await fixture(t)
  const theme = { mode: 'dark', vars: { background: '#101010', foreground: '#fff', radius: '6px' } }
  response.headers = { 'X-Deck-Theme': 'none' }
  assert.equal((await request({ project })).needsTheme, true)
  response.value = { ok: true }
  assert.deepEqual(await request({ project, theme }), { ok: true })
  assert.equal(requests[1].method, 'POST')
  assert.equal(requests[1].path, '/theme')
  assert.equal(requests[1].headers['x-deck-key'], key)
  assert.deepEqual(JSON.parse(requests[1].body), { project, theme })
  for (const bad of [{ project, action, theme }, { project, board, theme }, { project, theme: {} },
    ...[{ primary: 'url(x)' }, { user: 'test' }, { background: key }, { background: 'a; color: white' }].map(
      v => ({ project, theme: { ...theme, vars: { ...theme.vars, ...v } } }))]) {
    assert.equal((await request(bad)).ok, false)
  }
  assert.equal(requests.length, 2)
})

test('sends only fixed, confirmed collaboration operations', async t => {
  const { request, requests } = await fixture(t)
  const item = { project, op:'collaborate', key:'T1', seq:0, mode:'review', confirmed:true }
  for (const delta of [{mode: 'unsupported'}, {mode: 'constructor'}, {confirmed: false}, {confirmed: 'true'}, {prompt: 'hidden'}, {agent: 'codex'}, {target: 'elsewhere'}]) {
    assert.equal((await request({project,action:{...item,...delta}})).ok, false)
  }
  assert.equal(requests.length, 0)
  for (const mode of ['discuss','review','cross-validate','debate']) {
    const action = {...item,mode}
    assert.equal((await request({project,action})).ok,true)
    assert.deepEqual(JSON.parse(requests.at(-1).body),action)
  }
})
