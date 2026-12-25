// The pairing bookmark carries the local access key in its fragment only.
const key = location.hash.slice(1)
const notice = document.getElementById('notice')
let last = ''
async function update() {
  if (document.hidden) return
  try {
    const response = await fetch('board', {signal:AbortSignal.timeout(8000), cache:'no-store', headers:{'X-Deck-Key': key}})
    if (!response.ok) throw new Error('unavailable')
    const body = await response.text()
    if (body !== last) {
      const board = JSON.parse(body)
      if (board.schema !== 1) throw new Error('schema')
      document.documentElement.lang = board.lang
      window.renderRoadmap(board)
      document.title = board.title + ' · Roadmap'
      last = body
    }
    const status = response.headers.get('X-Deck-Sync')
    notice.hidden = status !== 'offline' && status !== 'rejected'
    notice.textContent = status === 'rejected'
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
  try { await update() } finally {
    running = false
    timer = setTimeout(refresh, 4500)
  }
}
document.addEventListener('visibilitychange', refresh)
window.addEventListener('hashchange', () => location.reload())
refresh()
