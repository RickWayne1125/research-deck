'use strict'

// These steps run in the rendered editor and paired page. publish() uses the
// editor document callback or the mobile visibilitychange refresh, respectively.
const script = fn => fn ? '(' + fn.toString() + ')()' : undefined
const step = (label, run, check, shot) => ({ label, js: script(run), verify: script(check), shot })

function install() {
  window.checkReasons = (key, hold, upstream, receipt) => {
    for (const root of [find('[data-node="' + key + '"]'), find('.inspect')]) {
      const notes = [...root.querySelectorAll('.block-note, .warn')].map(el => el.textContent)
      const log = root.querySelector('.recent')?.textContent
      assert(notes.length === Number(!!hold) + Number(!!upstream), 'independent reasons ' + notes)
      if (hold) assert(notes[0].includes(hold), 'missing record ' + notes)
      assert(!/手动阻塞|显式阻塞|Lead 放行/.test(root.textContent), 'invented manual gate')
      if (upstream) {
        const line = notes.at(-1)
        assert(line.includes('上游') && upstream.every(k => line.includes(k)), 'missing upstream ' + line)
      }
      assert(log === (receipt ? '最近操作 · ' + receipt : undefined), 'receipt label ' + log)
      if (receipt) assert(!notes.join('').includes(receipt), 'receipt used as reason')
    }
    assert(!find('.inspect [data-do^=start]') && find('.inspect .blocked'), 'blocked task launchable')
    assert(!find('.inspect .ok'), 'blocked note styled as success')
  }
  window.checkDraft = (key, seq, draft) => {
    assert(find('#name') === window.originalInput && find('#name').value === draft, 'draft or input was replaced')
    assert(find('#owner').value === 'Research' && find('#accept').value === '草稿验收标准', 'lost form fields')
    assert(find('.checks input[value=S1]').checked, 'lost dependency edit')
    assert(find('.edit h2').textContent.includes(key) && find('.edit small').textContent === '版本 ' + seq, 'version rebased')
  }
  window.newDraft = value => {
    action('edit')
    window.originalInput = find('#name')
    input('#name', value)
    input('#accept', '草稿验收标准')
    input('#owner', 'Research')
    const box = find('.checks input[value=S1]')
    if (!box.checked) box.click()
  }
  window.broken = () => {
    assert(find('#device [role=alert]')?.textContent.includes('无法显示'), 'missing corruption notice')
    assert(!find('[data-do^="item:"]') && !find('[data-node]') && !find('.inspect') && !find('.actions') && !find('dialog[open]'), 'stale actions')
    assert(!calls.length, 'invalid update caused a request')
  }
  window.restored = () => {
    assert(find('[data-node=C1] .title')?.textContent === row('C1').title, 'did not display recovered snapshot')
    assert(!find('#device [role=alert]') && !calls.length, 'stale error or request')
  }
}

