;(() => {
  'use strict'
  const $ = (s) => document.querySelector(s),
    D = $('#device'),
    modal = $('#dialog')
  let boardData,
    transport,
    busy = false,
    queued,
    invalidUpdate = ''
  const paths = {
    collaborate: 'M20.5 12a7 7 0 0 0-5.6-9.2H9a7 7 0 0 0-7 7v7l3.4-1.9 1.1.6M15.6 9a5.3 5.3 0 1 0 2.1 10.2l4.3 2.1v-7A5.3 5.3 0 0 0 16.7 9z',
    logo: 'M5 18h3a4 4 0 0 0 4-4V9a4 4 0 0 1 4-4h4m-3-3 3 3-3 3M5 16a2 2 0 1 0 0 4 2 2 0 1 0 0-4',
    graph: 'M3 3h6v5H3zM15 16h6v5h-6zM3 16h6v5H3zM6 8v8m0-4h12v4',
    book: 'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14',
    link: 'M9 14a5 5 0 0 0 7 0l4-4a5 5 0 0 0-7-7l-2 2M15 10a5 5 0 0 0-7 0l-4 4a5 5 0 0 0 7 7l2-2',
    phone: 'M7 2h10q2 0 2 2v16q0 2-2 2H7q-2 0-2-2V4q0-2 2-2M11 18h2',
    desktop: 'M4 3h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V5q0-2 2-2m8 14v4m-5 0h10',
    reset: 'M3 11A9 9 0 1 1 5 18M3 4v7h7',
    down: 'M6 9l6 6 6-6',
    right: 'M9 5l7 7-7 7',
    close: 'M5 5l14 14m0-14L5 19',
    edit: 'M5 14 16 3q1-1 2 0l3 3q1 1 0 2L10 19l-7 2zM14 5l5 5',
    play: 'M6 4v16l14-8z',
    stop: 'M5 5h14v14H5z',
    check: 'M4 12l5 5L20 6',
    lock: 'M5 10h14v11H5zM8 10V7a4 4 0 1 1 8 0v3',
    Coding: 'M7 6l-6 6 6 6m10-12 6 6-6 6M15 3 9 21',
    Writing: 'M4 17l-1 4 4-1 14-14-3-3zM14 7l3 3M12 21h9',
    Experiments: 'M8 3h8m-6 0v6L3 20q0 1 2 1h14q2 0 2-1L14 9V3M7 14h10',
    Visualization: 'M3 3v18h18M8 15v-4m5 4V5m5 10V8',
    Survey: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6',
    external: 'M15 3h6v6m0-6L10 14M11 5H4v15h15v-7',
    bot: 'M12 7V3H9M6 7h12q2 0 2 2v9q0 2-2 2H6q-2 0-2-2V9q0-2 2-2M9 12v3m6-3v3M1 12v3m22-3v3',
    alert: 'M12 8v5m0 3v.2M12 2a10 10 0 1 1 0 20 10 10 0 1 1 0-20',
    arr: 'M4 12h16m-6-6 6 6-6 6',
  }
  const icon = (k, w = 16) =>
    `<svg aria-hidden="true" width="${w}" height="${w}" viewBox="0 0 24 24" fill="${['play', 'stop'].includes(k) ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[k]}"/></svg>`
  const clean = (value) => typeof value === 'string' ? value.trim() : ''
  const esc = (x) =>
    String(x ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;')
  const kinds = {
    Experiments: ['实验', 'var(--orange)'],
    Coding: ['代码', 'var(--cyan)'],
    Survey: ['调研', 'var(--blue)'],
    Writing: ['写作', 'var(--green)'],
    Visualization: ['绘图', 'var(--purple)'],
  }
  const names = {
    ready: '可启动',
    running: '运行中',
    pending: '等待回执',
    unknown: '待核实',
    stopped: '已中断',
    wait: '待确认',
    blocked: '受阻',
    later: '后续阶段',
    done: '已验收',
    review: '待审查',
    changes: '需修订',
    verified: '待验收',
    succeeded: '待交付',
    failed: '失败',
    doing: '进行中',
    closed: '条目已关闭',
    offline: '已断开',
  }
  const pill = (s) => `<span class="status ${s}"><i class="dot"></i>${names[s]}</span>`
  const key = (t) => `<span class="key" data-kind="${t.kind}"><span>${icon(t.kind)}</span>${t.key}</span>`
  const act = (a, s, cls = 'btn', disabled = false) =>
    `<button type="button" data-do="${a}" class="${cls}" ${disabled ? 'disabled' : ''}>${s}</button>`
  const sym = (a, k, l, cls = '') =>
    `<button type="button" class="icon ${cls}" data-do="${a}" title="${l}" aria-label="${l}">${icon(k, 18)}</button>`
  // The logical role can change without reassigning an existing native Item.
  const merged = (doc = boardData) => doc.collaborationEnabled === true && !doc.standalone
  const twoBots = (doc = boardData) => doc.twoBots === true && !doc.standalone
  const team = (doc = boardData) => twoBots(doc) || merged(doc)
  const archived = (t) => t?.native?.archived === true
  const providerName = (name) => name === 'codex' ? 'Codex' : name === 'claude' ? 'Claude' : ''
  // A changed Bot default takes effect on a later turn. A running or idle Home
  // can still report a different provider. Neither one implies authorship.
  const homeModel = (owner, doc = boardData) =>
    providerName(owner === 'Research' ? doc.leadProvider : doc.engineeringProvider)
  const defaultModel = (owner, doc = boardData) => twoBots(doc)
    ? providerName(owner === 'Research' ? doc.leadDefaultProvider : doc.engineeringDefaultProvider) : ''
  const unchangedModel = (owner, doc) =>
    homeModel(owner, doc) === homeModel(owner) && defaultModel(owner, doc) === defaultModel(owner)
  function homeNote(owner) {
    const model = homeModel(owner)
    return model && defaultModel(owner) && model !== defaultModel(owner) ? '最近会话 ' + model : ''
  }
  const roleName = (owner) => team() && owner === 'Research' ? 'Research Lead' : owner
  function roleModel(owner) {
    if (owner !== 'Research' && !twoBots()) return ''
    return defaultModel(owner) ? '默认 ' + defaultModel(owner) : homeModel(owner) || '跟随 Home'
  }
  const roleLabel = (owner) => team() && roleModel(owner) ? roleName(owner) + ' · ' + roleModel(owner) : owner
  const receiver = (owner) => esc(twoBots() ? roleName(owner) : owner)
  function nativeLine(t) {
    if (!t.native) return ''
    if (archived(t)) return lines('原生条目', '已归档 · 只读')
    if (!team()) return ''
    const role = clean(t.native.role) || t.owner
    if (twoBots() && (role === 'Lead' || role === 'Research')) return lines('执行归属', 'Research Lead · 原生条目')
    return lines('执行归属', esc(role) + ' · 原生条目')
  }
  const defaultWorker = (t) =>
    twoBots() && !archived(t) && ['Writing', 'Visualization'].includes(t.kind) ? lines('默认 Worker', 'Claude') : ''
  const collaborator = 'Research Collaborator'
  const reviewPolicy = '按实际作者选另一家模型，排除参与设计或执行的 Worker。同题复审优先续接原审阅会话，盲审另开。'
  function eventRole(e) {
    if (!twoBots() || e.reviewMode !== 'review' || e.collaborator !== collaborator) return e.role
    return [collaborator, '独立审阅', providerName(e.reviewedBy)].filter(Boolean).join(' · ')
  }
  const bot = (t) => {
    const sub = team() ? roleModel(t.owner) : '默认 ' + (t.owner === 'Engineering' ? 'Codex' : 'Claude')
    return `<div class="roles"><span class="badge ${t.owner === 'Engineering' ? 'eng' : ''}">${t.owner[0]}</span>${roleName(t.owner)}${sub ? ' <small>· ' + sub + '</small>' : ''}${homeNote(t.owner) ? '<small>· ' + homeNote(t.owner) + '</small>' : ''}</div>`
  }
  const task = (k) => model.byKey.get(k),
    story = (k) => model.questions.get(k).story,
    kids = (t) => model.children.get(t.key).map(task)
  const lines = (a, b) => `<div class="line"><small>${a}</small><div class="grow">${b}</div></div>`
  let tasks,
    model,
    focus,
    folded = false,
    sel,
    stage,
    view = 'graph',
    show = false,
    edit = false,
    only = false,
    timer,
    flash = '',
    version
  function state(t) {
    if (t.pending) return t.pending.uncertain ? 'unknown' : 'pending'
    const s = t.run?.state
    if (['running', 'unknown'].includes(s)) return s
    if (['stopping', 'starting'].includes(s)) return 'pending'
    if (['review', 'verified', 'done'].includes(t.state)) return t.state
    if (archived(t)) return 'closed'
    if (t.native?.unavailable) return 'offline'
    if (['done', 'canceled'].includes(t.native?.status)) return 'closed'
    if (model.unmet.get(t.key).length) return 'blocked'
    if (['wait', 'blocked', 'later'].includes(t.state)) return t.state
    return s || t.state
  }
  const visible = () => (model.stages[stage] || model.overall).tasks
  const inScope = () => {
    if (focus) return model.scope([focus])
    if (stage < 0) return tasks
    return model.scope(visible().map((t) => t.key))
  }
  const isBusy = (t) => ['running', 'unknown', 'pending'].includes(state(t))
  const current = (t) => stage < 0 || model.membership.get(t.key).includes(stage)
  const go = (k, open = true) => {
    sel = k
    if (view === 'stories' && !current(task(k))) stage = -1
    if (view === 'graph' && !inScope().includes(task(k))) focus = k
    show = open
    edit = false
    render()
    if ($('#sheet .inspect')) $('#sheet .inspect').scrollTop = 0
  }
  function toast(s) {
    clearTimeout(timer)
    $('#message').textContent = s
    timer = setTimeout(() => ($('#message').textContent = ''), 2700)
  }
  const stageLabel = (t) => model.membership.get(t.key).map((i) => '阶段 ' + (i + 1)).join(' · ')
  const connected = (t) => model.needs.get(t.key).length || model.children.get(t.key).length
  // dependencyOnly is private to the host. Even gateReturn can outlive a
  // release and a subsequent manual block. Describe the record, never promise a release.
  function description(t, detailed) {
    const note = clean(t.note)
    // A fresh review receipt is also the task note. The short history below
    // omits duplicate notes, so keep the actual peer on the visible one.
    if (detailed && twoBots() && note && t.version && ['changes', 'verified'].includes(t.state)) {
      const e = boardData.events.findLast(x => x.task === t.key && x.version === t.version)
      if (e?.reviewMode === 'review' && clean(e.note) === note)
        return `<span class="task-note">${esc(eventRole(e))} · ${esc(note)}</span>`
    }
    if (t.state !== 'blocked')
      return note ? `<span class="task-note">说明 · ${esc(note)}</span>` : ''
    const last = boardData.events.findLast((e) =>
      e.task === t.key && (e.state !== 'blocked' || e.action === 'block' || e.action === 'invalidate'),
    )
    const manual = last?.action === 'block' && last.state === 'blocked' &&
      Number.isSafeInteger(last.seq) && last.seq <= t.seq
    const reason = note || (manual ? '未记录原因，手动阻塞需填写说明' : '未记录原因')
    const label = manual ? '手动阻塞' : '受阻'
    const accepted = t.needs.length && !model.unmet.get(t.key).length ? ' · 上游已验收，当前仍受阻' : ''
    const flag = manual && t.gateReturn ? ' · 仍有依赖恢复标记，同步可能解除阻塞' : ''
    return `<span class="block-note">${label} · ${esc(reason)}${accepted}${flag}</span>`
  }
  function recent(t) {
    const receipt = clean(t.controlNote)
    return receipt ? `<span class="recent">最近操作 · ${esc(receipt)}</span>` : ''
  }
  function reasons(t, detailed = false) {
    const explanation = description(t, detailed)
    const missing = model.unmet.get(t.key)
    if (!missing.length) return explanation
    const upstream = detailed
      ? `<div class="info warn">上游尚未验收${missing.map((k) => depButton(task(k))).join('')}</div>`
      : `<span class="block-note">上游待验收 · ${missing.join('、')}</span>`
    return explanation + upstream
  }
  function card(t, extra = '', pos = '') {
    const s = state(t),
      selClass = sel === t.key ? 'sel' : '',
      parents = model.needs.get(t.key).map((k) => task(k).state === 'done'
        ? `<span class="passed-key">${k} ✓</span>`
        : `<span class="waiting-key">${k}</span>`)
    return `<button type="button" class="node ${extra} ${selClass}" data-cell="${pos}" data-node="${t.key}" data-do="pick:${t.key}" aria-pressed="${!!selClass}">
 <span class="row split wraprow">${key(t)}${pill(s)}</span><span class="title">${esc(t.title)}</span>
 <span class="assignment">${current(t) ? '' : '阶段外 · '}${stageLabel(t)} · ${t.refs.join(' / ')}</span>
 ${parents.length ? `<span class="incoming">${parents.join(' + ')} → ${t.key}</span>` : ''}
 ${reasons(t)}${recent(t)}
 <span class="row foot">${kinds[t.kind][0]} · ${roleLabel(t.owner)}</span>${collaborationBadge(t)}</button>`
  }
  function canvas(g, html, type) {
    return `<div class="map"><div class="canvas ${type}" data-columns="${g.columns}"><svg aria-hidden="true" data-arcs="${esc(JSON.stringify(g.edges))}"></svg>${html}</div></div>`
  }
  function questionNode(k, pos, shown) {
    const { story: q, tasks: members } = model.questions.get(k)
    const prev = [...new Set(q.prev)]
    const chips = members.filter((t) => shown.has(t.key)).map((t) => {
      const shared = t.refs.length > 1
      const status = state(t)
      const mark = status === 'done' ? icon('check', 13) : status === 'blocked' ? icon('lock', 12) : '<i class="dot"></i>'
      const label = esc([t.key, t.title, names[status], shared ? '共享任务' : ''].join(' '))
      return `<button class="member ${status} ${sel === t.key ? 'sel' : ''}" data-do="pick:${t.key}" title="${label}" aria-label="${label}">${mark}${t.key}${shared ? icon('link', 12) : ''}</button>`
    }).join('')
    return `<div class="question ${stage === q.stage ? 'in-stage' : ''}" data-cell="${pos}" data-question-node="${k}">
 <button data-do="q:${k}" class="question-title"><span class="row split wraprow"><b class="mono">${k}</b><small>阶段 ${q.stage + 1} · ${esc(boardData.stages[q.stage].title)}</small></span>
 <strong>${esc(q.title)}</strong>${prev.length ? `<span class="incoming">${prev.join(' + ')} → ${k}</span>` : ''}</button>
 ${chips ? `<div class="members">${chips}</div>` : ''}</div>`
  }
  function research(scope) {
    const g = model.lineage
    const shown = new Set(scope.filter((t) => !only || connected(t)).map((t) => t.key))
    const html = folded ? '' : g.nodes.map(({ key, col, row }) => questionNode(key, `${col},${row}`, shown)).join('')
    const cross = g.edges.filter(([a, b]) => story(a).stage !== story(b).stage).length
    return `<section class="panel research">
 <div class="row split heading wraprow">
 <div class="row wraprow"><h2>研究脉络</h2><span class="counter">${model.questions.size} 个问题 · ${g.edges.length} 条关系 · 跨阶段 ${cross}</span></div>
 ${act('lineage', (folded ? '展开' : '收起') + icon(folded ? 'right' : 'down', 14), 'link', edit)}</div>
 ${folded ? '' : `<div class="legend"><span class="lineage-key">⇢ 问题承接</span><span>问题下方为所属任务</span><span>${icon('link', 13)} 共享任务</span><span>承接和归属不限制启动</span></div>
 ${g.cycle ? '<p class="legend trial">研究脉络有环，以下按原始关系列出。</p>' : ''}
 ${html ? canvas(g, html, 'lineage') : ''}
 ${g.free.length ? `<div class="unlinked">${g.free.map((k) => questionNode(k, '', shown)).join('')}</div>` : ''}
 ${!model.questions.size ? '<div class="nocard">暂无研究问题</div>' : ''}`}</section>`
  }
  function graph(scope) {
    // scope already contains every prerequisite. Re-expanding from the entire
    // board here would pull unrelated siblings into a focused view.
    const g = RoadmapDAG.layout(scope, scope.map((t) => t.key), sel)
    const { edges } = g,
      free = g.free.map(task)
    const selectedOnGraph = g.nodes.some((node) => node.key === sel)
    const html = g.nodes
      .map(({ key: k, related, col, row }) =>
        card(task(k), !selectedOnGraph || sel === k ? '' : !related ? 'dim' : 'rel', `${col},${row}`),
      )
      .join('')
    return `<div class="row split heading wraprow"><div class="row"><h2>任务硬依赖</h2><span class="counter">${edges.length} 条</span></div><label class="switch"><input type="checkbox" id="only" ${edit ? 'disabled' : ''} ${only ? 'checked' : ''}>仅看有依赖的任务</label></div>
 <div class="legend"><span class="passed-key">⟶ 上游已验收</span><span class="waiting-key">⇢ 待验收</span><span>仅硬依赖要求先验收上游</span>${stage >= 0 || focus ? '<span>包含跨阶段上下游与所需前置任务</span>' : ''}</div>
 ${focus ? `<div class="focusbar row split">聚焦 ${focus} 的依赖链 ${act('unfocus', '退出聚焦', 'btn')}</div>` : ''}
 ${edges.length ? canvas(g, html, 'hard') : `<div class="nocard">${!tasks.length ? '暂无任务' : !scope.length ? '此阶段暂无任务' : '此范围没有任务硬依赖'}</div>`}
 ${free.length && !only ? `<div class="sect"><div class="subhead"><h3 class="solohead">独立任务</h3><span class="counter">${free.length}</span><small>没有已登记的硬依赖</small></div><div class="standalone">${free.map((t) => card(t)).join('')}</div></div>` : ''}`
  }
  function draw() {
    for (const grid of D.querySelectorAll('.canvas')) {
      const svg = grid.querySelector('svg')
      const r = svg.getBoundingClientRect()
      if (!r.width || !r.height) continue
      const boxes = new Map()
      for (const node of grid.querySelectorAll('[data-cell]')) {
        const b = node.getBoundingClientRect()
        boxes.set(node.dataset.node || node.dataset.questionNode, {
          left: b.left - r.left, right: b.right - r.left,
          top: b.top - r.top, bottom: b.bottom - r.top,
        })
      }
      const all = [...boxes.values()]
      const research = grid.classList.contains('lineage')
      let out = ''
      for (const [a, b] of JSON.parse(svg.dataset.arcs)) {
        const target = boxes.get(b)
        const passed = !research && task(a).state === 'done'
        const col = research ? 'var(--blue)' : passed ? 'var(--green)' : 'var(--amber)'
        const w = !research && [a, b].includes(sel) ? 2.4 : 1.8
        const p = RoadmapDAG.path(boxes.get(a), target, all)
        const arrow = `M${target.left - 8} ${(target.top + target.bottom) / 2 - 4}l5 4-5 4`
        out += `<g stroke="${col}" stroke-width="${w}" fill="none" stroke-linejoin="round" stroke-linecap="round"><path d="${p}" stroke-dasharray="${research ? '1 4' : passed ? 'none' : '5 4'}"/><path d="${arrow}"/></g>`
      }
      svg.innerHTML = out
    }
  }
  const obs = new ResizeObserver(draw)
  function storyView(list) {
    return (
      `<div class="heading row split"><h2>论文主线</h2><small>同一任务可支撑多个问题</small></div>` +
      boardData.stories
        .filter((q) => stage === -1 || q.stage === stage)
        .map(
          (q) =>
            `<section class="story" data-story="${q.key}"><div class="row split"><div class="row"><span class="counter">${q.key}</span><small>${esc(q.loc)}</small></div><small>阶段 ${q.stage + 1}</small></div><h3>${esc(q.title)}</h3><p>${esc(q.goal)}</p>
 <div class="rels">${[...new Set(q.prev)].map((k) => act('q:' + k, '承接 ' + k + ' · 阶段 ' + (story(k).stage + 1), 'chip')).join('')}
 ${model.questions.get(q.key).next.map((k) => act('q:' + k, '延伸至 ' + k + ' · 阶段 ' + (story(k).stage + 1), 'chip')).join('')}</div>${list
              .filter((t) => t.refs.includes(q.key))
              .map((t) =>
                act(
                  'pick:' + t.key,
                  key(t) + `<span class="grow">${esc(t.title)}${ownerSummary(t)}${reasons(t)}${recent(t)}</span>` + pill(state(t)),
                  'nrow ' + (sel === t.key ? 'sel' : ''),
                ),
              )
              .join('')}</section>`,
        )
        .join('')
    )
  }
  function launchBtn(t, short = false) {
    const s = state(t)
    if (archived(t)) return act('locked', icon('lock', 13) + ' 已归档', 'btn', true)
    if (!transport) return act('ro', '只读 · 未连接', 'btn', true)
    if (t.pending) return act('pending', t.pending.uncertain ? '需核对' : '等待 Bot', 'btn', true)
    if (s === 'running') return act('interrupt:' + t.key, icon('stop', 14) + ' Interrupt', 'btn stop')
    if (s === 'unknown' && t.run) return act('check:' + t.key, '核实状态', 'btn ink')
    if (!t.native && !boardData.standalone)
      return act(
        'bind:' + t.key,
        '关联 Item',
        'btn primary',
        isBusy(t) || ['done', 'review', 'verified', 'doing'].includes(s),
      )
    if (['ready', 'changes', 'stopped', 'failed'].includes(s))
      return act('start:' + t.key, icon('play', 14) + ' Launch', 'btn primary')
    return act('locked', icon('lock', 13) + ' Launch', 'btn', true)
  }
  function examples(list) {
    if (only || focus) return ''
    const picks = []
    for (const grouping of [
      ['running', 'pending', 'unknown'],
      ['ready', 'changes', 'stopped', 'failed'],
      ['blocked', 'wait'],
    ]) {
      const t =
        list.find((t) => grouping.includes(state(t)) && t.native) || list.find((t) => grouping.includes(state(t)))
      if (t) picks.push(t)
    }
    if (!picks.length) return ''
    return `<div class="panel quick mobile">${picks.map((t) => `<div class="row"><button class="qbtn grow" data-do="pick:${t.key}"><div class="row">${key(t)}${pill(state(t))}</div><strong>${esc(t.title)}</strong>${ownerSummary(t)}${reasons(t)}${recent(t)}</button>${state(t) === 'blocked' ? act('pick:' + t.key, '查看详情', 'btn') : launchBtn(t, true)}</div>`).join('')}</div>`
  }
  function progress(p) {
    return `<span class="fraction">${p.done} / ${p.total} 已验收</span><progress value="${p.done}" max="${p.total || 1}" aria-label="已验收 ${p.done} 项，共 ${p.total} 项"></progress>`
  }
  function stageRail() {
    return `<nav class="stage-rail" aria-label="按阶段查看">${[model.overall, ...model.stages].map((p, index) => {
      const i = index - 1
      const label = index ? `阶段 ${index}${boardData.current === i ? ' · 当前' : ''}` : '全局 · 按任务去重'
      return `<button data-do="stage:${i}" aria-pressed="${stage === i}">
 <small>${label}</small><strong>${index ? esc(boardData.stages[i].title) : '全部阶段<span class="unique-note"> · 去重</span>'}</strong>${progress(p)}</button>`
    }).join('')}</nav>`
  }
  function heading(list) {
    const p = boardData.stages[stage] || { title: '全部阶段', goal: '跨阶段的同一个任务只计一次。' }
    const base = [
      ['ready', '可启动'],
      ['running', '运行中'],
      ['wait', '待确认'],
      ['blocked', '受阻'],
      ['done', '已验收'],
    ]
    const rest = Object.keys(names)
      .filter((s) => !base.some((b) => b[0] === s))
      .filter((s) => list.some((t) => state(t) === s))
    if (rest.length) {
      base.push(['later', '其他'])
    }
    return `<header><div class="row"><div class="logo">${icon('logo', 21)}</div><b class="brand">${esc(boardData.title)}</b></div>
 <nav class="nav">${act('stories', icon('book') + '论文主线', view === 'stories' ? 'on' : '')}${act('graph', icon('graph') + '依赖图', view === 'graph' ? 'on' : '')}${act('relation', icon('link') + 'Orca 关联', '', !task(sel))}${act('classic', '原始提纲', '')}</nav>
 <div class="row righttools"><span class="note">${transport ? '本机 · r' + boardData.revision : '只读'}</span></div></header>
 <section class="phase row split"><div><div class="row wraprow"><label class="phasebtn">${stage < 0 ? '全部' : `阶段 ${stage + 1} / ${boardData.stages.length}`}${icon('down', 13)}<select aria-label="选择阶段" id="stage">${[{ title: '全部阶段' }, ...boardData.stages].map((s, i) => `<option value="${i - 1}" ${stage === i - 1 ? 'selected' : ''}>${i ? i + ' · ' : ''}${esc(s.title)}${i - 1 === boardData.current ? '（当前）' : ''}</option>`).join('')}</select></label><h1>${esc(p.title)}</h1><small>${list.length} 项任务</small></div><p>${esc(p.goal)}</p>
 ${team() ? `<div class="team"><span>${roleLabel('Research')}</span><span>${roleLabel('Engineering')}</span>${twoBots() ? '' : '<span>独立审阅 · 按作者跨模型</span>'}</div>` : ''}
 ${twoBots() ? `<small class="worker-policy">写作与绘图默认用 Claude。${collaborator} 按需讨论、辩论、交叉验证或独立审阅。</small>` : ''}</div>
 <div class="metrics">${base.map(([s, l]) => `<div class="metric ${s}"><strong>${list.filter((t) => (s === 'later' ? rest.includes(state(t)) : state(t) === s)).length}</strong><small><i class="dot"></i>${l}</small></div>`).join('')}</div></section>${stageRail()}`
  }
  function depButton(t) {
    return act('pick:' + t.key, `<b class="mono">${t.key}</b> ${esc(t.title)} · ${stageLabel(t)} · ${names[state(t)]} ${icon('right', 12)}`, 'chip')
  }
  const collaborationModes = {
    discuss: ['讨论', '与另一家模型梳理共识与分歧。'],
    debate: ['反方辩论', '找最强反例和能推翻假设的证据。'],
    'cross-validate': ['交叉验证', '独立分析同一份证据，再比较结论。'],
    review: ['独立审阅', '按实际作者选择另一家模型，用新会话核证。未锁定版本时仅作预审。'],
  }
  const collaborationStates = {
    queued: '已排队，等待 Research Lead 接收。请勿重复提交。',
    sent: '已发送，等待 Lead 回报。可在 Lead 的 Home Chat 里用任务号追问。',
    uncertain: '送达状态待核实。请在 Lead 的 Home Chat 核对，勿重复提交。',
    complete: '已完成。请在 Lead 的 Home Chat 查看结论和分歧。',
    blocked: '协作受阻。请在 Lead 的 Home Chat 核实所缺材料或权限。',
  }
  function collaborationAvailable(doc, post) {
    return !!post && merged(doc)
  }
  function collaborationBadge(t) {
    const c = t.collaboration
    if (!merged() || !c || !Object.hasOwn(collaborationModes, clean(c.mode))) return ''
    const labels = { queued: '排队中', sent: '等待回报', uncertain: '待核实', blocked: '受阻', complete: '已完成' }
    const status = clean(c.status)
    return `<span class="collab-status">${icon('collaborate', 13)}${collaborationModes[clean(c.mode)][0]} · ${Object.hasOwn(labels, status) ? labels[status] : '待核实'}</span>`
  }
  function ownerSummary(t) {
    return team() ? `<span class="assignment">${roleLabel(t.owner)}</span>${collaborationBadge(t)}` : ''
  }
  function collaborationLocked(t) {
    const c = t.collaboration
    return !!t.pending || (c != null && (!['complete', 'blocked'].includes(c.status) ||
      !Object.hasOwn(collaborationModes, clean(c.mode))))
  }
  function collaborationText(t) {
    const c = t?.collaboration
    if (!c || !Object.hasOwn(collaborationModes, clean(c.mode)) ||
        !Object.hasOwn(collaborationStates, clean(c.status))) return '请在 Lead 的 Home Chat 核对协作状态。'
    return collaborationModes[clean(c.mode)][0] + ' · ' + collaborationStates[clean(c.status)]
  }
  function collaborationPanel(t) {
    if (!collaborationAvailable(boardData, transport)) return ''
    return `<div class="collab-row">
      <div class="row split"><strong>${twoBots() ? collaborator : roleLabel('Research')}</strong>
      ${act('collaborate:' + t.key, icon('collaborate') + ' 协作', 'btn', collaborationLocked(t))}</div>
      ${twoBots() && !t.collaboration && !archived(t) ? '<small>同题讨论与辩论优先续接。新提交自动请求一次独立审阅。</small>' : ''}
      ${t.collaboration != null ? `<small role="status">${esc(collaborationText(t))}</small>` : ''}
    </div>`
  }
  function collaborationDialog(t) {
    if (!collaborationAvailable(boardData, transport) || collaborationLocked(t)) return
    const initial = twoBots() && t.state === 'review' ? 'review' : 'discuss'
    dialog(twoBots() ? collaborator : '跨模型协作', `<h3>${esc(t.title)}</h3>
      <fieldset class="collab-modes"><legend>选择协作模式</legend>
      ${Object.entries(collaborationModes).map(([id, [label, detail]]) =>
        `<label><input type="radio" name="collab-mode" value="${id}" ${id === initial ? 'checked' : ''}>
        <span><b>${label}${id === 'review' && twoBots() ? (t.state === 'review' ? ' · 正式' : ' · 预审') : ''}</b><small>${id === 'review' && twoBots() ? reviewPolicy : detail}</small></span></label>`
      ).join('')}</fieldset>
      <p>${twoBots() ? '同题讨论与辩论优先续接原 Worker 和上下文。交叉验证独立开展。' : '按当前 Lead 选择 Codex 或 Claude 参与讨论。'}双方核对同版任务、决策和证据。</p>
      <p>请求发往 Research Lead 的 Home Chat，可能消耗模型额度。协作只读，验收由 Lead 决定。</p>
      ${homeNote('Research') ? `<p>Lead ${homeNote('Research')}，讨论以接手时的实际模型为准。</p>` : ''}`,
      cancel() + act('send-collab:' + t.key, '确认发送给 Lead', 'btn primary'),
      `${roleLabel('Research')} · ${t.key} · v${t.seq}`)
  }
  function confirmCollaboration(t) {
    const mode = modal.querySelector('input[name="collab-mode"]:checked')?.value
    if (!t || !Object.hasOwn(collaborationModes, mode) ||
        !collaborationAvailable(boardData, transport) || collaborationLocked(t)) return
    if (queued) {
      const incoming = queued.doc.tasks.find(x => x.key === t.key)
      if (!collaborationAvailable(queued.doc, queued.post) || !unchangedModel('Research', queued.doc) ||
          twoBots(queued.doc) !== twoBots() || archived(incoming) !== archived(t) ||
          !incoming || incoming.seq !== t.seq ||
          incoming.version !== t.version || incoming.title !== t.title || collaborationLocked(incoming)) {
        flush()
        return toast('任务、Lead 模型或协作状态已变化。请核对后再发起。')
      }
    }
    commit(t, 'collaborate', { mode, confirmed: true })
  }
  function detail(t) {
    const s = state(t),
      up = model.needs.get(t.key).map(task),
      down = kids(t),
      canChange =
        transport &&
        !archived(t) &&
        !isBusy(t) &&
        !t.pending &&
        !['review', 'done', 'verified', 'closed', 'doing', 'offline', 'succeeded'].includes(s)
    const msg = {
      wait: '此任务正在等待确认。',
      unknown: '还没收到停止回执。核实前不能重复启动。',
      running: 'Worker 正在运行，中断只作用于本次执行。',
      stopped: '已收到停止回执，任务保留。再次启动会新建一次执行。',
      later: '任务状态为后续阶段，需等待放行。',
      done: twoBots() ? '已完成复核和验收。' : 'Reviewer 复核及 Lead 验收完成。',
      pending: '正在等待 Orca 回执。',
    }
    return `<div class="box">
 <div class="row split"><div class="row">${key(t)}<span class="muted">${kinds[t.kind][0]}</span></div>${pill(s)}</div>
 <h2 class="big">${esc(t.title)}</h2>
 <div class="row split wraprow detail-stage"><small>${stageLabel(t)}</small>${connected(t) ? act(focus === t.key ? 'unfocus' : 'focus', icon('graph', 14) + (focus === t.key ? '退出聚焦' : '聚焦依赖链'), 'link') : ''}</div>
 ${reasons(t, true)}
 <div class="row split"><button class="ref" data-do="item:${t.key}">${icon('link', 14)}${t.native ? 'Bot Item #' + Number(t.native.number) : '未关联 Item'} ${icon('right', 12)}</button><small>${t.native ? esc(t.native.status) + ' · v' + Number(t.native.version) : '本地任务'}</small></div>
 ${msg[s] ? `<div class="info">${msg[s]}</div>` : ''}
 ${collaborationPanel(t)}
${recent(t)}
${t.pending && !t.pending.uncertain ? act('withdraw', '撤销尚未领取的请求', 'link') : ''}
 </div>
 <div class="box"><div class="row split subhead"><h3 class="row">${icon('bot')} Orca · 执行</h3>${t.native ? act('item:' + t.key, '查看条目 ' + icon('right', 13), 'link') : ''}</div>
 ${lines('负责人', bot(t))}${nativeLine(t)}${defaultWorker(t)}
 ${twoBots() ? lines('独立审阅', `${collaborator} · review<small class="review-policy">${reviewPolicy}由 Research Lead 验收。</small>`) : lines('交叉审查', merged() ? '由实际作者以外的另一家模型新开会话独立审阅。<small>Research Lead 验收</small>' : '按实际作者选择另一方<small> → Lead 验收</small>')}
 ${t.run ? lines('Worker', `<span class="mono">${esc(t.run.id)}</span> <small>${s === 'stopped' ? '已停止' : s === 'unknown' ? '待核实' : esc(t.run.state)}</small>`) : ''}
 <div class="itemline ${flash === t.key ? 'gleam' : ''}"><div class="row split"><strong>验收标准</strong></div><div class="tasktext">${esc(t.accept)}</div></div>
 </div>
 <div class="box"><h3 class="row subhead">${icon('graph')} Roadmap · 论文与依赖</h3>
 ${t.refs.map((k) => `<button class="row under" data-question data-do="q:${k}"><span class="counter">${k}</span><span class="grow">${'阶段 ' + (story(k).stage + 1)} · ${esc(story(k).title)}</span>${icon('right', 13)}</button>`).join('')}
 <div class="trail">${up.length || down.length ? `<div class="edgecap"><small>上游 · ${up.length}</small></div>${up.map(depButton).join('') || '<small>无</small>'}<div class="row">${icon('down', 13)}<b class="mono">${t.key}</b><small>当前任务</small></div><small>下游 · ${down.length}</small>${down.map(depButton).join('') || '<small>无</small>'}` : '<small>无上游或下游任务</small>'}</div>
 ${boardData.events
   .filter((e) => e.task === t.key && ![clean(t.note), clean(t.controlNote)].includes(clean(e.note)))
   .slice(-3)
   .reverse()
   .map((e) => `<p class="reason">${esc(eventRole(e))} · ${esc(e.note)}</p>`)
   .join('')}</div>
 <div class="actions">${act('edit', icon('edit') + ' 编辑', 'btn', !canChange)}${launchBtn(t)}</div>`
  }
  function editor(t) {
    return `<div class="box edit">
 <div class="row split"><h2>编辑任务 · ${t.key}</h2><small>版本 ${version}</small></div>
 <p id="edit-status" role="alert" hidden></p>
 <label>任务名称<input type="text" id="name" maxlength="180" value="${esc(t.title)}"></label>
 <label>负责人<select id="owner" class="styled">${['Research', 'Engineering'].map((b) => `<option value="${b}" ${t.owner === b ? 'selected' : ''}>${team() ? roleLabel(b) : b + ' · ' + (b === 'Research' ? 'Claude' : 'Codex')}</option>`).join('')}</select></label>
 ${nativeLine(t)}
 <label>验收标准<textarea id="accept" maxlength="1800">${esc(t.accept)}</textarea></label>
 <div class="info">${t.native ? '标题、负责人和验收标准对应同一张 Bot Item。改派会唤醒接收方，保存前单独确认。' : '未关联原生条目，此次只编辑本地任务。'}</div>
 <div class="bar"></div><div class="row split"><h3>上游任务</h3><small>Roadmap 管理</small></div>
 <div class="checks">${tasks
   .filter((x) => x !== t)
   .sort((a, b) => Number(t.needs.includes(b.key)) - Number(t.needs.includes(a.key)))
   .map(
     (x) =>
       `<label><input type="checkbox" value="${x.key}" ${t.needs.includes(x.key) ? 'checked' : ''}><b class="mono">${x.key}</b> ${esc(x.title)}</label>`,
   )
   .join('')}</div>
 <p class="reason" role="alert" id="error" ></p>

 </div><div class="actions">${act('discard', '取消')}${act('save', icon('check') + ' 保存修改', 'btn primary')}</div>`
  }
  function fit() {
    const el = $('.inspect')
    if (el && D.clientWidth > 880)
      el.style.setProperty('--offset', Math.ceil(Math.max(el.getBoundingClientRect().top, 13) + 15) + 'px')
  }
  window.addEventListener('scroll', fit, { passive: true })
  function chooseSelection() {
    const matches = (t) => !only || connected(t)
    const list = visible().filter(matches)
    const scope = inScope().filter(matches)
    if (!scope.includes(task(sel))) {
      sel = (list.find((t) => state(t) === 'ready') || list[0] || scope[0])?.key
      show = false
    }
  }
  function chooseStage(index) {
    stage = index
    focus = null
    edit = show = only = false
    if (!visible().includes(task(sel))) sel = null
    chooseSelection()
    render()
    flush()
  }
  function render() {
    const list = visible(),
      scope = inScope(),
      t = task(sel)
    if (!edit) D.classList.remove('invalid-edit')
    const y = window.scrollY
    const scroll = [...D.querySelectorAll('.canvas')].map((grid) => [grid.className, grid.parentElement.scrollLeft])
    obs.disconnect()
    const compact = D.clientWidth <= 880
    const quick = view === 'graph' ? examples(list) : ''
    D.innerHTML = `<div class="wrap">${heading(list)}
 ${view === 'graph' ? '<div class="jump mobile">' + (quick ? act('quick', '快捷操作 ' + icon('down', 14), 'link') : '') + act('jump', '查看任务硬依赖 ' + icon('down', 14), 'link') + '</div>' : ''}
 <div class="grid">
 <div>${view === 'graph' ? research(scope) : ''}<section class="panel task-panel">${view === 'graph' ? graph(scope) : storyView(list)}</section>
 ${quick}
 <div class="caption">${esc(boardData.summary || '')}</div></div>
 <div id="sheet" class="${show ? 'show' : ''}"><aside class="panel inspect"><div class="heading row split mobile topsticky"><span class="sim">${icon('alert', 15)} ${transport ? '本机控制' : '只读'}</span>${sym('close', 'close', '收起详情')}</div>${!t ? '<div class="nocard">此范围暂无可查看的任务</div>' : edit ? editor(t) : detail(t)}</aside></div>
 </div></div>`
    document.body.style.overflow = show && compact ? 'hidden' : ''
    for (const grid of D.querySelectorAll('.canvas')) {
      grid.style.setProperty('--columns', grid.dataset.columns)
      for (const el of grid.querySelectorAll('[data-cell]')) {
        const [col, row] = el.dataset.cell.split(',')
        el.style.gridColumn = col
        el.style.gridRow = row
      }
      grid.parentElement.scrollLeft = scroll.find(([name]) => name === grid.className)?.[1] || 0
      obs.observe(grid)
    }
    window.scrollTo(0, y)
    fit()
    draw()
    flash = ''
  }
  function dialog(title, body, buttons, sub = boardData.title) {
    modal.innerHTML = `<div class="dialogin"><div class="row split"><span class="sim">${icon('alert', 14)}${esc(sub)}</span>${sym('dismiss', 'close', '关闭弹窗')}</div><h2>${title}</h2>${body}</div><div class="actions">${buttons}</div>`
    if (!modal.open) modal.showModal()
    modal.scrollTop = 0
  }
  const cancel = () => act('dismiss', '取消')
  function editProblem() {
    if (invalidUpdate) return '更新无效，草稿与原版本已保留，暂不能保存。' + invalidUpdate
    if (!queued) return ''
    if (!queued.post) return '已切换为只读，草稿已保留，暂不能保存。'
    const latest = queued.doc.tasks.find((t) => t.key === sel)
    if (archived(latest) || twoBots(queued.doc) !== twoBots())
      return '任务已归档或团队配置已变更。请保留草稿，取消后重新核对。'
    const original = task(sel)
    if (!latest || latest.seq !== version || latest.title !== original.title ||
        latest.owner !== original.owner || latest.accept !== original.accept ||
        [...new Set(latest.needs)].join(',') !== original.needs.join(','))
      return '另一端已更新此条目。请复制需要保留的内容，取消并重新打开。'
    return ''
  }
  function refreshDraftStatus() {
    // Preserve the form nodes, checkbox selections, and original task seq.
    const status = $('#edit-status')
    const problem = editProblem()
    D.classList.toggle('invalid-edit', !!problem)
    status.hidden = !problem
    status.textContent = problem
    $('#sheet [data-do="save"]').disabled = !!invalidUpdate || (!!queued && !queued.post)
    if (invalidUpdate) {
      $('#error').textContent = ''
      $('.inspect').scrollTop = 0
    }
  }
  function invalidGraph(message = '路线图格式无效。') {
    $('#message').textContent = ''
    if (edit && $('#edit-status')) {
      invalidUpdate = message
      D.hidden = false
      $('#app').hidden = $('#back').hidden = true
      modal.close()
      refreshDraftStatus()
      return
    }
    // Leave no stale actionable task on screen when graph identities are ambiguous.
    obs.disconnect()
    boardData = transport = queued = null
    invalidUpdate = ''
    D.classList.remove('invalid-edit')
    show = edit = false
    modal.close()
    document.body.style.overflow = ''
    D.hidden = false
    $('#app').hidden = $('#back').hidden = true
    D.replaceChildren()
    const warning = document.createElement('p')
    warning.className = 'info warn'
    warning.setAttribute('role', 'alert')
    warning.textContent = '无法显示依赖图。' + message
    D.append(warning)
  }
  window.deckInvalid = invalidGraph

  function validBoard(doc) {
    const allow = /^[A-Za-z0-9_-]{1,20}$/
    return !(
      doc?.schema !== 1 ||
      !clean(doc.title) ||
      (doc.summary !== undefined && typeof doc.summary !== 'string') ||
      !Number.isSafeInteger(doc.current) ||
      !Array.isArray(doc.tasks) ||
      !Array.isArray(doc.stages) ||
      !doc.stages.every((p) => clean(p?.title)) ||
      !Array.isArray(doc.stories) ||
      !Array.isArray(doc.events) ||
      !doc.events.every((e) =>
        typeof e?.task === 'string' && allow.test(e.task) && clean(e.role) && clean(e.note),
      ) ||
      !doc.tasks.every(
        (t) =>
          clean(t?.title) &&
          (t.accept === undefined || typeof t.accept === 'string') &&
          (t.native === undefined || (
            Number.isSafeInteger(t.native?.number) && t.native.number > 0 &&
            Number.isSafeInteger(t.native.version) && t.native.version >= 0 &&
            clean(t.native.status) &&
            (t.native.archived === undefined || typeof t.native.archived === 'boolean') &&
            (t.native.unavailable === undefined || typeof t.native.unavailable === 'boolean')
          )) &&
          typeof t.key === 'string' &&
          allow.test(t.key) &&
          (!t.run ||
            ['starting', 'stopping', 'running', 'failed', 'succeeded', 'stopped', 'unknown'].includes(
              t.run.state,
            )) &&
          ['Engineering', 'Research'].includes(t.owner) &&
          typeof t.kind === 'string' &&
          Object.hasOwn(kinds, t.kind) &&
          Array.isArray(t.needs) &&
          t.needs.every((k) => typeof k === 'string' && allow.test(k)) &&
          Array.isArray(t.refs) &&
          t.refs.length &&
          t.refs.every((k) => typeof k === 'string' && allow.test(k)) &&
          typeof t.state === 'string' &&
          Object.hasOwn(names, t.state) &&
          Number.isSafeInteger(t.seq),
      ) ||
      !doc.stories.every(
        (q) => clean(q?.title) && typeof q.key === 'string' && allow.test(q.key) && Array.isArray(q.prev) &&
          q.prev.every((k) => typeof k === 'string' && allow.test(k)),
      ) ||
      !Number.isSafeInteger(doc.revision)
    )
  }
  function display(doc, post, source = 'refresh') {
    const sameProject = boardData && boardData.project === doc?.project
    if (sameProject && Number.isSafeInteger(doc.revision) && boardData.revision > doc.revision) return
    // Validate before updating any shared state, including pending edit snapshots.
    if (!validBoard(doc) || (edit && boardData?.project && !clean(doc.project))) return invalidGraph()
    const nextTasks = doc.tasks.map((t) => ({ ...t, refs: [...new Set(t.refs)], needs: [...new Set(t.needs)] }))
    let nextModel
    try {
      nextModel = RoadmapDAG.overview({ ...doc, tasks: nextTasks })
    } catch (error) {
      return invalidGraph(error.message)
    }
    if (source === 'action') edit = false
    if (sameProject) {
      if (edit || modal.open || busy) {
        // A late refresh cannot replace a newer task version waiting behind the form.
        if (queued && queued.doc.revision > doc.revision) return
        if (queued && queued.doc.revision === doc.revision) {
          const last = queued.doc.tasks.find((t) => t.key === sel)
          const incoming = doc.tasks.find((t) => t.key === sel)
          if (last && incoming && last.seq > incoming.seq) return
        }
        queued = { doc, post }
        if (edit) {
          invalidUpdate = ''
          refreshDraftStatus()
        }
        return
      }
      // Home model and collaboration delivery change independently of the roadmap revision.
      if (source === 'refresh' && boardData.revision === doc.revision && !!post === !!transport &&
          merged(doc) === merged() && twoBots(doc) === twoBots() && unchangedModel('Research', doc) &&
          unchangedModel('Engineering', doc) &&
          doc.tasks.every(t => archived(t) === archived(task(t.key)) && t.native?.role === task(t.key)?.native?.role) &&
          doc.tasks.every(t => JSON.stringify(t.collaboration) === JSON.stringify(task(t.key)?.collaboration))) return
    } else {
      stage = -1
      only = folded = false
      focus = queued = null
      view = 'graph'
      show = false
      edit = false
      sel = null
      modal.close()
    }
    invalidUpdate = ''
    D.classList.remove('invalid-edit')
    $('#message').textContent = ''
    tasks = nextTasks
    model = nextModel
    boardData = doc
    transport = post
    if (!model.stages[stage]) stage = -1
    if (!task(focus) || !connected(task(focus))) focus = null
    chooseSelection()
    const y = $('.inspect')?.scrollTop || 0
    render()
    if ($('.inspect')) $('.inspect').scrollTop = y
    if (!$('#app').hidden) window.renderRoadmap(doc)
  }
  window.deckDisplay = display
  function flush() {
    if (queued && !edit && !modal.open && !busy) {
      const q = queued
      queued = null
      display(q.doc, q.post, 'queue')
    }
  }
  modal.addEventListener('close', flush)
  function info(t) {
    dialog(
      'Orca · ' + esc(t.key),
      `<h3>${esc(t.title)}</h3><div class="bar"></div>
 ${lines('原生条目', t.native ? `#${Number(t.native.number)} · ${esc(t.native.status)} · v${Number(t.native.version)}` : '尚未关联')}
 ${lines('负责人', bot(t))}${nativeLine(t)}${defaultWorker(t)}${lines('执行实例', t.run ? esc(t.run.id) + ' · ' + esc(t.run.state) : '未启动')}
 ${lines('验收标准', esc(t.accept))}
 ${archived(t) ? '<p>原生条目已归档。仍可查看任务历史或发起协作，原条目保留原状。</p>' :
 `<p>任务名称、负责人和验收标准将与同一条 Bot Item 同步。论文和上游依赖由 Roadmap 管理。</p>
 <p>当前共关联 ${tasks.filter((t) => t.native && !archived(t)).length} / ${tasks.length} 项。可在对应 Bot 的 Items 中按编号查看。</p>`}`,
      act('dismiss', '知道了', 'btn ink'),
    )
  }
  async function commit(t, op, extra = {}) {
    if (!transport || busy || invalidUpdate) return
    if (op !== 'collaborate' && (archived(t) || (queued && (twoBots(queued.doc) !== twoBots() ||
        archived(queued.doc.tasks.find(x => x.key === t.key)))))) {
      flush()
      return toast('任务已归档或团队配置已变更，请核对最新看板。')
    }
    const action = { op, key: t.key, project: boardData.project, seq: t.seq, ...extra }
    busy = true
    toast('正在核对任务版本…')
    try {
      const result = await transport(action)
      if (!result?.ok) throw Error(result?.error || '未确认操作，请核对最新状态')
      busy = false
      flash = t.key
      if (op === 'collaborate' && queued?.doc.revision === result.board?.revision && queued.post) queued = null
      display(result.board, transport, 'action')
      if (edit || !boardData) return
      flush()
      if ($('.inspect')) $('.inspect').scrollTop = 0
      if (op === 'collaborate') return toast(collaborationText(task(t.key)))
      const receipt = clean(task(t.key)?.controlNote)
      toast(receipt ? '最近操作 · ' + receipt : '已更新')
    } catch (e) {
      busy = false
      toast(e.message)
      if ($('#error')) $('#error').textContent = e.message
      flush()
    }
  }
  function save(confirmReassign) {
    const t = task(sel),
      title = $('#name').value.trim(),
      accept = $('#accept').value.trim(),
      owner = $('#owner').value,
      needs = [...document.querySelectorAll('.checks input:checked')].map((x) => x.value)
    const fail = (msg) => {
      $('#error').textContent = msg
      toast(msg)
    }
    if (!title || !accept) return fail('请填写标题和验收标准')
    try {
      RoadmapDAG.layout(
        tasks.map((x) => (x === t ? { ...x, needs } : x)),
        [t.key],
        sel,
      )
    } catch {
      return fail('依赖会形成环，请检查上游任务')
    }
    const problem = editProblem()
    if (problem) return fail(problem)
    if (t.native && t.owner !== owner && !confirmReassign)
      return dialog(
        '确认改派给 ' + esc(roleName(owner)) + '？',
        '<p>原生改派会唤醒接收方 Bot' + (team() ? '（' + receiver(owner) + '）' : '') + '。不会自动启动 Worker。</p>',
        cancel() + act('reassign', '确认改派', 'btn primary'),
      )
    commit(t, 'edit', { title, accept, owner, needs, confirmReassign, seq: version })
  }
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-do]')
    if (!el) {
      if (e.target.id === 'sheet' && !edit) {
        show = false
        render()
      }
      return
    }
    if (busy || !boardData) return
    const [a, k] = el.dataset.do.split(':'),
      t = task(k) || task(sel)
    if (invalidUpdate) {
      if (a === 'discard' || a === 'close') {
        edit = false
        invalidGraph(invalidUpdate)
      }
      return
    }
    if (edit && !el.closest('#sheet, #dialog')) return keepDraft()
    if (modal.open) modal.close()
    switch (a) {
      case 'collaborate':
        collaborationDialog(task(k))
        break
      case 'send-collab':
        confirmCollaboration(task(k))
        break
      case 'dismiss':
        break
      case 'stage':
        chooseStage(Number(k))
        break
      case 'lineage':
        folded = !folded
        render()
        break
      case 'quick':
        $('.quick').scrollIntoView({ block: 'center' })
        break
      case 'jump':
        $('.task-panel').scrollIntoView({ block: 'start' })
        break
      case 'focus':
      case 'unfocus':
        focus = a === 'focus' ? t.key : null
        view = 'graph'
        show = edit = false
        chooseSelection()
        render()
        $('.task-panel').scrollIntoView({ block: 'start' })
        break
      case 'stories':
      case 'graph':
        view = a
        focus = null
        only = show = edit = false
        chooseSelection()
        render()
        break
      case 'classic':
        $('#app').hidden = false
        $('#back').hidden = false
        D.hidden = true
        window.renderRoadmap(boardData)
        document.querySelector('[data-fk="tab:outline"]')?.click()
        break
      case 'return':
        $('#app').hidden = $('#back').hidden = true
        D.hidden = false
        render()
        break
      case 'relation':
      case 'item':
        info(t)
        break
      case 'q':
        view = 'stories'
        chooseStage(story(k).stage)
        $('[data-story="' + k + '"]')?.scrollIntoView({ block: 'start' })
        break
      case 'pick':
        go(k)
        break
      case 'close':
        show = edit = false
        render()
        break
      case 'edit':
        version = t.seq
        show = edit = true
        render()
        $('.inspect').scrollTop = 0
        break
      case 'discard':
        edit = false
        render()
        break
      case 'save':
      case 'reassign':
        save(a === 'reassign')
        break
      case 'withdraw':
        commit(t, 'cancel')
        break
      case 'bind':
        go(k)
        dialog(
          '关联原生 Bot Item',
          `<h3>${esc(t.title)}</h3>${team() ? lines('负责人', bot(t)) : ''}<p>在 ${receiver(t.owner)} 的 Items 创建一条计划任务。会唤醒 Bot 以登记条目，不启动 Worker。</p>`,
          cancel() + act('create:' + k, '确认关联', 'btn primary'),
        )
        break
      case 'create':
        commit(t, 'bind')
        break
      case 'start':
      case 'interrupt': {
        const stop = a === 'interrupt'
        go(k)
        dialog(
          stop ? '中断这次执行？' : '启动这项任务？',
          `<div class="itemline"><div class="row split">${key(t)}<small>${t.native ? 'Bot Item #' + Number(t.native.number) : '独立测试'}</small></div><p><b>${esc(t.title)}</b></p>${bot(t)}</div>
 <p>${esc(t.accept)}</p><div class="bar"></div>${nativeLine(t)}${stop ? '' : defaultWorker(t)}${lines('执行对象', stop ? 'Worker ' + esc(t.run.id) : '新建受管 Worker')}
 ${stop ? '<p>会请求停止该 Worker 和它的受管助手。外部作业需另外核实。保留条目及历史。</p>' : '<p>会实际调用本地模型，按当前账户计量。仅授权上述本地任务，不允许训练、集群作业、外发或发布。执行后由 Lead 核对进展。</p>'}`,
          cancel() + act((stop ? 'stop:' : 'launch:') + k, stop ? '确认 Interrupt' : '确认 Launch', 'btn primary'),
        )
        break
      }
      case 'launch':
        commit(t, 'launch', { confirmed: true })
        break
      case 'check':
      case 'stop':
        commit(t, a === 'check' ? 'check' : 'interrupt', { confirmed: true, dispatch: t.run.id })
        break
    }
    flush()
  })
  function keepDraft() {
    // Re-rendering the graph would replace the form and lose its original sequence.
    $('#stage').value = String(stage)
    if ($('#only')) $('#only').checked = only
    toast('正在编辑，请先保存或取消修改再切换。')
  }
  document.addEventListener('change', (e) => {
    if (edit && ['stage', 'only'].includes(e.target.id)) return keepDraft()
    if (invalidUpdate || !boardData) return
    if (e.target.id === 'stage') {
      chooseStage(Number(e.target.value))
    } else if (e.target.id === 'only') {
      const top = $('.task-panel').getBoundingClientRect().top
      only = e.target.checked
      chooseSelection()
      render()
      window.scrollBy(0, $('.task-panel').getBoundingClientRect().top - top)
    }
  })
  window.addEventListener('keydown', (e) => {
    if (boardData && e.key === 'Escape' && !modal.open) {
      if (edit) edit = false
      else show = false
      if (invalidUpdate) return invalidGraph(invalidUpdate)
      render()
      flush()
    }
  })
  window.addEventListener('resize', () => {
    if (!D.classList.contains('phone') && show) document.body.style.overflow = D.clientWidth <= 880 ? 'hidden' : ''
    fit()
    draw()
  })
})()
