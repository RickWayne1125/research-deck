const fs = require('node:fs')
const fixture = require('../orca-overview.fixture.cjs')
const path = require('node:path')
const output = process.argv[2]
const filter = process.argv[3]
const read = p => fs.readFileSync('orca/' + p, 'utf8')
const js = name => read(name === 'mobile.js' ? name : 'roadmap/' + name)
const mobileFiles = [...read('bridge.py').match(/MOBILE_SCRIPTS = \((.+)\)/)[1].matchAll(/"\/([^"]+)"/g)].map(v => v[1])
const scripts = name => name === 'deck.js' ? mobileFiles.map(js).join('\n;\n') : js(name)
const policy = "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'none'; base-uri 'none'; form-action 'none'\">"
function mock(board, mode, control) {
  // The WebKit window is deliberately offscreen. Let visibilitychange drive the real mobile refresh.
  Object.defineProperty(document, 'hidden', { value: false })
  window.allowed = control
  window.publish = () => window.replace ? window.replace() : document.dispatchEvent(new Event('visibilitychange'))
  window.row = key => current.tasks.find(t => t.key === key)
  window.input = (selector, value) => {
    const el = find(selector)
    el.value = value
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
  }
  const errors = window.errors = []
  const calls = window.calls = []
  window.current = board
  addEventListener('error', e => errors.push(e.message))
  addEventListener('unhandledrejection', e => errors.push(String(e.reason)))
  addEventListener('securitypolicyviolation', e => errors.push(e.violatedDirective))
  document.documentElement.className = mode
  const fail = (msg) => { throw Error(msg) }
  window.assert = (v, m) => { if (!v) fail(m) }
  window.find = s => document.querySelector(s)
  window.all = s => Array.from(document.querySelectorAll(s))
  window.tap = s => {
    const el = find(s)
    assert(el && !el.disabled && el.getBoundingClientRect().height, 'missing or disabled ' + s)
    el.scrollIntoView({ block: 'center', inline: 'center' })
    const b = el.getBoundingClientRect()
    const hit = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)
    assert(el.contains(hit), 'covered ' + s + ' by ' + hit?.outerHTML?.slice(0, 80))
    el.click()
  }
  window.action = (s, parent = '') => tap(parent + ' [data-do="' + s + '"]')
  window.selectStage = index => {
    const field = find('#stage')
    field.value = index
    field.dispatchEvent(new Event('change', { bubbles: true }))
  }
  const copy = () => structuredClone(window.current)
  const handle = (a) => {
    assert(allowed && a.project === current.project, 'unexpected action')
    const t = current.tasks.find(o => o.key === a.key)
    assert(t && t.seq === a.seq, 'action identity mismatch')
    calls.push(structuredClone(a))
    if (a.op === 'collaborate') {
      t.collaboration = {mode:a.mode, status:'queued'}
      return // collaboration state does not bump task sequence or board revision
    }
    if (a.op === 'edit') {
      t.controlNote = '已保存任务与依赖'
      for (const p of ['title', 'accept', 'owner', 'needs']) t[p] = a[p]
    } else if (a.op === 'launch') t.pending = { uncertain: false }
    else if (a.op === 'interrupt') t.run.state = 'stopped'
    else if (a.op === 'bind') {
      t.native = { number: 999, status: 'planned', version: 1 }
      t.controlNote = '已关联原生 Bot Item #999'
    }
    else if (a.op === 'cancel') delete t.pending
    else fail('unexpected op ' + a.op)
    current.revision++
    t.seq++
  }
  window.orca = {
    on() {},
    document: { onDidChange(f) { window.replace = () => f({ content: { text: window.raw ?? JSON.stringify(copy()) } }); window.replace() } },
    plugin: { async request(name, payload) {
      assert(name === 'deck' && payload.project === current.project, 'wrong mock host')
      if (payload.theme) return { ok: true }
      if (payload.action) handle(payload.action)
      return { ok: allowed, board: copy() }
    } },
  }
  window.fetch = async (url, opts) => {
    if (url === '/action') handle(JSON.parse(opts.body))
    else if (url !== 'board') fail('unexpected URL ' + url)
    return {
      ok: true, headers: { get(n) {
        if (n === 'X-Deck-Theme') return JSON.stringify({ mode, vars: {} })
        if (n === 'X-Deck-Control') return allowed ? 'on' : 'off'
        return null
      } },
      text: async () => window.raw ?? JSON.stringify(copy()), json: async () => copy(),
    }
  }
  window.inspectPage = () => ({
    viewport: [innerWidth, innerHeight], y:scrollY, panel:find('.task-panel')?.getBoundingClientRect().top, page: [document.documentElement.scrollWidth, document.documentElement.scrollHeight],
    theme: document.documentElement.className, stage: find('#stage')?.value, tasks: all('[data-node]').length,
    graphs: all('.canvas').map(c => [c.className, c.clientWidth, c.parentElement.clientWidth, c.querySelectorAll('svg > g').length]),
    holds: all('.inspect .block-note, .inspect .warn, .inspect .recent, .inspect .task-note').map(el=>el.textContent),
    alert: find('#device [role=alert]:not([hidden])')?.textContent, version: find('.edit small')?.textContent,
    message: find('#message')?.textContent, calls: calls.map(c => c.op), errors,
  })
  window.verifyPage = () => {
    assert(!errors.length, errors.join(', '))
    assert(!/\b(null|undefined|NaN)\b|\[object Object\]/.test(document.body.innerText + document.title), 'unusable text')
    assert(document.documentElement.scrollWidth <= innerWidth + 1, 'page width overflow')
    for (const grid of all('.canvas')) {
      const svg=grid.querySelector('svg')
      if(!svg.getBoundingClientRect().width) continue
      const nodes = [...grid.querySelectorAll('[data-cell]')].map(n=>n.getBoundingClientRect())
      assert(svg.querySelectorAll('g').length===JSON.parse(svg.dataset.arcs).length, 'missing arrows')
      for (const p of svg.querySelectorAll('g > path:first-child')) {
        const offset=svg.getBoundingClientRect()
        const len=p.getTotalLength()
        for (let i=1; i<60; i++) {
          const {x,y}=p.getPointAtLength(len*i/60)
          assert(!nodes.some(b=>x+offset.x>b.left+.6 && x+offset.x<b.right-.6 && y+offset.y>b.top+.6 && y+offset.y<b.bottom-.6),'edge through card')
        }
      }
    }
    for (const el of all('.stage-rail button, .node, .question, .member, .inspect, .actions, .phase, .nav button, .task-panel, .research, .chip')) {
      if (el.clientWidth) assert(el.scrollWidth <= el.clientWidth + 2, el.className + ' clipped ' + el.scrollWidth + '/' + el.clientWidth)
    }
    if (innerWidth < 681) {
      for (const el of all('.map, .canvas')) assert(el.scrollWidth <= el.clientWidth + 1, 'narrow map overflow')
      for (const el of all('#device button, .phasebtn, .switch, .checks label, dialog button')) {
        const b = el.getBoundingClientRect()
        if (b.width && !el.disabled) assert(b.height >= 43.9 && b.width >= 43.9, el.outerHTML.slice(0,100) + ' target ' + b.width + '/' + b.height)
      }
    }
    assert(document.documentElement.classList.contains(mode), 'theme not applied')
  }
}
const cases = []
function add(name, width, height, mode, mobile, steps, board=fixture(), control=true) {
  const init = '('+mock.toString()+')('+JSON.stringify(board).replaceAll('<','\\u003c')+','+JSON.stringify(mode)+','+control+');'
  const html = read(mobile ? 'mobile.html' : 'roadmap/editor.html')
    .replace('<head>', '<head>'+policy+'<script>'+init+'</script>')
    .replace(/<link rel="stylesheet" href="([^"]+)">/g, (_,n) => '<style>'+js(n)+'</style>')
    .replace(/<script src="([^"]+)"><\/script>/g, (_,n) => '<script>'+scripts(n)+'</script>')
  if (filter && !name.match(filter)) return
  fs.writeFileSync(path.join(output, name + '.html'), html)
  cases.push({ name, width, height, mode, mobile, steps })
}
const start = {
  label: 'full overview', verify: 'assert(find("#stage")?.value==="-1", "global default "+document.body.innerText.slice(0,100)); assert(all("[data-node]").length===16 && all("[data-question-node]").length===6,"coverage");assert(all(".stage-rail progress").map(p=>p.value+"/"+p.max).join(",")==="4/16,2/4,2/5,0/4,1/4", "progress");assert(all(".members [data-do=\\"pick:S1\\"]").length===2 && all("[data-node=S1]").length===1,"shared");assert(find(".lineage svg") && JSON.parse(find(".lineage svg").dataset.arcs).length===7 && JSON.parse(find(".hard svg").dataset.arcs).length===4, "edges");',
}
const hard = {label:'hard graph',js:'find(".task-panel").scrollIntoView({block:"start"})'}
const detail = {label:'inspect task',js:'tap("[data-node=C2]")',verify:'assert(find(".inspect .warn")?.textContent.includes("C1"),"missing upstream");assert(find(".inspect [data-do=locked]").disabled,"launch gate");'}
const close = {label:'close details',js:'if(innerWidth<=880) action("close")'}