function holds(prefix) {
  return [
    step('P2-1 missing note before binding', () => { tap('[data-node=E4]') }, () => {
      checkReasons('E4', '未记录原因')
      assert(!calls.length && find('.inspect [data-do="bind:E4"]'), 'bind unavailable')
    }),
    step('P2-1 binding needs confirmation', () => action('bind:E4', '.inspect'), () => {
      assert(find('dialog').open && !calls.length, 'bind sent early')
    }),
    step('P2-1 binding receipt stays separate', () => action('create:E4', 'dialog'), () => {
      assert(calls.length === 1 && calls[0].op === 'bind', 'bind request')
      checkReasons('E4', '未记录原因', null, '已关联原生 Bot Item #999')
    }),
    step('P2-1 edit without repairing the block', () => {
      action('edit')
      input('#name', '复查路口标记')
      action('save')
    }, () => {
      assert(calls.length === 2 && calls[1].op === 'edit' && calls[1].seq === 11, 'edit sequence')
      checkReasons('E4', '未记录原因', null, '已保存任务与依赖')
    }, prefix + '-edit-receipt'),
    step('P2-1 whitespace note and sync receipt', () => {
      Object.assign(row('E4'), { note: '   \t ', controlNote: '条目同步完成' })
      current.revision++
      publish()
    }, () => checkReasons('E4', '未记录原因', null, '条目同步完成')),
    step('P2-1 invalid note object', () => {
      row('E4').note = { reason: 'bad' }
      current.revision++
      publish()
    }, () => checkReasons('E4', '未记录原因', null, '条目同步完成')),
    step('P2-2 blocked record plus two unaccepted tasks', () => {
      Object.assign(row('E4'), { needs: ['C1', 'V1'], note: '  缺少第二组模拟记录  ' })
      current.revision++
      publish()
    }, () => {
      checkReasons('E4', '缺少第二组模拟记录', ['C1', 'V1'], '条目同步完成')
      assert(find('.inspect [data-do=locked]').disabled, 'locked launch')
    }, prefix + '-combined'),
    step('P2-2 mixed hold with no note and one remaining task', () => {
      row('E4').note = null
      row('C1').state = 'done'
      current.revision++
      publish()
    }, () => {
      checkReasons('E4', '未记录原因', ['V1'], '条目同步完成')
      assert(!find('.inspect .warn').textContent.includes('C1'), 'accepted task still listed')
    }, prefix + '-combined-empty'),
    step('P2-2 only the host updates blocked state', () => {
      row('V1').state = 'done'
      current.revision++
      publish()
    }, () => {
      checkReasons('E4', '未记录原因', null, '条目同步完成')
      assert(!find('.inspect .warn') && calls.length === 2, 'unrequested release')
    }, prefix + '-still-held'),
    step('P2-2 a recorded reason also survives upstream acceptance', () => {
      row('E4').note = '缺少第二组模拟记录'
      current.revision++
      publish()
    }, () => checkReasons('E4', '缺少第二组模拟记录', null, '条目同步完成')),
    step('P2-2 host ready received, no automatic launch', () => {
      Object.assign(row('E4'), { state: 'ready', note: '已放行' })
      row('E4').seq++
      current.revision++
      publish()
    }, () => {
      assert(!find('.inspect .block-note') && find('.inspect [data-do="start:E4"]') && calls.length === 2, 'release not applied')
    }),
    step('P2-2 only a missing dependency, no invented hold', () => {
      row('C1').state = 'verified'
      row('E4').note = ''
      current.revision++
      publish()
    }, () => checkReasons('E4', null, ['C1'], '条目同步完成')),
    step('P2-2 temporary ledger gate, no invented Lead release', () => {
      Object.assign(row('E4'), { state: 'blocked', gateReturn: 'ready' })
      current.revision++
      publish()
    }, () => checkReasons('E4', '未记录原因', ['C1'], '条目同步完成')),
    step('P2-2 gate awaits ledger sync after acceptance', () => {
      row('C1').state = 'done'
      current.revision++
      publish()
    }, () => {
      assert(find('.inspect .block-note').textContent.includes('上游已验收，当前仍受阻') && !find('.inspect').textContent.includes('Lead 放行'), 'false manual hold')
      assert(find('.inspect [data-do=locked]').disabled && calls.length === 2, 'client released a gate')
    }),
  ]
}

function damaged(prefix) {
  const cases = [
    ['event null', 'current.events=[null]'],
    ['event scalar', 'current.events=[false]'],
    ['event array', 'current.events=[[]]'],
    ['event incomplete', 'current.events=[{task:"C1",role:"Lead"}]'],
    ['event type', 'current.events=[{task:"C1",role:17,note:{}}]'],
    ['board title', 'current.title=null'],
    ['stage title', 'current.stages[0].title={}'],
    ['story title', 'current.stories[0].title=false'],
    ['task title', 'delete current.tasks[0].title'],
    ['accept object', 'row("C1").accept={text:"bad"}'],
    ['summary array', 'current.summary=["bad"]'],
    ['summary object', 'current.summary={}'],
    ['native array', 'row("C1").native=[]'],
    ['native scalar', 'row("C1").native=1'],
    ['native null', 'row("C1").native=null'],
    ['native without number', 'delete row("C1").native.number'],
    ['native nonnumeric number', 'row("C1").native.number="bad"'],
    ['native number zero', 'row("C1").native.number=0'],
    ['native version', 'row("C1").native.version={}'],
    ['native status', 'row("C1").native.status={}'],
    ['JSON parse error', 'window.raw="{"'],
  ]
  return [
    step('P3-1 invalid first load', null, () => broken(), prefix + '-invalid'),
    step('P3-1 recover from invalid first load', () => {
      current.events = [{ task: 'C1', role: 'Lead', note: '正常记录' }]
      current.title = '路口标识演示'
      publish()
    }, () => {
      restored()
      assert(find('.inspect').textContent.includes('正常记录'), 'event lost')
    }),
    ...cases.flatMap(([label, mutation], index) => [
      { label: 'P3-1 reject ' + label, js: 'window.good = structuredClone(current); ' + mutation + ';publish()', verify: 'broken()' },
      { label: 'P3-1 restore after ' + label, js: 'window.raw=null;current=good;row("C1").title="恢复 '+index+'";publish()', verify: 'restored()' },
    ]),
  ]
}

