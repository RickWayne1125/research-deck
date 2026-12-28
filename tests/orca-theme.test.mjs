import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'

const editor = await readFile(new URL('../orca/roadmap/editor.js', import.meta.url), 'utf8')
const mobile = await readFile(new URL('../orca/mobile.js', import.meta.url), 'utf8')
const project = '0123456789'
const board = { project, schema: 1, lang: 'zh', tasks: [], title: 'test' }
const settle = () => new Promise(resolve => setImmediate(resolve))

test('editor publishes only host variables for registered live projects, including mid-session theme changes', async () => {
  const calls = []
  const tokens = { background: 'rgb(1, 2, 3)', foreground: '#fff', radius: '8px', 'font-sans': 'system-ui', secret: 'ignored' }
  let mode = 'dark'
  let change, switchTheme, poll
  let live = true
  let reset = false
  const root = { classList: { contains: name => name === mode } }
  vm.runInNewContext(editor, {
    CSS: { supports: () => true },
    getComputedStyle: node => node === root
      ? { getPropertyValue: key => tokens[key.slice(7)] || '' }
      : { color: node.style.color, borderTopLeftRadius: node.style.borderRadius },
    document: {
      documentElement: root, body: { append() {} }, createElement: () => ({ style: {}, remove() {} }), getElementById: () => ({}),
    },
    window: { deckDisplay() {} },
    setInterval(handler) { poll = handler },
    orca: {
      document: { onDidChange(handler) { change = handler } },
      on(name, handler) { assert.equal(name, 'theme'); switchTheme = handler },
      plugin: { request(name, payload) {
        assert.equal(name, 'deck')
        if (payload.theme) calls.push(JSON.parse(JSON.stringify(payload)))
        return Promise.resolve({ ok: live, board, needsTheme: reset })
      } },
    },
  })
  change({ content: { text: JSON.stringify({ ...board, theme: { mode: 'rogue' }, private: 'ignored' }) } })
  await settle()
  const { secret, ...allowed } = tokens
  assert.deepEqual(calls, [{ project, theme: { mode, vars: allowed } }])
  poll()
  await settle()
  assert.equal(calls.length, 1)
  mode = 'light'
  tokens.background = '#ffffff'
  await switchTheme()
  assert.equal(calls[1].theme.mode, 'light')
  assert.equal(calls[1].theme.vars.background, '#ffffff')
  reset = true
  poll()
  await settle()
  assert.equal(calls.length, 3)
  live = false
  change({ content: { text: JSON.stringify(board) } })
  await settle()
  mode = 'dark'
  await switchTheme()
  assert.equal(calls.length, 3)
})

test('mobile recolors an unchanged board without rebuilding forms or persisting old theme variables', async () => {
  const vars = new Map()
  const classes = new Set()
  let shown = 0
  let poll
  let header
  const root = {
    classList: { toggle(name, on) { if (on) classes.add(name); else classes.delete(name) } },
    style: { setProperty(name, value) { vars.set(name, value) }, removeProperty(name) { vars.delete(name) } },
  }
  const sandbox = {
    CSS: { supports: () => true },
    location: { hash: '#sample' }, AbortSignal, clearTimeout,
    setTimeout(fn) { poll = fn },
    document: { documentElement: root, getElementById: () => ({}), addEventListener() {} },
    window: { deckDisplay() { shown++ }, addEventListener() {} },
    async fetch() {
      return { ok: true, headers: { get(name) { return name === 'X-Deck-Theme' ? header : null } }, text: async () => JSON.stringify(board) }
    },
  }
  header = JSON.stringify({ mode: 'dark', vars: { background: '#123', foreground: '#fff', radius: '5px' } })
  vm.runInNewContext(mobile, sandbox)
  await settle()
  assert.ok(classes.has('dark'))
  assert.equal(vars.get('--orca-background'), '#123')
  header = JSON.stringify({ mode: 'light', vars: { background: '#fff', foreground: '#123' } })
  await poll()
  assert.deepEqual([...classes], ['light'])
  assert.ok(!vars.has('--orca-radius'))
  assert.equal(vars.get('--orca-background'), '#fff')
  header = 'none'
  await poll()
  assert.equal(classes.size, 0)
  assert.equal(vars.size, 0)
  assert.equal(shown, 1)
})