const flow = (prefix, mobile) => [
  { ...start, shot:prefix+'-overview' },
  ...(mobile ? [{label:'quick access',js:'action("quick")',verify:'assert(find(".quick").getBoundingClientRect().top<innerHeight && find(".quick [data-do^=interrupt]"),"quick actions")'}] : []),
  { ...hard, js:mobile ? 'action("jump")' : hard.js, shot:prefix+'-graph',
    verify: 'assert(find(".task-panel").getBoundingClientRect().top<80,"jump")' },
  { ...detail, shot:prefix+'-detail', verify:detail.verify + 'assert(scrollY>150,"lost scroll");' },
  { label:'upstream detail', js:'action("pick:C1",".inspect .warn")', verify:'assert(find(".inspect .big").textContent==="生成路线样本", "upstream")' },
  { label:'downstream detail', js:'action("pick:C2",".trail")', verify:detail.verify },
  { label:'focus chain', js:'action("focus")', shot:prefix+'-focus',verify:'assert(all("[data-node]").length===5 && find(".focusbar").textContent.includes("C2") && all(".member").length===6,"focus visibility"); assert(!find("#sheet.show"),"focus obstructed")' },
  { label:'restore', js:'action("unfocus",".focusbar")', verify:'assert(!find(".focusbar") && all("[data-node]").length===16, "scope reset")' },
  { label:'stage by button',js:'action("stage:2")', verify:'assert(find("#stage").value==="2" && all("[data-node]").length===8 && find("[data-node=C1] .assignment").textContent.includes("阶段外"),"stage closure")' },
  { label:'dependency-only filter',js:'tap(".switch")',shot:prefix+'-filter',verify:'assert(find("#only").checked && !find(".standalone") && all("[data-node]").length===5 && all(".member").length===6,"filter")' },
  { label:'external task',js:'tap("[data-node=C2]")',verify:detail.verify+'assert(find("#stage").value==="2","filter lost");' },
  close,
  { label:'switch by select',js:'selectStage(3)', verify:'assert(!find(".hard") && all("[data-node]").length===4 && !find("#only").checked,"stage without dependencies");assert(find("[data-node=W2] .ready"),"false stage gate")'},
  { label:'empty filter',js:'tap(".switch")',verify:'assert(!find("[data-node]") && !find(".inspect .actions"),"stale controls")' },
  { label:'return global',js:'action("stage:-1")',verify:start.verify },
  { label:'story links',js:'action("q:Q5",".research")',verify:'assert(find("#stage").value==="2" && all("[data-story=Q5] .rels button").length===4,"story upstream/downstream")' },
  { label:'follow story',js:'action("q:Q3",".story")',verify:'assert(find("#stage").value==="1" && find("[data-story=Q3]"),"research jump")' },
  { label:'graph again',js:'action("graph");action("stage:-1");action("lineage")',verify:'assert(!find(".lineage") && find(".hard"),"fold")' },
  { label:'manual block',js:'tap("[data-node=E4]")',verify:'assert(find(".inspect").textContent.includes("缺少第二组") && !find(".warn") && !find(".inspect").textContent.includes("请先验收"),"manual block")' },
  close,
  { label:'unfold and open shared task',js:'action("lineage"); action("pick:S1","[data-question-node=Q3]")',verify:'assert(all(".inspect [data-question]").length===2 && find(".inspect .detail-stage").textContent.includes("阶段 1 · 阶段 2"),"shared detail")' },
  close,
]
const ops = () => [
  {label:'open editor',js:'tap("[data-node=C1]");action("edit")',verify:'assert(find("#name").value==="生成路线样本","edit")'},
  {label:'cycle rejection',js:'find(".checks input[value=C2]").click();action("save")',verify:'assert(find("#error").textContent.includes("环") && !calls.length,"cycle not blocked")'},
  {label:'reassign confirmation',js:'find(".checks input[value=C2]").click();find("#owner").value="Research";find("#name").value="样本修订";action("save")',verify:'assert(find("dialog").open && !calls.length,"reassign skipped confirmation")'},
  {label:'save confirmed edit',js:'action("reassign")',verify:'assert(calls[0]?.op==="edit" && calls[0].seq===2 && calls[0].owner==="Research" && calls[0].confirmReassign===true && calls[0].needs.length===0 && find(".inspect .big").textContent==="样本修订","edit payload and refresh")'},
  {label:'Item details',js:'action("item:C1",".inspect")',verify:'assert(find("dialog").textContent.includes("#103") && calls.length===1,"item read")'},
  {label:'launch preview only',js:'action("dismiss","dialog");action("start:C1",".inspect")',verify:'assert(find("dialog").open && calls.length===1,"launch sent early")'},
  {label:'cancel Launch and reopen without sending',js:'action("dismiss","dialog");action("start:C1",".inspect")',verify:'assert(find("dialog").open && calls.length===1,"launch cancellation")'},
  {label:'launch with confirmation',js:'action("launch:C1","dialog")',verify:'assert(calls[1].op==="launch" && calls[1].confirmed===true && calls[1].seq===3 && find(".inspect [data-do=pending]").disabled,"launch request")'},
  {label:'withdraw pending',js:'action("withdraw")',verify:'assert(calls[2].op==="cancel","cancel pending")'},
  close,
  {label:'interrupt preview only',js:'tap("[data-node=E3]"); action("interrupt:E3",".inspect")',verify:'assert(find("dialog").textContent.includes("mock-run") && calls.length===3,"interrupt sent early")'},
  {label:'cancel Interrupt and reopen without sending',js:'action("dismiss","dialog");action("interrupt:E3",".inspect")',verify:'assert(find("dialog").open && calls.length===3,"interrupt cancellation")'},
  {label:'interrupt with dispatch',js:'action("stop:E3","dialog")',verify:'assert(calls[3].op==="interrupt" && calls[3].dispatch==="mock-run" && calls[3].confirmed===true && find(".inspect .stopped"),"stop dispatch")'},
  close,
  {label:'bind preview',js:'tap("[data-node=W2]");action("bind:W2",".inspect")',verify:'assert(find("dialog").open && calls.length===4,"bind confirmation")'},
  {label:'mock Item response',js:'action("create:W2","dialog")',verify:'assert(calls[4].op==="bind" && calls[4].key==="W2" && find(".inspect").textContent.includes("#999"),"item result")'},
  close,
  {label:'classic outline round trip',js:'action("classic");action("return")',verify:'assert(find("#app").hidden && !find("#device").hidden && calls.length===5,"classic")'},
]
const invalid = (label, mutation) => ({label, js:'current=structuredClone(valid); current.revision=++rev; '+mutation+'; window.replace()',verify:'assert(find("#device [role=alert]") && !find("#device .actions"), "fail closed "+document.body.innerText.slice(0,120))'})
const change = [
  {label:'stage block before release', js:'selectStage(1);tap("[data-node=C2]")', verify:detail.verify},
  {label:'accepted across stages',js:'current.tasks.find(t=>t.key==="C1").state="done"; current.revision++; window.replace()',verify:'assert(!find(".inspect .warn") && find(".inspect .ready") && find(".inspect [data-do^=start]") && find("#stage").value==="1" && find(".stage-rail progress").value===5, "acceptance refresh")'},
  {label:'ledger hold survives release',js:'current.tasks.find(t=>t.key==="C2").state="blocked"; current.revision++; window.replace()',verify:'assert(find(".inspect .blocked") && !find(".inspect .warn") && find(".inspect").textContent.includes("未记录原因"),"manual hold")'},
  {label:'newer revision during edit',js:'action("edit");find("#name").value="草稿";current.tasks.find(t=>t.key==="C2").seq++;current.revision++;window.replace()',verify:'assert(find("#name").value==="草稿","draft lost")'},
  {label:'stale edit rejected',js:'action("save")',verify:'assert(!calls.length && find("#error").textContent.includes("另一端"),"stale edit")'},
  {label:'discard and receive',js:'action("discard"); window.valid=structuredClone(current); window.rev=current.revision',verify:'assert(find(".note").textContent.includes("r"+current.revision),"queued refresh")'},
  invalid("missing need",'current.tasks[0].needs=["nope"]'),
  invalid("empty membership",'current.tasks[0].refs=[]'),
  invalid("missing membership",'current.tasks[0].refs=["nope"]'),
  invalid("missing story",'current.stories[0].prev=["nope"]'),
  invalid("duplicate ID",'current.tasks.push(current.tasks[0])'),
  invalid("duplicate question",'current.stories.push(current.stories[0])'),
  invalid("cyclic task",'current.tasks[0].needs=["E2"]'),
  {label:'research cycle is not a task gate', js:'current=structuredClone(valid);current.revision=++rev;current.stories[0].prev=["Q6"];window.replace()',verify:'assert(find(".research .trial") && find("[data-node=W2] .ready"), "research cycle")'},
  {label:'empty graph',js:'current.revision=++rev;current.tasks=[];current.stories=[];current.stages=[];current.current=0;window.replace()',verify:'assert(find(".nocard") && !find(".actions") && !find("[data-node]") && !find(".stage-rail").textContent.includes("NaN"),"empty")'},
]
add('desktop',1440,960,'light',false,[...flow('desktop',false),...ops()])
add('phone',390,844,'dark',true,[...flow('phone',true),...ops()])
add('dark',1280,840,'dark',false,[{...start,shot:'desktop-dark'},...change])
add('small',320,640,'light',true,[...flow('small',true), ...ops(),{label:'small edit',js:'tap("[data-node=C1]");action("edit")',shot:'small-edit'}])
add('readonly',1024,768,'light',false,[{...start,shot:'readonly'}, {label:'read only',js:'tap("[data-node=C1]")',verify:'assert(find("[data-do=ro]").disabled && find("[data-do=edit]").disabled && !calls.length,"readonly")'}],fixture(),false)
const chain = fixture()
chain.stages = [{title:'单阶段',goal:'检查较长的依赖链。'}]
chain.current=0
chain.stories=chain.stories.slice(0,1)
chain.tasks=chain.tasks.slice(0,9)
chain.tasks.forEach((t,i)=>{t.refs=['Q1'];t.needs=i ? [chain.tasks[i-1].key] : []})
add('chain',1100,720,'dark',false,[
  {label:'single stage, scrollable chain',verify:'assert(all(".stage-rail button").length===2 && find(".hard").clientWidth>find(".hard").parentElement.clientWidth && !find(".lineage"),"long chain")'},
  {label:'select last node after panning',js:'tap("[data-node=E2]")',verify:'assert(find(".hard").parentElement.scrollLeft>0 && find("[data-node=E2]").getBoundingClientRect().right<=find(".map").getBoundingClientRect().right+1,"pan position")'},
],chain)
const long = fixture()
long.tasks[0].key='S'.repeat(20)
long.tasks[4].needs=[long.tasks[0].key]
long.stages[1].title='Long_'.repeat(10)
long.stories[2].title='LongQuestion'.repeat(6)
long.stories[2].prev.push("Q1")
long.tasks[0].title='LongTask'.repeat(16)
long.tasks[0].refs.push("Q3")
long.stages.push(...Array.from({length:3},(_,i)=>({title:'Extra '+i,goal:'empty stage'})))
add('many',360,780,'light',true,[
  {label:'variable stage count and long strings',verify:'assert(all(".stage-rail button").length===8 && all(".member").length===17,"long/duplicate")'},
  {label:'long key detail',js:'tap("[data-node^=SS]")',shot:'long-detail'}, close,
  {label:'empty stage',js:'action("stage:6")',verify:'assert(!find("[data-node]") && !find(".actions"),"empty stage")'},
],long)
const ledger = JSON.parse(fs.readFileSync(path.join(output, 'ledger.json'), 'utf8'))
require('./regressions.cjs')({ add, fixture, ledger })
require('./two-bots.cjs')({ add, fixture })
fs.writeFileSync(path.join(output, 'cases.json'), JSON.stringify(cases, null, 2))