// Exercise actual hit testing when the rail is accessible. Also dispatch its click
// when the compact sheet covers it or the conflict guard has hidden the graph.
function stageAttempts(prefix, title, version, sent) {
  return [
    ['card', 'if(innerWidth>880 && find(".stage-rail").offsetHeight) action("stage:2"); else find(\'[data-do="stage:2"]\').click()'],
    ['select', 'selectStage(3)'],
  ].map(([entry, attempt]) => ({
    label: 'P3-4 stage ' + entry + ' during edit v' + version,
    shot: sent ? undefined : prefix + '-keep-' + entry,
    js: 'find("#message").textContent="";' + attempt,
    verify: `checkDraft('C1', ${version}, '${title}')
      assert(find('#stage').value === '-1' && find('[data-do="stage:-1"]').getAttribute('aria-pressed') === 'true', 'stage changed')
      assert(find('#message').textContent.includes('先保存或取消') && calls.length === ${sent}, 'silent navigation')
      if (innerWidth <= 880) {
        const message = find('#message')
        assert(+getComputedStyle(message).zIndex > +getComputedStyle(find('#sheet')).zIndex, 'draft warning obscured')
        assert(message.getBoundingClientRect().bottom <= find('#sheet .actions').getBoundingClientRect().top, 'warning overlaps buttons')
      }
      if (${sent}) assert(find('#edit-status').textContent.includes('另一端'), 'conflict lost')`,
  }))
}

function textSafety(prefix) {
  return [
    step('P3-2 ordinary note and escaped text', () => {
      const mark = '<b data-probe>标牌 & "A"</b>'
      Object.assign(row('C1'), { note: '普通说明 ' + mark, controlNote: '仅回执 ' + mark,
        title: '" data-probe="属性 ' + mark, accept: '验收 </textarea>' + mark })
      current.summary = '摘要 ' + mark
      current.revision++
      publish()
    }, () => {
      assert(!find('[data-probe]') && find('.caption').textContent === current.summary, 'summary escaping')
      assert(find('[data-node=C1] .title').textContent === row('C1').title, 'title escaping')
      assert(find('[data-node=C1] .task-note')?.textContent === '说明 · ' + row('C1').note, 'ordinary card note missing')
    }),
    step('P3-2 check detail as literal text', () => tap('[data-node=C1]'), () => {
      const t = row('C1')
      assert(find('.inspect .task-note')?.textContent === '说明 · ' + t.note, 'ordinary detail note missing')
      assert(find('.inspect .recent').textContent === '最近操作 · ' + t.controlNote, 'receipt escaping')
      assert(find('.inspect .tasktext').textContent === t.accept && !find('[data-probe]'), 'accept escaping')
    }, prefix + '-plain'),
    step('P3-2 quoted attribute and textarea boundaries', () => action('edit'), () => {
      assert(find('#name').value === row('C1').title && find('#accept').value === row('C1').accept, 'field escaping')
      assert(!find('[data-probe]') && !calls.length, 'generated markup')
    }),
    step('P3-2 escaped block reason appears only once', () => {
      action('discard')
      row('C1').state = 'blocked'
      current.revision++
      publish()
    }, () => {
      for (const el of [find('[data-node=C1]'), find('.inspect')]) {
        assert(el.querySelector('.block-note').textContent.includes(row('C1').note), 'lost literal reason')
        assert(!el.querySelector('.task-note') && !find('[data-probe]'), 'duplicated or parsed as markup')
      }
    }),
    step('P2-1 confirmed manual event without current note', () => {
      current.events = [{task:'C1', role:'Engineering', action:'block', state:'blocked', seq:2, note:'历史记录'}]
      delete row('C1').note
      current.revision++
      publish()
    }, () => {
      for (const el of all('[data-node=C1] .block-note, .inspect .block-note'))
        assert(el.textContent.includes('未记录原因，手动阻塞需填写说明'), 'missing manual explanation')
      assert(all('[data-node=C1] .block-note, .inspect .block-note').length === 2 && !calls.length, 'missing reasons')
    }),
  ]
}

