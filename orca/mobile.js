// The pairing bookmark carries the local access key in its fragment only.
const key = location.hash.slice(1)
const notice = document.getElementById('notice')
let last = ''

// A palette never changes the document revision. Apply it even while a task form is open.
let lastTheme = ''
let appliedTokens = []
function applyTheme(header) {
  if (!header || header === lastTheme) return
  const root = document.documentElement
  const theme = header === 'none' ? null : JSON.parse(header)
  const entries = Object.entries(theme?.vars || {})
  for (const name of appliedTokens) root.style.removeProperty(name)
  appliedTokens = []
  for (const mode of ['light', 'dark']) root.classList.toggle(mode, theme?.mode === mode)
  for (const [token, value] of entries) {
    if (!/^[a-z-]+$/.test(token) || typeof value !== 'string' || /[;{}<>:]|url\s*\(/i.test(value)) continue
    const type = token.startsWith('font-') ? 'font-family' : token === 'radius' ? 'border-radius' : 'color'
    if (CSS.supports(type, value)) {
      const name = '--orca-' + token
      root.style.setProperty(name, value)
      appliedTokens.push(name)
    }
  }
  lastTheme = header
}

async function send(action) {
  const res = await fetch('/action', {
    method: 'POST',
    cache: 'no-store',
    signal: AbortSignal.timeout(22000),
    headers: { 'Content-Type': 'application/json', 'X-Deck-Key': key },
    body: JSON.stringify(action),
  })
  const data = await res.json()
  if (!res.ok) return { ok: false, error: data.error || '请核对原生操作进度' }
  last = ''
  return { ok: true, board: data }
}
async function update() {
  if (document.hidden && last) return
  try {
    const response = await fetch('board', {
      signal: AbortSignal.timeout(8000),
      cache: 'no-store',
      headers: { 'X-Deck-Key': key },
    })
    if (!response.ok) throw new Error('unavailable')
    try {
      applyTheme(response.headers.get('X-Deck-Theme'))
    } catch {
      // A rejected palette must not affect board updates.
    }
    const body = await response.text()
    if (body + response.headers.get('X-Deck-Control') !== last) {
      let board
      try {
        board = JSON.parse(body)
        if (board?.schema !== 1) throw new Error('schema')
      } catch {
        last = ''
        document.title = 'Research Deck · Roadmap'
        window.deckInvalid?.()
        notice.hidden = false
        notice.textContent = '路线图格式无效。'
        return
      }
      document.documentElement.lang = board.lang
      window.deckDisplay(board, response.headers.get('X-Deck-Control') === 'on' ? send : null)
      document.title = (typeof board.title === 'string' && board.title.trim() || 'Research Deck') + ' · Roadmap'
      last = body + response.headers.get('X-Deck-Control')
    }
    const status = response.headers.get('X-Deck-Sync')
    notice.hidden = status !== 'offline' && status !== 'rejected'
    notice.textContent =
      status === 'rejected'
        ? 'Check pending updates · 部分回报未能同步，请让 Lead 核对任务版本'
        : 'Bot sync offline · Bot 同步已断开，显示上次记录'
  } catch {
    notice.hidden = false
    notice.textContent = 'Disconnected. Open the paired link again. / 未连接，请重新打开配对链接。'
  }
}
let timer
let running = false
async function refresh() {
  if (running) return
  running = true
  clearTimeout(timer)
  try {
    await update()
  } finally {
    running = false
    timer = setTimeout(refresh, 4500)
  }
}
document.addEventListener('visibilitychange', refresh)
window.addEventListener('hashchange', () => location.reload())
refresh()
