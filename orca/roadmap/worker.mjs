// Only this desktop worker reads the local registry. Never accept a path,
// origin, header, host or CLI command from a roadmap document or panel.
import { constants } from 'node:fs'
import fs from 'node:fs/promises'
import { request } from 'node:http'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'

const actions = new Set(['edit', 'bind', 'launch', 'interrupt', 'check', 'cancel', 'collaborate'])
const collaborationModes = new Set(['discuss', 'cross-validate', 'review', 'debate'])
const invalid = { ok: false, error: '请求无效，请刷新任务。' }
const unavailable = { ok: false, error: '本地服务未连接，或项目未启用控制。' }
const uncertain = { ok: false, error: '未收到有效回执，请先核对任务状态，不要重复提交。' }

async function readPrivate(path) {
  if (typeof path !== 'string' || !isAbsolute(path)) throw Error('config')
  const fd = await fs.open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = await fd.stat()
    if (!stat.isFile() || stat.uid !== process.getuid() || (stat.mode & 0o7777) !== 0o600 || stat.size > 65536) {
      throw Error('config')
    }
    return JSON.parse(await fd.readFile('utf8'))
  } finally {
    await fd.close()
  }
}

const paletteTokens = new Set((
  'background foreground card card-foreground popover popover-foreground primary primary-foreground ' +
  'secondary secondary-foreground muted muted-foreground accent accent-foreground destructive ' +
  'destructive-foreground border input ring radius font-sans font-mono'
).split(' '))

function validPalette(theme) {
  if (!theme || Object.keys(theme).length !== 2 || !['dark', 'light'].includes(theme.mode) ||
      !theme.vars?.background || !theme.vars?.foreground) return false
  return Object.entries(theme.vars).every(([name, value]) => paletteTokens.has(name) &&
    typeof value === 'string' && value.length <= 512 && !/[;{}<>:\u0000-\u001f]|url\s*\(/i.test(value))
}

function exchange({ port, key }, body, signal, isTheme) {
  const headers = { 'X-Deck-Key': key, Origin: 'http://127.0.0.1:' + port }
  if (body) {
    headers['Content-Type'] = 'application/json'
    headers['Content-Length'] = Buffer.byteLength(body)
  }
  // No redirects or proxy resolution. A timed-out write is never retried.
  return new Promise((resolve, reject) => {
    const req = request({
      hostname: '127.0.0.1', port, headers, signal, agent: false,
      method: body ? 'POST' : 'GET', path: isTheme ? '/theme' : body ? '/action' : '/board',
    }, res => {
      const chunks = []
      let size = 0
      res.on('error', reject)
      res.on('data', chunk => {
        size += chunk.length
        if (size > 1024 * 1024 - 128) res.destroy(Error('response size'))
        else chunks.push(chunk)
      })
      res.on('end', () => resolve({
        status: res.statusCode, control: res.headers['x-deck-control'],
        needsTheme: res.headers['x-deck-theme'] === 'none',
        text: Buffer.concat(chunks).toString('utf8'),
      }))
    })
    req.on('error', reject)
    req.end(body)
  })
}

async function deck(input, { signal } = {}) {
  const { project, action, theme } = input ?? {}
  const isTheme = theme !== undefined
  if (isTheme && (action !== undefined || Object.keys(input).length !== 2 || !validPalette(theme))) return invalid
  if (typeof project !== 'string' || !/^[a-f0-9]{10}$/.test(project)) return invalid
  if (action !== undefined && (!actions.has(action?.op) || action.project !== project ||
      typeof action.key !== 'string' || !/^[A-Za-z0-9_-]{1,20}$/.test(action.key) ||
      !Number.isSafeInteger(action.seq) || action.seq < 0)) return invalid
  // The trusted bridge supplies all context. Never forward a caller's prompt,
  // model, path, raw evidence or target chat as a collaboration parameter.
  if (action?.op === 'collaborate' && (action.confirmed !== true ||
      !collaborationModes.has(action.mode) ||
      Object.keys(action).sort().join(',') !== 'confirmed,key,mode,op,project,seq')) return invalid
  let sent = false
  try {
    const registry = await readPrivate(join(homedir(), '.config', 'research-deck', 'orca.json'))
    const config = await readPrivate(registry.projects[project])
    const { key, port } = config
    if (config.project !== project || config.control !== true ||
        typeof key !== 'string' || !/^[A-Za-z0-9]{32,512}$/.test(key) ||
        !Number.isInteger(port) || port < 1024 || port > 65535) return unavailable
    const deadline = AbortSignal.timeout(15000)
    sent = action !== undefined
    const body = JSON.stringify(isTheme ? { project, theme } : action)
    if (isTheme && body.includes(key)) return invalid
    const { status, control, text, needsTheme } = await exchange(config, body,
      signal ? AbortSignal.any([signal, deadline]) : deadline, isTheme)
    const data = JSON.parse(text)
    // Never forward a configuration value even in a JSON-escaped response.
    if (JSON.stringify(data).includes(key)) return sent ? uncertain : unavailable
    if (isTheme) return status === 200 && data?.ok === true ? { ok: true } : unavailable
    if (status === 200 && control !== 'off' && data?.schema === 1 && data.project === project && Array.isArray(data.tasks)) {
      return needsTheme ? { ok: true, board: data, needsTheme } : { ok: true, board: data }
    }
    if (sent && status >= 400 && status < 500 && typeof data?.error === 'string' &&
        data.error.length > 0 && data.error.length <= 180 && !/[\u0000-\u001f<>]/.test(data.error)) {
      return { ok: false, error: data.error }
    }
  } catch {
    // Never send filesystem, socket or parser errors (possibly containing secrets) to the frame.
  }
  return sent ? uncertain : unavailable
}

export default function activate(orca) {
  orca.panels.handle('deck', deck)
}
