// The opened file never authorizes an operation. Only the live loopback board can.
let generation = 0
let lastDoc
let liveProject
let published = ''
let publishing = false

// Use only Orca's documented root variables, never colors or text from the document.
// Resolve colors in the frame so expressions such as color-mix() cannot reach the phone.
function framePalette() {
  const root = document.documentElement
  const mode = root.classList.contains('dark') ? 'dark' : root.classList.contains('light') ? 'light' : null
  if (!mode) return
  const style = getComputedStyle(root)
  const readToken = name => style.getPropertyValue('--orca-' + name).trim()
  const vars = {}
  const probe = document.createElement('span')
  probe.hidden = true
  document.body.append(probe)
  try {
    for (const name of (
      'background foreground card card-foreground popover popover-foreground primary primary-foreground ' +
      'secondary secondary-foreground muted muted-foreground accent accent-foreground destructive ' +
      'destructive-foreground border input ring'
    ).split(' ')) {
      const value = readToken(name)
      if (!value || !CSS.supports('color', value)) continue
      probe.style.color = value
      vars[name] = getComputedStyle(probe).color
    }
    const radius = readToken('radius')
    if (radius && CSS.supports('border-radius', radius)) {
      probe.style.borderRadius = radius
      const length = getComputedStyle(probe).borderTopLeftRadius
      if (/^[0-9.]+px$/.test(length)) vars.radius = length
    }
    for (const name of ['font-sans', 'font-mono']) {
      const value = readToken(name)
      if (value && value.length <= 512 && /^[\p{L}\p{N}_ '",.-]+$/u.test(value) &&
          CSS.supports('font-family', value)) vars[name] = value
    }
  } finally {
    probe.remove()
  }
  if (vars.background && vars.foreground) return { mode, vars }
}

// Only one publication in flight. If Orca changes theme mid-request, send the newest next.
let publishAgain = false
async function publishTheme() {
  if (!liveProject) return
  if (publishing) {
    publishAgain = true
    return
  }
  publishing = true
  try {
    const theme = framePalette()
    if (!theme) return
    const payload = { project: liveProject, theme }
    const id = JSON.stringify(payload)
    if (published === id) return
    const result = await orca.plugin.request('deck', payload, { timeoutMs: 5000 })
    if (result?.ok) published = id
  } catch {
    // Styling must never interrupt viewing or editing. Retry on the next live refresh.
  } finally {
    publishing = false
    if (publishAgain) {
      publishAgain = false
      publishTheme()
    }
  }
}

async function refresh(data) {
  const notice = document.getElementById('notice')
  const id = ++generation
  try {
    if (data.schema !== 1) throw Error('schema')
    document.documentElement.lang = data.lang
    if (!window.deckDisplay) {
      window.renderRoadmap(data)
      notice.hidden = true
      return
    }
    const send = (action) =>
      orca.plugin.request('deck', action ? { project: data.project, action } : { project: data.project }, {
        timeoutMs: 20000,
      })
    let result
    try {
      result = await send()
    } catch {}
    if (generation !== id) return
    const live = result?.ok && result.board.project === data.project
    liveProject = live ? data.project : undefined
    if (result?.needsTheme) published = ''
    if (live) publishTheme()
    window.deckDisplay(live ? result.board : data, live ? send : null)
    notice.hidden = !!live
    notice.textContent = live ? '' : '只读 · 本地服务未连接或此项目未注册。'
  } catch {
    if (generation !== id) return
    window.deckInvalid?.()
    liveProject = undefined
    notice.hidden = false
    notice.textContent = 'Invalid roadmap. Check the file. / 无法读取路线图，请检查文件。'
  }
}
orca.document.onDidChange(({ content }) => {
  liveProject = undefined
  try {
    lastDoc = JSON.parse(content.text)
  } catch {
    lastDoc = {}
  }
  refresh(lastDoc)
})
if (window.deckDisplay) {
  orca.on('theme', publishTheme)
  setInterval(() => {
    if (lastDoc && !document.hidden) refresh(lastDoc)
  }, 10000)
}
