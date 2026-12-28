'use strict'

// A synthetic wayfinding study. No files, host identities or external resources.
module.exports = function example() {
  const stages = ['定义问题', '设计标识', '路线测试', '整理结果'].map(title => ({ title, goal: '核对本阶段的记录与验收条件。' }))
  const stories = [
    [0, '哪些路口容易走错？'],
    [0, '如何记录方向选择？'],
    [1, '形状能区分方向吗？', 'Q1', 'Q2'],
    [1, '文字提示应放在哪里？', 'Q1'],
    [2, '哪套标识的误读更少？', 'Q2', 'Q3', 'Q4'],
    [3, '能否给出布置建议？', 'Q5'],
  ].map(([stage, title, ...prev], i) => ({
    stage, title, prev, key: 'Q' + (i + 1), loc: '§' + (i + 1), goal: '比较合成路线上的选择记录。',
  }))
  const tasks = [
    ['S1', '整理路口分类', ['Q1', 'Q3'], 'done'],
    ['W1', '编写观察说明', ['Q1'], 'done'],
    ['C1', '生成路线样本', ['Q2'], 'ready'],
    ['E1', '检查计分规则', ['Q2'], 'verified'],
    ['V1', '绘制方向图标', ['Q3'], 'ready', 'S1'],
    ['C2', '排版文字提示', ['Q4'], 'ready', 'C1'],
    ['V2', '制作两种尺寸', ['Q4'], 'done'],
    ['S2', '归纳图标用法', ['Q3'], 'wait'],
    ['E2', '对比路线误读率', ['Q5'], 'ready', 'V1', 'C2'],
    ['E3', '复核方向选择', ['Q5'], 'doing'],
    ['E4', '整理异常记录', ['Q5'], 'blocked'],
    ['C3', '检查数据列名', ['Q5'], 'changes'],
    ['W2', '写出建议初稿', ['Q6'], 'ready'],
    ['W3', '补充限制条件', ['Q6'], 'later'],
    ['V3', '绘制路线总览', ['Q6'], 'done'],
    ['W4', '核对图表编号', ['Q6'], 'review'],
  ].map(([key, title, refs, state, ...needs], i) => ({
    key, title, refs, state, needs, seq: i,
    owner: /^[CEV]/.test(key) ? 'Engineering' : 'Research',
    kind: { S: 'Survey', C: 'Coding', E: 'Experiments', V: 'Visualization', W: 'Writing' }[key[0]],
    note: key === 'E4' ? '缺少第二组模拟记录' : '',
    accept: '核对合成样例，记录结果与差异。', evidence: '', version: '',
    ...(key === 'E3' ? { run: { id: 'mock-run', state: 'running' } } : {}),
    ...(key === 'W2' ? {} : { native: { number: 101 + i, status: 'planned', version: 1 } }),
  }))
  return {
    title: '路口标识研究', lang: 'zh', current: 1, project: '1234567890', schema: 1,
    revision: 8, stages, stories, tasks, events: [], summary: '使用虚构路线和标识的离线示例。',
  }
}
