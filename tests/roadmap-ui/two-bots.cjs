'use strict'

// Synthetic snapshots only. Both hosts use the same renderer, including manual
// collaboration. Change just the roster to exercise a migration with a live tab.
module.exports = function ({ add, fixture }) {
  const step = (label, js, verify, shot) => ({ label, js, verify, shot })
  const board = fixture()
  board.twoBots = board.collaborationEnabled = true
  board.leadProvider = 'codex'
  board.engineeringProvider = 'codex'
  for (const t of board.tasks) {
    if (!t.native) continue
    t.native.role = t.owner === 'Engineering' ? 'Engineering' : 'Lead'
    if (t.key === 'W1') Object.assign(t.native, { archived: true, role: 'Research', status: 'done' })
    if (t.key === 'W4') t.collaboration = { mode: 'review', status: 'sent' }
    if (t.key === 'E1') Object.assign(t, { note:'同版核验通过', version:'a'.repeat(64) })
  }
  board.events.push({role:'Reviewer',action:'pass',task:'W1',note:'核对观察说明'})
  board.events.push({role:'Reviewer',action:'pass',task:'E1',note:'同版核验通过',version:'a'.repeat(64),reviewMode:'review',
    collaborator:'Research Collaborator',registeredBy:'Lead',reviewedBy:'claude'})
  const close = 'if(innerWidth<=880) action("close");'
  for (const [name,w,h,dark] of [['wide',1230,940,false],['phone',390,844,true],['small',320,640,false]]) {
    const id='two-'+name
    add(id,w,h,dark?'dark':'light',w<880,[
      step('only two persistent roles', '', 'assert(all(".team span").length===2 && find(".team").textContent.includes("Research Lead · Codex") && find(".team").textContent.includes("Engineering · Codex") && find(".worker-policy").textContent.includes("Claude") && find(".worker-policy").textContent.includes("Research Collaborator"),"team")', id+'-overview'),
      step('submitted review is already pending','tap("[data-node=W4]")','assert(find(".inspect [data-do^=collaborate]").disabled && find(".inspect .collab-row").textContent.includes("Research Collaborator") && find(".inspect .collab-row").textContent.includes("独立审阅") && !calls.length,"auto review")'),
      step('manual retry for blocked review','row("W4").collaboration.status="blocked";publish()','assert(!find(".inspect [data-do^=collaborate]").disabled,"retry")'),
      step('retry preselects review','action("collaborate:W4",".inspect")','assert(find("dialog input:checked").value==="review" && find("dialog").textContent.includes("独立审阅 · 正式") && !calls.length,"review mode")'),
      step('new receipts preserve actual peer','action("dismiss","dialog");'+close+'tap("[data-node=E1]")','assert(find(".inspect").textContent.includes("Research Collaborator · 独立审阅 · Claude") && !find(".inspect").textContent.includes("Reviewer"),"actual review provider")'),
      step('classic history keeps old and new roles',close+'action("classic")','assert(find("#app").textContent.includes("Research Collaborator · 独立审阅 · Claude") && find("#app").textContent.includes("Reviewer"), "classic")'),
      step('back to task controls','action("return")'),
      step('archived item keeps original history', 'tap("[data-node=W1]")', 'assert(find(".inspect [data-do=locked]").disabled && find(".inspect [data-do=edit]").disabled && find(".inspect").textContent.includes("Reviewer · 核对观察说明") && find(".inspect").textContent.includes("已归档 · 只读"),"archive")', id+'-archived'),
      step('archived item details', 'action("item:W1",".inspect")', 'assert(find("dialog").textContent.includes("已归档") && !find("dialog").textContent.includes("原生条目同步"),"archive info")'),
      step('collaboration stays available', 'action("dismiss","dialog"); action("collaborate:W1",".inspect")', 'assert(all("dialog input").map(i=>i.value).sort().join("|")==="cross-validate|debate|discuss|review" && find("dialog input:checked").value==="discuss" && ["Research Collaborator","优先续接","实际作者","参与设计","盲审"].every(x=>find("dialog").textContent.includes(x)) && !find("dialog").textContent.includes("新会话核证") && !calls.length,"same topic policy")',id+'-review'),
      step('no auto-send on review selection', 'tap("dialog input[value=review]")', 'assert(!calls.length,"should not auto-send")'),
      step('review an archived task', 'action("send-collab:W1","dialog")','assert(calls.length===1 && calls[0].mode==="review" && calls[0].op==="collaborate" && calls[0].confirmed && row("W1").native.archived && find(".inspect [data-do=edit]").disabled,"archive collaboration")'),
      step('native Lead maps to Research Lead',close+'tap("[data-node=S2]")','assert(find(".inspect").textContent.includes("Research Lead · 原生条目") && !find(".inspect").textContent.includes("Research · 原生条目"),"lead owner")'),
      step('visualization via Claude regardless of original owner',close+'tap("[data-node=V1]")','assert(find(".inspect").textContent.includes("Engineering") && find(".inspect").textContent.includes("默认 WorkerClaude"),"visualization")',id+'-figure'),
      step('launch preview uses correct provider', 'action("start:V1",".inspect")','assert(find("dialog").textContent.includes("默认 WorkerClaude") && calls.length===1,"launch preview")'),
      step('in-flight change to archived state', 'row("V1").native.archived=true; publish()'),
      step('reject stale launch', 'action("launch:V1","dialog")','assert(calls.length===1 && find(".inspect [data-do=locked]").disabled && !find(".inspect [data-do^=start]"),"stale launch")'),
      step('writing defaults to Claude',close+'tap("[data-node=W2]")','assert(find(".inspect").textContent.includes("默认 WorkerClaude"),"writing")'),
      step('bind confirmation uses visible owner', 'action("bind:W2",".inspect")','assert(find("dialog").textContent.includes("在 Research Lead 的 Items") && calls.length===1,"bind")'),
      step('reassignment labels use two roles','action("dismiss","dialog");'+close+'tap("[data-node=C1]");action("edit")','assert(all("#owner option").map(e=>e.textContent).join("|")==="Research Lead · Codex|Engineering · Codex","options")'),
      step('reassign keeps wire value','input("#owner","Research");action("save")','assert(find("dialog").textContent.includes("改派给 Research Lead") && !find("dialog").textContent.includes("（Research）") && find("#owner").value==="Research","reassign")'),
      step('roster change without revision bump','action("dismiss","dialog");action("discard");current.twoBots=false;publish()','assert(find(".team span:nth-child(3)") && !find(".worker-policy") && find(".inspect").textContent.includes("新开会话"),"legacy roster")'),
      step('collaboration offline does not drop identity','current.twoBots=true;current.collaborationEnabled=false;publish()','assert(all(".team span").length===2 && !find(".collab-row"),"offline")'),
      step('same revision provider change','current.collaborationEnabled=true;current.leadProvider="claude";publish()','assert(find(".team").textContent.includes("Research Lead · Claude") && find(".collab-row"),"provider")'),
      step('independent Engineering provider change','current.engineeringProvider="claude";publish()','assert(find(".team").textContent.includes("Engineering · Claude"),"engineering provider")'),
      step('missing provider uses Home label','delete current.engineeringProvider;publish()','assert(find(".team").textContent.includes("Engineering · 跟随 Home"),"unknown provider")'),
      step('show defaults separately from last Home','current.engineeringProvider="claude";current.leadProvider="codex";current.leadDefaultProvider="claude";current.engineeringDefaultProvider="codex";publish()','assert(find(".team").textContent.includes("Research Lead · 默认 Claude") && find(".team").textContent.includes("Engineering · 默认 Codex") && find(".inspect .roles").textContent.includes("最近会话 Claude"),"defaults")',id+'-defaults'),
      step('review does not infer authorship from Lead','action("collaborate:C1",".inspect")','assert(find("dialog").textContent.includes("最近会话 Codex") && find("dialog").textContent.includes("独立审阅 · 预审") && find("dialog").textContent.includes("实际作者"),"provider context")',id+'-modes'),
      step('default changed while dialog is open','current.leadDefaultProvider="codex";publish()'),
      step('old Lead default refused','action("send-collab:C1","dialog")','assert(calls.length===1 && !find("dialog").open && find(".team").textContent.includes("Research Lead · 默认 Codex"),"default race")'),
      step('collaboration paused while roster changes','action("collaborate:C1",".inspect");current.twoBots=false;publish()'),
      step('old dialog refused', 'action("send-collab:C1","dialog")','assert(calls.length===1 && !find("dialog").open,"race")'),
      step('legacy without collaboration','current.collaborationEnabled=false;publish()','assert(!find(".team") && !find(".collab-row") && !find(".worker-policy"),"no collaboration")'),
    ],board)
  }
}