// Compare both surfaces against the captured control.py / progress.py transitions.
// The snapshots contain only the board. The host configuration stays private.
function recorded(prefix, snapshots) {
  function verifyRecord(unmet, manual) {
    const t = row('T')
    const blocked = t.state === 'blocked'
    for (const root of [find('[data-node=T]'), find('.inspect')]) {
      const text = root.textContent
      assert(root.querySelector('.status.' + t.state), 'host state ' + t.state)
      assert(!/Lead 放行|自动放行|显式阻塞/.test(text), 'inferred release')
      const reason = root.querySelector(blocked ? '.block-note' : '.task-note')
      if (blocked || t.note) assert(reason?.textContent.includes(t.note || '未记录原因'), 'missing reason')
      if (t.note) assert(text.split(t.note).length === 2, 'note not shown exactly once')
      assert(text.includes('手动阻塞') === manual, 'wrong source of block')
      assert(text.includes('同步可能解除阻塞') === Boolean(manual && t.gateReturn), 'residual gate warning')
      if (blocked && t.needs.length) assert(text.includes('上游已验收，当前仍受阻') === !unmet.length, 'premature release')
      const lines = root.querySelectorAll('.block-note, .warn')
      assert(lines.length === Number(blocked) + Number(!!unmet.length), 'wrong number of reasons')
      if (unmet.length) {
        const last = lines[lines.length - 1]
        const keys = last.matches('.warn')
          ? [...last.querySelectorAll('[data-do]')].map(b => b.dataset.do.split(':')[1])
          : last.textContent.split(' · ')[1].split('、')
        assert(keys.join() === unmet.join(), 'wrong upstream list ' + keys)
      }
      const recent = root.querySelector('.recent')?.textContent
      assert(recent === (t.controlNote ? '最近操作 · ' + t.controlNote : undefined), 'receipt')
      if (recent) assert(text.split(t.controlNote).length === 2 && !reason?.textContent.includes(t.controlNote), 'duplicate or misplaced receipt')
    }
    assert(!calls.length && (blocked ? find('.inspect [data-do=locked]')?.disabled : find('.inspect [data-do="start:T"]')), 'launch gate')
  }
  const shots = ['manual-residual-waits', 'existing-backend-clears-manual', 'dependency-before-sync', 'review-gate', 'invalidate']
  return snapshots.map(({label, doc, unmet, manual}, i) => ({
    label: 'P2 ledger ' + label,
    js: i ? 'current=' + JSON.stringify(doc) + ';publish()' : 'tap("[data-node=T]")',
    verify: '(' + verifyRecord.toString() + ')(' + JSON.stringify(unmet) + ',' + manual + ')',
    shot: shots.includes(label) ? prefix + '-' + label : undefined,
  }))
}

