/* Research Deck · paper story roadmap for the Orca plugin: a read-only renderer.
   Classic script: no imports, no network, no host API. It only defines window.renderRoadmap(data), which draws the
   roadmap into #app. Every string from data reaches the page through textContent or setAttribute; nothing is parsed
   as HTML and no inline style is written. Calling it again with new data keeps the chosen stage (or follows the Lead's
   current stage when none was pinned), the kind filter, the open rows, the search, the focus and the scroll. */
(function () {
  'use strict';

  var TEXT = {
    en: {
      kicker: 'Paper story roadmap', untitled: 'Untitled paper', rev: 'Rev {n}', updated: 'Updated {t}', overall: '{d}/{t} tasks done',
      roadmap: 'Roadmap', outline: 'Original outline', views: 'Views',
      stages: 'Stages', all: 'All', allStages: 'All stages', stageN: 'Stage {n}', stageOf: 'Stage {n} of {m}', nStages: '{n} stages',
      current: 'Current', viewing: 'The Lead is on stage {n}', back: 'Back to current', nowAt: 'Now at stage {n}: {t}',
      qCount: '{n} questions', doneOf: '{d}/{t} done', noTasksShort: 'no tasks',
      questions: 'Questions', curQuestions: 'Current questions', stageTasks: 'Stage tasks', allTasks: 'All tasks', activity: 'Activity',
      stAct: 'Actionable', stBlocked: 'Blocked / pending', stLead: 'Review / Lead', stDone: 'Done',
      note: 'Note',
      rationale: 'Rationale', standard: 'Evidence standard', source: 'Source', prev: 'Builds on', next: 'Leads to',
      legacy: 'Old outline no.', linked: 'Linked tasks', needsQ: 'builds on {n}', noLinked: 'no linked tasks',
      accept: 'Acceptance', src: 'Source locator', owner: 'Assignee', needs: 'Depends on', refs: 'Questions', evidence: 'Evidence',
      progress: 'Progress', version: 'Version', origin: 'Origin', explicit: 'Explicit in source', inferred: 'Inferred',
      history: 'History', waitsOn: 'waits on {n}', unknown: 'not in roadmap',
      kindAll: 'All', filterKind: 'Filter tasks by kind', other: 'Not linked to a stage',
      more: 'Show all {n}', less: 'Show recent',
      search: 'Search the outline', items: '{n} items', noMatch: 'Nothing matches.', noTasks: 'No tasks in this view.',
      noStories: 'No questions in this stage.', noData: 'No stages yet.',
      groups: {
        act: ['Actionable now', 'ready to start or in progress'],
        lead: ['Awaiting review / Lead', 'submitted, or review passed and waiting for the Lead'],
        blocked: ['Blocked or pending', 'blocked, awaiting a decision, or waiting on dependencies'],
        later: ['Later', 'not in this pass'],
        done: ['Done', 'completed']
      },
      states: {
        ready: 'Ready', wait: 'Awaiting decision', blocked: 'Blocked', later: 'Later', doing: 'In progress',
        review: 'In review', changes: 'Changes requested', verified: 'Verified · awaiting Lead', done: 'Done'
      },
      kinds: { Writing: 'Writing', Coding: 'Coding', Experiments: 'Experiments', Visualization: 'Visualization', Survey: 'Survey' },
      owners: { Research: 'Research', Engineering: 'Engineering' }
    },
    zh: {
      kicker: '论文路线图', untitled: '未命名论文', rev: '修订 {n}', updated: '更新于 {t}', overall: '{d}/{t} 项任务完成',
      roadmap: '路线图', outline: '原始提纲', views: '视图',
      stages: '阶段', all: '全部', allStages: '全部阶段', stageN: '阶段 {n}', stageOf: '第 {n} / {m} 阶段', nStages: '共 {n} 个阶段',
      current: '当前', viewing: 'Lead 当前在阶段 {n}', back: '回到当前阶段', nowAt: '当前：阶段 {n} · {t}',
      qCount: '{n} 个问题', doneOf: '{d}/{t} 完成', noTasksShort: '暂无任务',
      questions: '问题', curQuestions: '当前问题', stageTasks: '本阶段任务', allTasks: '全部任务', activity: '动态',
      stAct: '可执行', stBlocked: '受阻或待定', stLead: '待验收', stDone: '已完成',
      note: '说明',
      rationale: '理由', standard: '证据标准', source: '来源', prev: '前置问题', next: '后续问题',
      legacy: '原提纲编号', linked: '关联任务', needsQ: '依赖 {n} 个问题', noLinked: '暂无关联任务',
      accept: '验收标准', src: '来源定位', owner: '负责方', needs: '依赖任务', refs: '关联问题', evidence: '证据',
      progress: '进展', version: '版本', origin: '出处', explicit: '原文明确', inferred: '推断',
      history: '记录', waitsOn: '等待 {n} 项依赖', unknown: '不在路线图中',
      kindAll: '全部', filterKind: '按类别筛选任务', other: '未关联阶段',
      more: '显示全部 {n} 条', less: '只看最近',
      search: '搜索提纲', items: '{n} 项', noMatch: '没有匹配项。', noTasks: '此视图没有任务。',
      noStories: '此阶段没有问题。', noData: '尚无阶段。',
      groups: {
        act: ['现在可执行', '可开始或进行中'],
        lead: ['待审阅 / 待 Lead', '已提交审阅，或审阅通过待 Lead 确认'],
        blocked: ['受阻或待定', '受阻、待决策或等待依赖'],
        later: ['稍后', '不在本轮'],
        done: ['已完成', '已完成']
      },
      states: {
        ready: '可开始', wait: '待决策', blocked: '受阻', later: '稍后', doing: '进行中',
        review: '待审阅', changes: '需修改', verified: '已通过 · 待 Lead', done: '已完成'
      },
      kinds: { Writing: '写作', Coding: '代码', Experiments: '实验', Visualization: '可视化', Survey: '调研' },
      owners: { Research: '研究', Engineering: '工程' }
    }
  };

  var KINDS = ['Writing', 'Coding', 'Experiments', 'Visualization', 'Survey'];
  var KIND_CLS = { Writing: 'k-writing', Coding: 'k-coding', Experiments: 'k-exp', Visualization: 'k-viz', Survey: 'k-survey' };
  var STATE_ORDER = { doing: 0, changes: 1, ready: 2, review: 3, verified: 4, blocked: 5, wait: 6, later: 7, done: 8 };
  var PIP_ORDER = { done: 0, verified: 1, review: 2, doing: 3, changes: 4, ready: 5, wait: 6, blocked: 7, later: 8 };
  var GROUP_OF = { doing: 'act', changes: 'act', ready: 'act', review: 'lead', verified: 'lead', blocked: 'blocked', wait: 'blocked', later: 'later', done: 'done' };
  var GROUPS = ['act', 'lead', 'blocked', 'later', 'done'];
  var RECENT = 8;

  /* what the reader chose; it outlives each render. stage: null follows data.current, -1 is all stages */
  var ui = { tab: 'map', stage: null, kind: 'all', state: 'all', stories: Object.create(null), tasks: Object.create(null), groups: Object.create(null), q: '', allEvents: false, reveal: null };
  var model = null;
  var boundTo = null;
  var outlineIdx = null;
  var uid = 0;

  /* ---------- data ---------- */
  function arr(x) { return Array.isArray(x) ? x : []; }
  function str(x) { return x == null ? '' : String(x); }
  function uniq(list) { var seen = {}, out = []; list.forEach(function (v) { if (!seen['$' + v]) { seen['$' + v] = 1; out.push(v); } }); return out; }
  function strs(x) { return uniq(arr(x).map(str).filter(function (s) { return s !== ''; })); }
  function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function providerName(id) { return id === 'codex' ? 'Codex' : id === 'claude' ? 'Claude' : ''; }
  function ownerLabel(m, name, provider, defaultProvider) {
    var preferred = m.twoBots && providerName(defaultProvider);
    var current = providerName(provider);
    var zh = m.lang === 'zh';
    if (!preferred) return name + ' · ' + (current || (zh ? '跟随 Home' : 'follows Home'));
    var recent = current && current !== preferred ? (zh ? ' · 最近会话 ' : ' · last session ') + current : '';
    return name + (zh ? ' · 默认 ' : ' · default ') + preferred + recent;
  }
  function eventRole(m, e) {
    if (!m.twoBots || e.reviewMode !== 'review' || e.collaborator !== 'Research Collaborator') return str(e.role);
    return [e.collaborator, m.lang === 'zh' ? '独立审阅' : 'Independent review', providerName(e.reviewedBy)].filter(Boolean).join(' · ');
  }

  function normalize(raw) {
    var d = raw && typeof raw === 'object' ? raw : {};
    var m = { lang: d.lang === 'zh' ? 'zh' : 'en' };
    m.T = TEXT[m.lang];
    m.twoBots = d.twoBots === true && !d.standalone;
    if (m.twoBots || (d.collaborationEnabled === true && !d.standalone)) {
      m.T = Object.assign({}, m.T, { owners: {
        Research: ownerLabel(m, 'Research Lead', d.leadProvider, d.leadDefaultProvider),
        Engineering: m.twoBots ? ownerLabel(m, 'Engineering', d.engineeringProvider, d.engineeringDefaultProvider) : 'Engineering'
      } });
      m.reviewer = m.lang === 'zh' ? '按实际作者跨模型独立审阅，使用新会话' : 'Fresh review by the other provider based on actual authorship';
      if (m.twoBots) {
        m.reviewer = m.lang === 'zh'
          ? 'Research Collaborator · review。按实际作者选另一家模型，排除参与设计或执行的 Worker。同题复审优先续接独立审阅会话，盲审另开。'
          : 'Research Collaborator · review. Use the other provider based on actual authorship. Exclude workers who helped design or implement the work. Resume independent reviews of the same topic. Start fresh for blind review.';
        m.modes = m.lang === 'zh'
          ? { discuss: '讨论', 'cross-validate': '交叉验证', debate: '反方辩论', review: '独立审阅' }
          : { discuss: 'Discussion', 'cross-validate': 'Cross-validation', debate: 'Debate', review: 'Independent review' };
      }
    }
    m.title = str(d.title); m.revision = str(d.revision); m.updated = str(d.updated); m.summary = str(d.summary).trim();
    m.stages = arr(d.stages).map(function (s, i) { s = s || {}; return { i: i, title: str(s.title), goal: str(s.goal) }; });
    var cur = Math.floor(Number(d.current));
    m.current = m.stages.length ? (isFinite(cur) ? Math.max(0, Math.min(cur, m.stages.length - 1)) : 0) : -1;

    m.stories = []; m.storyBy = Object.create(null);
    arr(d.stories).forEach(function (s) {
      s = s || {};
      var key = str(s.key);
      if (!key || own(m.storyBy, key)) return;
      var stage = Math.floor(Number(s.stage));
      var st = {
        key: key, i: m.stories.length, stage: isFinite(stage) && stage >= 0 && stage < m.stages.length ? stage : -1,
        loc: str(s.loc), title: str(s.title), context: str(s.context), goal: str(s.goal), source: str(s.source),
        prev: strs(s.prev).filter(function (k) { return k !== key; }), legacy: strs(s.legacy), tasks: [], next: []
      };
      m.storyBy[key] = st; m.stories.push(st);
    });
    m.stories.forEach(function (s) { s.prev.forEach(function (p) { if (own(m.storyBy, p)) m.storyBy[p].next.push(s.key); }); });

    /* tasks are deduplicated by key: a later copy updates the row and adds its links */
    m.tasks = []; m.taskBy = Object.create(null);
    arr(d.tasks).forEach(function (t) {
      t = t || {};
      var key = str(t.key);
      if (!key) return;
      var state = own(STATE_ORDER, t.state) ? t.state : 'later';
      var n = {
        key: key, title: str(t.title), kind: str(t.kind), refs: strs(t.refs), state: state, owner: str(t.owner),
        accept: str(t.accept), src: str(t.src), explicit: t.explicit === true, needs: strs(t.needs).filter(function (k) { return k !== key; }),
        note: str(t.note), evidence: str(t.evidence), version: str(t.version),
        nativeOwner: m.reviewer && t.native ? str(t.native.role) || str(t.owner) : '',
        collaboration: d.collaborationEnabled === true && m.reviewer && t.collaboration ? str(t.collaboration.status) : '',
        mode: m.modes && t.collaboration && own(m.modes, t.collaboration.mode) ? m.modes[t.collaboration.mode] : '',
        workerDefault: m.twoBots && (t.kind === 'Writing' || t.kind === 'Visualization') ? 'Claude' : ''
      };
      if (t.native && t.native.archived === true) {
        n.nativeOwner = m.lang === 'zh' ? '已归档 · 只读' : 'Archived · read only';
        n.workerDefault = '';
      } else if (m.twoBots && (n.nativeOwner === 'Lead' || n.nativeOwner === 'Research')) {
        n.nativeOwner = 'Research Lead';
      }
      var prev = m.taskBy[key];
      if (prev) {
        var refs = uniq(prev.refs.concat(n.refs)), needs = uniq(prev.needs.concat(n.needs));
        Object.keys(n).forEach(function (k) { prev[k] = n[k]; });
        prev.refs = refs; prev.needs = needs;
      } else {
        n.i = m.tasks.length; m.taskBy[key] = n; m.tasks.push(n);
      }
    });

    m.events = arr(d.events).map(function (e) {
      e = e || {};
      return { id: str(e.id), at: str(e.at), role: eventRole(m, e), task: str(e.task), action: str(e.state || e.action), note: str(e.note), version: str(e.version), evidence: str(e.evidence) };
    });

    m.tasks.forEach(function (t) {
      var stages = [];
      t.refs.forEach(function (r) {
        var s = m.storyBy[r];
        if (!s) return;
        s.tasks.push(t);
        if (s.stage >= 0 && stages.indexOf(s.stage) < 0) stages.push(s.stage);
      });
      t.stages = stages;
      t.unmet = t.needs.filter(function (k) { return own(m.taskBy, k) && m.taskBy[k].state !== 'done'; });
      t.group = t.state === 'ready' && t.unmet.length ? 'blocked' : GROUP_OF[t.state];
      t.events = m.events.filter(function (e) { return e.task === t.key; });
    });

    m.stories.forEach(function (s) {
      var c = count(s.tasks);
      s.done = c.done; s.total = c.total;
      s.status = c.total && c.done === c.total ? 'done' : (c.act || c.lead) ? 'active' : c.blocked ? 'blocked' : 'idle';
    });

    m.legacyBy = Object.create(null);
    m.stories.forEach(function (s) { s.legacy.forEach(function (n) { (m.legacyBy['$' + n] = m.legacyBy['$' + n] || []).push(s.key); }); });
    m.oldBy = Object.create(null);
    arr(d.old).forEach(function (o) {
      o = o || {};
      var entry = { id: str(o.id), title: str(o.title), type: str(o.type), status: str(o.status) };
      strs(o.items).forEach(function (id) { (m.oldBy['$' + id] = m.oldBy['$' + id] || []).push(entry); });
    });
    m.sections = arr(d.sections).map(function (s) {
      s = s || {};
      return {
        num: str(s.num), title: str(s.title),
        items: arr(s.items).map(function (it) { it = it || {}; return { num: str(it.num), s: str(it.s), id: str(it.id), line: it.line }; })
      };
    }).filter(function (s) { return s.title || s.num || s.items.length; });
    return m;
  }

  function count(tasks) {
    var c = { total: tasks.length, done: 0, act: 0, lead: 0, blocked: 0, later: 0 };
    tasks.forEach(function (t) { c[t.group]++; });
    return c;
  }
  function scope() {
    if (model.current < 0 || ui.stage === -1) return -1;
    return ui.stage === null ? model.current : ui.stage;
  }
  function tasksIn(stage) { return stage === -1 ? model.tasks : model.tasks.filter(function (t) { return t.stages.indexOf(stage) >= 0; }); }
  function storiesIn(stage) { return stage === -1 ? model.stories : model.stories.filter(function (s) { return s.stage === stage; }); }

  /* ---------- DOM ---------- */
  function fill(s, v) { return String(s).replace(/\{(\w+)\}/g, function (_, k) { return v && v[k] != null ? String(v[k]) : ''; }); }
  function add(e, kids) {
    if (kids == null || kids === false) return e;
    if (Array.isArray(kids)) { kids.forEach(function (k) { add(e, k); }); return e; }
    if (typeof kids === 'string' || typeof kids === 'number') { e.appendChild(document.createTextNode(String(kids))); return e; }
    e.appendChild(kids);
    return e;
  }
  function h(tag, cls, kids) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    return add(e, kids);
  }
  function attr(e, map) {
    Object.keys(map).forEach(function (k) { if (map[k] != null && map[k] !== false) e.setAttribute(k, String(map[k])); });
    return e;
  }
  function btn(cls, act, arg, kids, extra) {
    var b = h('button', cls, kids);
    b.type = 'button';
    b.setAttribute('data-act', act);
    if (arg != null) b.setAttribute('data-arg', String(arg));
    b.setAttribute('data-fk', act + ':' + (arg == null ? '' : String(arg)));
    if (extra) attr(b, extra);
    return b;
  }
  var SVGNS = 'http://www.w3.org/2000/svg';
  var ICONS = {
    chev: 'M6 4l4 4-4 4',
    check: 'M3.5 8.5l3 3 6-7',
    route: 'M3 13h3.5a2 2 0 0 0 2-2V5a2 2 0 0 1 2-2H13M11 1l2 2-2 2',
    info: 'M8 14.5A6.5 6.5 0 1 0 8 1.5a6.5 6.5 0 0 0 0 13zM8 7.5v4M8 5h.01',
    search: 'M7 12A5 5 0 1 0 7 2a5 5 0 0 0 0 10zM14 14l-3.5-3.5',
    back: 'M10 4L6 8l4 4'
  };
  function icon(name, cls) {
    var s = document.createElementNS(SVGNS, 'svg');
    s.setAttribute('viewBox', '0 0 16 16');
    s.setAttribute('aria-hidden', 'true');
    s.setAttribute('focusable', 'false');
    s.setAttribute('class', 'rm-i' + (cls ? ' ' + cls : ''));
    var p = document.createElementNS(SVGNS, 'path');
    p.setAttribute('d', ICONS[name]);
    s.appendChild(p);
    return s;
  }
  function timeEl(iso, long, cls) {
    var e = h('time', cls || 'num', fmtTime(iso, long));
    if (iso) e.setAttribute('datetime', iso);
    return e;
  }
  function fmtTime(iso, long) {
    var d = new Date(iso);
    if (!iso || isNaN(d.getTime())) return iso;
    try {
      var o = long ? { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }
        : { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' };
      return new Intl.DateTimeFormat(model.lang === 'zh' ? 'zh-CN' : 'en', o).format(d);
    } catch (e) { return iso; }
  }
  function sep() { return h('span', 'rm-sep', '·'); }
  function kindTag(kind) { return h('span', 'rm-kind ' + (KIND_CLS[kind] || 'k-other'), model.T.kinds[kind] || kind); }
  function stateBadge(state) { return h('span', 'rm-badge s-' + state, model.T.states[state] || state); }
  function sdot(state, cls) { return attr(h('span', 'rm-sdot s-' + state + (cls ? ' ' + cls : '')), { 'aria-hidden': 'true' }); }
  function pips(tasks) {
    var bar = attr(h('span', 'rm-pips'), { 'aria-hidden': 'true' });
    tasks.slice().sort(function (a, b) { return PIP_ORDER[a.state] - PIP_ORDER[b.state] || a.i - b.i; })
      .forEach(function (t) { bar.appendChild(h('span', 'rm-pip s-' + t.state)); });
    if (!tasks.length) bar.className += ' empty';
    return bar;
  }
  function field(label, text, cls) {
    return h('div', 'rm-field' + (cls ? ' ' + cls : ''), [h('div', 'rm-label', label), h('div', 'rm-text', text)]);
  }
  function dl(rows) {
    var list = h('dl', 'rm-dl');
    rows.forEach(function (r) {
      if (!r || r[1] == null || r[1] === '' || (Array.isArray(r[1]) && !r[1].length)) return;
      list.appendChild(h('dt', null, r[0]));
      list.appendChild(h('dd', r[2] || null, r[1]));
    });
    return list.childNodes.length ? list : null;
  }
  function empty(text) { return h('p', 'rm-empty', text); }
  function storyChip(key) {
    var s = model.storyBy[key];
    if (!s) return h('span', 'rm-chip ghost mono', key);
    var b = btn('rm-chip', 'goto-story', key, [attr(h('span', 'rm-sdot q-' + s.status), { 'aria-hidden': 'true' }), h('span', 'mono', s.loc || s.key), h('span', 'rm-chip-t', s.title)]);
    b.setAttribute('title', s.title || s.key);
    return b;
  }
  function taskChip(key) {
    var t = model.taskBy[key];
    if (!t) return attr(h('span', 'rm-chip ghost', [h('span', 'mono', key), h('span', 'rm-chip-t', model.T.unknown)]), {});
    var b = btn('rm-chip', 'goto-task', key, [sdot(t.state), h('span', 'mono', t.key), h('span', 'rm-chip-t', model.T.states[t.state])]);
    b.setAttribute('title', t.title || t.key);
    return b;
  }
  function chips(list) { return list.length ? h('span', 'rm-chips', list) : null; }

  /* ---------- views ---------- */
  function header(m, T) {
    var c = count(m.tasks);
    var meta = h('div', 'rm-eyebrow', [
      h('span', null, T.kicker),
      m.revision ? [sep(), h('span', 'num', fill(T.rev, { n: m.revision }))] : null,
      m.updated ? [sep(), h('span', null, [fill(T.updated, { t: '' }), timeEl(m.updated, true)])] : null,
      c.total ? [sep(), h('span', 'num', fill(T.overall, { d: c.done, t: c.total }))] : null
    ]);
    var inner = h('div', 'rm-top-in', [
      h('span', 'rm-mark', icon('route')),
      h('div', 'rm-head', [meta, h('h1', 'rm-title', m.title || T.untitled)])
    ]);
    if (m.sections.length) {
      var tabs = attr(h('div', 'rm-seg rm-tabs'), { role: 'group', 'aria-label': T.views });
      [['map', T.roadmap], ['outline', T.outline]].forEach(function (p) {
        tabs.appendChild(btn(null, 'tab', p[0], p[1], { 'aria-pressed': String(ui.tab === p[0]) }));
      });
      inner.appendChild(tabs);
    }
    return h('header', 'rm-top', inner);
  }

  function hero(m, T, sc) {
    var tasks = tasksIn(sc), c = count(tasks), stories = storiesIn(sc);
    var kicker = h('div', 'rm-kicker'), title, goal;
    if (sc === -1) {
      kicker.appendChild(h('span', null, T.allStages));
      title = fill(T.nStages, { n: m.stages.length });
      goal = m.current >= 0 ? fill(T.nowAt, { n: m.current + 1, t: m.stages[m.current].title }) : '';
    } else {
      kicker.appendChild(h('span', 'num', fill(T.stageOf, { n: sc + 1, m: m.stages.length })));
      title = m.stages[sc].title || fill(T.stageN, { n: sc + 1 });
      goal = m.stages[sc].goal;
    }
    if (sc === m.current) kicker.appendChild(h('span', 'rm-badge solid', T.current));
    else if (m.current >= 0) {
      kicker.appendChild(h('span', 'rm-kicker-note', fill(T.viewing, { n: m.current + 1 })));
      kicker.appendChild(btn('rm-btn sm soft', 'to-current', null, [icon('back'), T.back]));
    }
    var info = h('div', 'rm-hero-info', [kicker, h('h2', 'rm-hero-t', title), goal ? h('p', 'rm-hero-goal', goal) : null]);
    function stat(cls, n, label, sub) {
      return h('div', 'rm-stat ' + cls, [h('div', 'rm-stat-n num', [String(n), sub ? h('span', 'rm-stat-of', sub) : null]), h('div', 'rm-stat-l', label)]);
    }
    var stats = h('div', 'rm-stats', [
      stat('q', stories.length, T.questions),
      stat('act', c.act, T.stAct),
      stat('blk', c.blocked, T.stBlocked),
      stat('lead', c.lead, T.stLead),
      stat('done', c.done, T.stDone, '/' + c.total)
    ]);
    var card = h('section', 'rm-card rm-hero', [info, h('div', 'rm-hero-side', [stats, pips(tasks)])]);
    if (m.summary) card.appendChild(h('div', 'rm-note', [icon('info'), h('div', null, [h('b', null, T.note + ' '), m.summary])]));
    return card;
  }

  function rail(m, T, sc) {
    var nav = attr(h('nav', 'rm-stages'), { 'aria-label': T.stages, 'data-sk': 'stages' });
    var all = count(m.tasks);
    nav.appendChild(btn('rm-stage rm-stage-all' + (sc === -1 ? ' sel' : ''), 'stage', 'all', [
      h('span', 'rm-stage-top', h('span', 'rm-stage-k', T.all)),
      h('span', 'rm-stage-t', T.allStages),
      h('span', 'rm-stage-m num', all.total ? fill(T.doneOf, { d: all.done, t: all.total }) : T.noTasksShort),
      pips(m.tasks)
    ], { 'aria-pressed': String(sc === -1) }));
    m.stages.forEach(function (s) {
      var ts = tasksIn(s.i), c = count(ts), past = s.i < m.current && c.total > 0 && c.done === c.total;
      var cls = 'rm-stage' + (s.i === m.current ? ' cur' : '') + (past ? ' past' : '') + (sc === s.i ? ' sel' : '');
      nav.appendChild(btn(cls, 'stage', s.i, [
        h('span', 'rm-stage-top', [
          h('span', 'rm-stage-n num', past ? icon('check') : String(s.i + 1)),
          h('span', 'rm-stage-k', fill(T.stageN, { n: s.i + 1 })),
          s.i === m.current ? h('span', 'rm-badge solid xs', T.current) : null
        ]),
        h('span', 'rm-stage-t', s.title || fill(T.stageN, { n: s.i + 1 })),
        h('span', 'rm-stage-m num', [fill(T.qCount, { n: storiesIn(s.i).length }), ' · ', c.total ? fill(T.doneOf, { d: c.done, t: c.total }) : T.noTasksShort]),
        pips(ts)
      ], { 'aria-pressed': String(sc === s.i), 'aria-current': s.i === m.current ? 'step' : null }));
    });
    return nav;
  }

  function cardHead(title, n, sub, extra) {
    return h('div', 'rm-card-h', [
      h('h3', 'rm-card-t', title),
      n != null ? h('span', 'rm-count num', String(n)) : null,
      sub ? h('span', 'rm-card-sub', sub) : null,
      extra || null
    ]);
  }

  function storyRow(m, T, s) {
    var open = !!ui.stories[s.key], id = 'rm-b' + (++uid);
    var wrap = attr(h('div', 'rm-story' + (open ? ' open' : '')), { 'data-anchor': 'story:' + s.key });
    var meta = h('span', 'rm-meta', [
      attr(h('span', 'rm-sdot q-' + s.status), { 'aria-hidden': 'true' }),
      h('span', 'mono', s.key),
      h('span', 'num', s.total ? fill(T.doneOf, { d: s.done, t: s.total }) : T.noLinked),
      s.prev.length ? h('span', null, fill(T.needsQ, { n: s.prev.length })) : null
    ]);
    wrap.appendChild(btn('rm-row-h rm-story-h', 'story', s.key, [
      s.loc ? h('span', 'rm-loc mono', s.loc) : null,
      h('span', 'rm-row-main', [h('span', 'rm-row-t', s.title || s.key), meta]),
      icon('chev', 'rm-chev')
    ], { 'aria-expanded': String(open), 'aria-controls': open ? id : null }));
    if (!open) return wrap;
    var body = attr(h('div', 'rm-row-b'), { id: id });
    if (s.context) body.appendChild(field(T.rationale, s.context));
    if (s.goal) body.appendChild(field(T.standard, s.goal, 'std'));
    add(body, dl([
      [T.source, s.source],
      [T.prev, chips(s.prev.map(storyChip))],
      [T.next, chips(s.next.map(storyChip))],
      [T.legacy, s.legacy.join(', '), 'mono']
    ]));
    if (s.tasks.length) {
      var mini = h('div', 'rm-mini');
      s.tasks.slice().sort(function (a, b) { return STATE_ORDER[a.state] - STATE_ORDER[b.state] || a.i - b.i; }).forEach(function (t) {
        mini.appendChild(btn('rm-mini-r', 'goto-task', t.key, [sdot(t.state), h('span', 'rm-mini-t', t.title || t.key), kindTag(t.kind), stateBadge(t.state)]));
      });
      body.appendChild(h('div', 'rm-field', [h('div', 'rm-label', T.linked), mini]));
    }
    wrap.appendChild(body);
    return wrap;
  }

  function questionsCard(m, T, sc) {
    var stories = storiesIn(sc);
    var card = h('section', 'rm-card rm-q', cardHead(sc === m.current && sc >= 0 ? T.curQuestions : T.questions, stories.length));
    if (!stories.length) { card.appendChild(empty(T.noStories)); return card; }
    var list = h('div', 'rm-list');
    if (sc === -1) {
      var buckets = m.stages.map(function (s) { return { s: s, list: [] }; }), rest = [];
      stories.forEach(function (s) { (s.stage >= 0 ? buckets[s.stage].list : rest).push(s); });
      buckets.forEach(function (b) {
        if (!b.list.length) return;
        list.appendChild(h('div', 'rm-sub', [
          h('span', 'num', fill(T.stageN, { n: b.s.i + 1 })), h('span', 'rm-sub-t', b.s.title),
          b.s.i === m.current ? h('span', 'rm-badge solid xs', T.current) : null
        ]));
        b.list.forEach(function (s) { list.appendChild(storyRow(m, T, s)); });
      });
      if (rest.length) {
        list.appendChild(h('div', 'rm-sub', h('span', 'rm-sub-t', T.other)));
        rest.forEach(function (s) { list.appendChild(storyRow(m, T, s)); });
      }
    } else stories.forEach(function (s) { list.appendChild(storyRow(m, T, s)); });
    card.appendChild(list);
    return card;
  }

  function taskRow(m, T, t) {
    var open = !!ui.tasks[t.key], id = 'rm-b' + (++uid);
    var status = m.lang === 'zh' ? { queued: '协作排队中', sent: '协作待回报', uncertain: '协作待核实', blocked: '协作受阻', complete: '协作已完成' } :
      { queued: 'Collaboration queued', sent: 'Awaiting response', uncertain: 'Delivery uncertain', blocked: 'Collaboration blocked', complete: 'Collaboration complete' };
    var wrap = attr(h('div', 'rm-task g-' + t.group + (open ? ' open' : '')), { 'data-anchor': 'task:' + t.key });
    var meta = h('span', 'rm-meta', [
      kindTag(t.kind),
      t.owner ? h('span', null, T.owners[t.owner] || t.owner) : null,
      own(status, t.collaboration) ? h('span', null, [t.mode, status[t.collaboration]].filter(Boolean).join(' · ')) : null,
      h('span', 'mono', t.key),
      t.unmet.length ? h('span', 'rm-waits', fill(T.waitsOn, { n: t.unmet.length })) : null
    ]);
    wrap.appendChild(btn('rm-row-h rm-task-h', 'task', t.key, [
      sdot(t.state),
      h('span', 'rm-row-main', [h('span', 'rm-row-t', t.title || t.key), meta]),
      stateBadge(t.state),
      icon('chev', 'rm-chev')
    ], { 'aria-expanded': String(open), 'aria-controls': open ? id : null }));
    if (!open) return wrap;
    var body = attr(h('div', 'rm-row-b'), { id: id });
    if (t.accept) body.appendChild(field(T.accept, t.accept, 'std'));
    if (t.note) body.appendChild(field(T.progress, t.note));
    if (t.evidence) body.appendChild(field(T.evidence, t.evidence, 'ev'));
    add(body, dl([
      [T.owner, t.owner ? (T.owners[t.owner] || t.owner) : ''],
      [m.lang === 'zh' ? '原生条目' : 'Native Item', t.nativeOwner],
      [m.lang === 'zh' ? '默认 Worker' : 'Default worker', t.workerDefault],
      [m.lang === 'zh' ? '交叉审查' : 'Review', m.reviewer || ''],
      [T.src, t.src, 'mono'],
      [T.needs, chips(t.needs.map(taskChip))],
      [T.refs, chips(t.refs.map(storyChip))],
      [T.version, t.version, 'mono'],
      [T.origin, t.explicit ? T.explicit : T.inferred]
    ]));
    if (t.events.length) {
      var hist = h('ol', 'rm-hist');
      t.events.slice().reverse().forEach(function (e) {
        hist.appendChild(h('li', null, [
          timeEl(e.at, false, 'num rm-hist-at'),
          h('span', 'rm-hist-w', [e.role ? h('b', null, e.role) : null, ' ', T.states[e.action] || e.action]),
          e.note ? h('span', 'rm-hist-n', e.note) : null
        ]));
      });
      body.appendChild(h('div', 'rm-field', [h('div', 'rm-label', T.history), hist]));
    }
    wrap.appendChild(body);
    return wrap;
  }

  function tasksCard(m, T, sc) {
    var all = tasksIn(sc);
    var kind = ui.kind;
    var shown = kind === 'all' ? all : all.filter(function (t) { return t.kind === kind; });
    var picker = attr(h('select', 'rm-status-picker'), {
      'aria-label': m.lang === 'zh' ? '按任务状态筛选' : 'Filter by status', 'data-fk': 'status'
    });
    var choices = ['all'].concat(Object.keys(STATE_ORDER).filter(function (state) {
      return all.some(function (t) { return t.state === state; });
    }));
    if (choices.indexOf(ui.state) < 0) ui.state = 'all';
    choices.forEach(function (state) {
      var label = state === 'all' ? (m.lang === 'zh' ? '全部状态' : 'All states') : T.states[state];
      var opt = h('option', null, label);
      opt.value = state;
      opt.selected = state === ui.state;
      picker.appendChild(opt);
    });
    if (ui.state !== 'all') shown = shown.filter(function (t) { return t.state === ui.state; });
    var seg = attr(h('div', 'rm-seg sm'), { role: 'group', 'aria-label': T.filterKind });
    seg.appendChild(btn(null, 'kind', 'all', [T.kindAll, h('span', 'rm-n num', String(all.length))], { 'aria-pressed': String(kind === 'all') }));
    KINDS.forEach(function (k) {
      var n = all.filter(function (t) { return t.kind === k; }).length;
      seg.appendChild(btn(n ? null : 'zero', 'kind', k, [h('span', 'rm-kdot ' + KIND_CLS[k]), T.kinds[k], h('span', 'rm-n num', String(n))], { 'aria-pressed': String(kind === k) }));
    });
    var card = h('section', 'rm-card rm-t', [
      cardHead(sc === -1 ? T.allTasks : T.stageTasks, shown.length, null, picker),
      attr(h('div', 'rm-filter', seg), { 'data-sk': 'kinds' })
    ]);
    if (!shown.length) { card.appendChild(empty(T.noTasks)); return card; }
    GROUPS.forEach(function (g) {
      var list = shown.filter(function (t) { return t.group === g; })
        .sort(function (a, b) { return STATE_ORDER[a.state] - STATE_ORDER[b.state] || a.i - b.i; });
      if (!list.length) return;
      var open = own(ui.groups, g) ? ui.groups[g] : g !== 'done';
      var grp = h('div', 'rm-group g-' + g + (open ? ' open' : ''));
      grp.appendChild(btn('rm-group-h', 'group', g, [
        h('span', 'rm-group-t', T.groups[g][0]), h('span', 'rm-count num', String(list.length)),
        h('span', 'rm-group-hint', T.groups[g][1]), icon('chev', 'rm-chev')
      ], { 'aria-expanded': String(open) }));
      if (open) list.forEach(function (t) { grp.appendChild(taskRow(m, T, t)); });
      card.appendChild(grp);
    });
    return card;
  }

  function activityCard(m, T) {
    if (!m.events.length) return null;
    var ev = m.events.slice().reverse();
    var shown = ui.allEvents ? ev : ev.slice(0, RECENT);
    var list = h('ol', 'rm-ev');
    shown.forEach(function (e) {
      var t = model.taskBy[e.task];
      var line = h('div', 'rm-ev-l', [
        e.role ? h('span', 'rm-role', e.role) : null,
        own(STATE_ORDER, e.action) ? stateBadge(e.action) : h('span', 'rm-ev-a', e.action),
        t ? btn('rm-link', 'goto-task', t.key, t.title || t.key) : (e.task ? h('span', 'mono', e.task) : null)
      ]);
      var meta = h('div', 'rm-ev-m', [
        timeEl(e.at, false),
        e.version ? [sep(), h('span', 'mono', e.version)] : null,
        e.evidence ? [sep(), h('span', 'rm-ev-e', e.evidence)] : null
      ]);
      list.appendChild(h('li', null, [sdot(own(STATE_ORDER, e.action) ? e.action : 'later', 'ev'), h('div', 'rm-ev-c', [line, e.note ? h('div', 'rm-ev-n', e.note) : null, meta])]));
    });
    var card = h('aside', 'rm-card rm-act', [cardHead(T.activity, m.events.length), attr(h('div', 'rm-act-b', list), { 'data-sk': 'activity' })]);
    if (ev.length > RECENT) card.appendChild(h('div', 'rm-card-f', btn('rm-btn sm ghost', 'more-events', null, ui.allEvents ? T.less : fill(T.more, { n: ev.length }))));
    return card;
  }

  function outlineView(m, T) {
    var input = attr(h('input', 'rm-input'), {
      type: 'search', placeholder: T.search, 'aria-label': T.search, 'data-fk': 'q', autocomplete: 'off', spellcheck: 'false'
    });
    input.value = ui.q;
    var countEl = h('span', 'rm-count num');
    var head = h('div', 'rm-card-h rm-o-h', [
      h('h3', 'rm-card-t', T.outline), countEl,
      h('label', 'rm-search', [icon('search'), input])
    ]);
    var body = h('div', 'rm-o-b');
    var idx = { secs: [], count: countEl, empty: empty(T.noMatch) };
    m.sections.forEach(function (s) {
      var ol = h('ol', 'rm-o-list');
      var sec = h('section', 'rm-o-sec', [h('h4', 'rm-o-st', [s.num ? h('span', 'rm-o-num num', s.num) : null, s.title]), ol]);
      var entry = { el: sec, text: (s.num + ' ' + s.title).toLowerCase(), items: [] };
      s.items.forEach(function (it) {
        var links = (m.legacyBy['$' + it.num] || []).map(storyChip);
        var olds = (m.oldBy['$' + it.id] || []).map(function (o) {
          var b = h('span', 'rm-badge outline', [o.type, o.type && o.status ? ' · ' : '', o.status]);
          if (o.title) b.setAttribute('title', o.title);
          return b;
        });
        var li = h('li', 'rm-o-i', [
          h('span', 'rm-o-num num', it.num),
          h('div', 'rm-o-c', [
            h('div', 'rm-o-s', it.s),
            (it.id || it.line != null || links.length || olds.length) ? h('div', 'rm-meta', [
              it.id ? h('span', 'mono', it.id) : null,
              it.line != null && it.line !== '' ? h('span', 'mono', 'L' + str(it.line)) : null,
              olds, links
            ]) : null
          ])
        ]);
        ol.appendChild(li);
        entry.items.push({ el: li, text: [it.num, it.s, it.id].concat(m.legacyBy['$' + it.num] || []).join(' ').toLowerCase() });
      });
      idx.secs.push(entry);
      body.appendChild(sec);
    });
    body.appendChild(idx.empty);
    outlineIdx = idx;
    return h('section', 'rm-card rm-outline', [head, body]);
  }

  function applyFilter() {
    if (!outlineIdx || !model) return;
    var terms = ui.q.trim().toLowerCase().split(/\s+/).filter(Boolean), n = 0;
    function hit(text) { return terms.every(function (q) { return text.indexOf(q) >= 0; }); }
    outlineIdx.secs.forEach(function (s) {
      var secHit = hit(s.text), any = false;
      s.items.forEach(function (it) {
        var ok = secHit || hit(it.text);
        it.el.hidden = !ok;
        if (ok) { any = true; n++; }
      });
      s.el.hidden = !(any || (secHit && !s.items.length));
    });
    outlineIdx.count.textContent = String(n);
    outlineIdx.empty.hidden = n > 0;
  }

  function build(m) {
    var T = m.T;
    uid = 0; outlineIdx = null;
    var root = attr(h('div', 'rm'), { lang: m.lang === 'zh' ? 'zh-CN' : 'en' });
    root.appendChild(attr(h('div', 'rm-bg'), { 'aria-hidden': 'true' }));
    root.appendChild(header(m, T));
    var main = h('main', 'rm-wrap');
    if (ui.tab === 'outline' && m.sections.length) {
      main.appendChild(outlineView(m, T));
    } else {
      var sc = scope();
      if (!m.stages.length) main.appendChild(h('section', 'rm-card', empty(T.noData)));
      else {
        main.appendChild(hero(m, T, sc));
        main.appendChild(rail(m, T, sc));
      }
      var act = activityCard(m, T);
      main.appendChild(h('div', 'rm-grid' + (act ? ' has-act' : ''), [questionsCard(m, T, sc), tasksCard(m, T, sc), act]));
    }
    root.appendChild(main);
    return root;
  }

  /* ---------- render, state and events ---------- */
  function findBy(app, name, value) {
    var found = null;
    app.querySelectorAll('[' + name + ']').forEach(function (e) { if (!found && e.getAttribute(name) === value) found = e; });
    return found;
  }
  function snapshot(app) {
    var s = { win: [window.pageXOffset, window.pageYOffset], app: [app.scrollLeft, app.scrollTop], sk: {}, fk: null, sel: null };
    app.querySelectorAll('[data-sk]').forEach(function (e) { s.sk[e.getAttribute('data-sk')] = [e.scrollLeft, e.scrollTop]; });
    var a = document.activeElement;
    if (a && a !== app && app.contains(a) && a.getAttribute('data-fk')) {
      s.fk = a.getAttribute('data-fk');
      if (a.tagName === 'INPUT') { try { s.sel = [a.selectionStart, a.selectionEnd]; } catch (e) { s.sel = null; } }
    }
    return s;
  }
  function focusQuiet(e) { try { e.focus({ preventScroll: true }); } catch (x) { e.focus(); } }
  function restore(app, s) {
    app.scrollLeft = s.app[0]; app.scrollTop = s.app[1];
    app.querySelectorAll('[data-sk]').forEach(function (e) {
      var v = s.sk[e.getAttribute('data-sk')];
      if (v) { e.scrollLeft = v[0]; e.scrollTop = v[1]; }
    });
    window.scrollTo(s.win[0], s.win[1]);
    if (s.fk) {
      var t = findBy(app, 'data-fk', s.fk);
      if (t) {
        focusQuiet(t);
        if (s.sel && t.setSelectionRange) { try { t.setSelectionRange(s.sel[0], s.sel[1]); } catch (x) { /* not a text field */ } }
      }
    }
  }
  function reveal(app) {
    var r = ui.reveal;
    ui.reveal = null;
    if (!r) return;
    var target = findBy(app, 'data-anchor', r);
    if (!target) return;
    var head = target.querySelector('button');
    if (head) focusQuiet(head);
    var still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    target.scrollIntoView({ block: 'center', behavior: still ? 'auto' : 'smooth' });
    target.classList.add('flash');
  }

  function paint() {
    var app = document.getElementById('app');
    if (!app || !model) return;
    if (ui.tab === 'outline' && !model.sections.length) ui.tab = 'map';
    if (typeof ui.stage === 'number' && ui.stage >= model.stages.length) ui.stage = null;
    if (ui.kind !== 'all' && KINDS.indexOf(ui.kind) < 0) ui.kind = 'all';
    var snap = snapshot(app);
    var root = build(model);
    while (app.firstChild) app.removeChild(app.firstChild);
    app.appendChild(root);
    applyFilter();
    restore(app, snap);
    reveal(app);
    if (boundTo !== app) {
      app.addEventListener('click', onClick);
      app.addEventListener('input', onInput);
      app.addEventListener('change', function (e) {
        if (e.target.getAttribute('data-fk') !== 'status') return;
        ui.state = e.target.value;
        if (ui.state !== 'all') ui.groups[GROUP_OF[ui.state]] = true;
        paint();
      });
      boundTo = app;
    }
  }

  function onInput(e) {
    var t = e.target;
    if (t && t.getAttribute && t.getAttribute('data-fk') === 'q') { ui.q = t.value; applyFilter(); }
  }

  function onClick(e) {
    var t = e.target && e.target.closest ? e.target.closest('[data-act]') : null;
    if (!t || !model) return;
    var act = t.getAttribute('data-act'), arg = t.getAttribute('data-arg');
    switch (act) {
      case 'tab': ui.tab = arg === 'outline' ? 'outline' : 'map'; break;
      case 'stage':
        ui.state = 'all';
        if (arg === 'all') ui.stage = -1;
        else { var n = Number(arg); ui.stage = n === model.current ? null : n; }
        break;
      case 'to-current': ui.stage = null; break;
      case 'kind': ui.kind = arg; break;
      case 'story': ui.stories[arg] = !ui.stories[arg]; break;
      case 'task': ui.tasks[arg] = !ui.tasks[arg]; break;
      case 'group': {
        var open = own(ui.groups, arg) ? ui.groups[arg] : arg !== 'done';
        ui.groups[arg] = !open;
        break;
      }
      case 'more-events': ui.allEvents = !ui.allEvents; break;
      case 'goto-story': {
        var s = model.storyBy[arg];
        if (!s) return;
        ui.tab = 'map';
        if (scope() !== -1 && s.stage !== scope()) ui.stage = s.stage < 0 ? -1 : (s.stage === model.current ? null : s.stage);
        ui.stories[arg] = true;
        ui.reveal = 'story:' + arg;
        break;
      }
      case 'goto-task': {
        var k = model.taskBy[arg];
        if (!k) return;
        ui.tab = 'map';
        var sc = scope();
        if (sc !== -1 && k.stages.indexOf(sc) < 0) {
          var to = k.stages.length ? k.stages[0] : -1;
          ui.stage = to === model.current ? null : to;
        }
        if (ui.kind !== 'all' && ui.kind !== k.kind) ui.kind = 'all';
        ui.state = 'all';
        ui.groups[k.group] = true;
        ui.tasks[arg] = true;
        ui.reveal = 'task:' + arg;
        break;
      }
      default: return;
    }
    paint();
  }

  window.renderRoadmap = function (data) {
    model = normalize(data);
    paint();
  };
})();