function drafts(prefix) {
  return [
    step('P3-2 enter draft, edit all fields', () => {
      tap('[data-node=C1]')
      newDraft('保存同版草稿')
      window.good = structuredClone(current)
    }, () => checkDraft('C1', 2, '保存同版草稿')),
    ...stageAttempts(prefix, '保存同版草稿', 2, 0),
    step('P3-2 bad format locks writes and keeps the form', () => {
      current.events = [null]
      publish()
    }, () => {
      checkDraft('C1', 2, '保存同版草稿')
      assert(find('#edit-status').textContent.includes('草稿') && find('[data-do=save]').disabled, 'draft not locked')
      assert(!find('.task-panel').getBoundingClientRect().height && !calls.length, 'stale graph visible')
    }, prefix + '-protected'),
    step('P3-2 parse error still cannot write', () => {
      find('[data-do=save]').click()
      window.raw = '{'
      publish()
    }, () => {
      checkDraft('C1', 2, '保存同版草稿')
      assert(find('[data-do=save]').disabled && !calls.length, 'wrote despite corruption')
    }),
    step('P3-2 recovery in read-only mode cannot write', () => {
      window.raw = null
      current = structuredClone(good)
      window.allowed = false
      publish()
    }, () => {
      checkDraft('C1', 2, '保存同版草稿')
      assert(find('[data-do=save]').disabled && find('#edit-status').textContent.includes('只读'), 'read-only save enabled')
      find('[data-do=save]').click()
      assert(!calls.length, 'read-only request')
    }),
    step('P3-2 restore the same revision and sequence', () => {
      window.allowed = true
      window.raw = null
      current = structuredClone(good)
      publish()
    }, () => {
      checkDraft('C1', 2, '保存同版草稿')
      assert(find('#edit-status').hidden && !find('[data-do=save]').disabled && !calls.length, 'same version did not unlock')
    }),
    step('P3-2 same-version save still requires reassign confirmation', () => action('save'), () => {
      assert(!calls.length && find('dialog').open, 'confirmation skipped')
    }),
    step('P3-2 exact original seq and edited fields sent', () => action('reassign'), () => {
      const a = calls[0]
      assert(calls.length === 1 && a.op === 'edit' && a.seq === 2 && a.title === '保存同版草稿' &&
        a.owner === 'Research' && a.accept === '草稿验收标准' && a.needs.join() === 'S1' && a.confirmReassign, 'bad recovered edit')
    }),
    step('P3-2 graph corruption while editing', () => {
      newDraft('新版本冲突草稿')
      window.good = structuredClone(current)
      row('C1').needs = ['missing']
      current.revision++
      publish()
    }, () => {
      checkDraft('C1', 3, '新版本冲突草稿')
      assert(find('[data-do=save]').disabled && calls.length === 1, 'invalid graph not locked')
    }),
    step('P3-2 graph recovery at a newer task version', () => {
      current = structuredClone(good)
      row('C1').title = '另一端最新标题'
      row('C1').seq++
      current.revision++
      publish()
    }, () => {
      checkDraft('C1', 3, '新版本冲突草稿')
      assert(find('#edit-status').textContent.includes('另一端') && calls.length === 1, 'silent rebase')
    }, prefix + '-conflict'),
    ...stageAttempts(prefix, '新版本冲突草稿', 3, 1),
    step('P3-2 late stale response must not displace newer revision', () => {
      current = structuredClone(good)
      publish()
    }, () => checkDraft('C1', 3, '新版本冲突草稿')),
    step('P3-2 reject stale save, keep all fields', () => action('save'), () => {
      checkDraft('C1', 3, '新版本冲突草稿')
      assert(find('#error').textContent.includes('另一端') && !find('dialog').open && calls.length === 1, 'stale save bypassed')
    }),
    step('P3-2 explicitly discard to reveal newest task', () => action('discard'), () => {
      assert(find('.inspect .big').textContent === '另一端最新标题' && calls.length === 1, 'newest version lost')
    }),
    step('P3-2 corrupted title during another edit', () => {
      newDraft('待取消草稿')
      row('C1').title = null
      current.revision += 2
      publish()
    }, () => {
      checkDraft('C1', 4, '待取消草稿')
      assert(find('[data-do=save]').disabled, 'draft not protected')
    }),
    step('P3-2 explicit cancellation while damaged shows no old graph', () => {
      action('discard')
    }, () => {
      assert(find('#device [role=alert]') && !find('[data-node]') && !find('.inspect') && calls.length === 1, 'stale graph after cancel')
    }),
  ]
}

module.exports = ({ add, fixture, ledger }) => {
  for (const [prefix, w, h, mode, mobile] of [
    ['wide', 1360, 900, 'light', false],
    ['narrow', 320, 700, 'dark', true],
  ]) {
    for (const [name, snapshots] of Object.entries(ledger)) {
      add(prefix + '-ledger-' + name, w, h, mode, mobile, recorded(prefix, snapshots), snapshots[0].doc)
    }
    const hold = fixture()
    const task = hold.tasks.find(t => t.key === 'E4')
    delete task.native
    delete task.note
    const bad = fixture()
    if (mobile) bad.title = {}
    else bad.events = [null]
    for (const [name, steps, doc] of [
      ['holds', holds(prefix), hold],
      ['damaged', damaged(prefix), bad],
      ['drafts', drafts(prefix), fixture()],
      ['text', textSafety(prefix), fixture()],
    ]) {
      add(prefix + '-' + name, w, h, mode, mobile, [
        step('Install browser assertions', install), ...steps,
      ], doc)
    }
  }
}
