// Adapted from Juanpe/orca-pit-wall @ 8609658bdecce832b95316d4756bf8a60584dd14 (MIT, licenses/pit-wall.txt)
import { assert, mockHost, mount, mountWorker, test } from 'orca/testing'
import type { FeatureHandle } from '../../contracts/feature'
import { classify, cleanTaskTitle, compare, pulls, summarize } from './model'
import { overviewFeature } from './worker'
import OverviewTab, { setupTab } from './tab'
import { scenarios } from './fixtures'

test('等你排在工作中與閒置前，摘要按 Agent 計數', () => {
  const rows = ['done', 'working', 'blocked', 'waiting', 'idle'].map(state => ({
    title: state, state: classify(state, state === 'done'), workspaceId: 'one', detail: ''
  })).sort(compare)
  assert.deepEqual(rows.map(r => r.state), ['waiting', 'waiting', 'unread', 'working', 'idle'])
  assert.deepEqual(summarize(rows), { waiting: 2, working: 1, unread: 1 })
})

test('清理交辦標記與固定前綴，並縮短任務標題', () => {
  assert.equal(cleanTaskTitle('【子代理】你是執行者：只做交辦的任務。\n改善排版'), '改善排版')
  assert.equal(cleanTaskTitle('【子代理】'), '')
  assert.equal(cleanTaskTitle('【待辦】' + '測'.repeat(41)), '測'.repeat(39) + '…')
  assert.equal(classify('done', false), 'idle')
})

test('PR 依 identity 或工作區配對，失敗置頂並排除已合併', () => {
  const spaces = ['a', 'identity:b', 'c'].map(workspaceId => ({ workspaceId, title: '', state: classify(), detail: '' }))
  const list = pulls(spaces, { truncated: true, worktrees: [
    { worktreeId: 'a', linkedPR: { number: 1, checksStatus: 'pending' } },
    { worktreeId: 'B', identity: { key: 'b' }, linkedPR: { number: 2, checksStatus: 'failure' } },
    { worktreeId: 'c', linkedPR: { number: 3, state: 'merged' } }
  ] })
  assert.equal(list.truncated, true)
  assert.deepEqual(list.rows.map(p => p.workspaceId), ['identity:b', 'a'])
})

test('摘要只有在計數變動時才送出', async () => {
  let handle: FeatureHandle
  const host = mockHost({ results: {
    'workspace.list': { workspaces: [{ id: 'one', name: '測試', kind: 'worktree', path: '/w/one', branch: 'main', hostId: 'local' }], truncated: false },
    'agents.list': { agents: [{ state: 'waiting', terminalId: null, title: '測試', agent: 'codex', stateStartedAt: 1 }] }
  } })
  const w = await mountWorker({
    default: async orca => { handle = await overviewFeature.start(orca) },
    deactivate: () => handle.dispose()
  }, { host })
  try {
    assert.deepEqual(await w.request('overview.summary'), { waiting: 1, working: 0, unread: 0 })
    await w.request('overview.summary')
    host.respond('agents.list', { agents: [{ state: 'working', terminalId: null, title: '測試', agent: 'codex', stateStartedAt: 1 }] })
    await w.request('overview.summary')
    host.respond('agents.list', { agents: [{ state: 'done', terminalId: null, title: '測試', agent: 'codex', stateStartedAt: 2 }] })
    const workspace = { id: 'one', name: '測試', kind: 'worktree', path: '/w/one', branch: 'main', hostId: 'local' } as const
    host.respond('workspace.list', { workspaces: [{ ...workspace, status: {
      state: 'done', unread: true, terminalCount: 1, lastActivityAt: 2
    } }], truncated: false })
    assert.deepEqual(await w.request('overview.summary'), { waiting: 0, working: 0, unread: 1 })
    const board = await w.request('overview.board')
    assert.equal(board.agents[0].state, 'unread')
    assert.equal(board.spaces[0].state, 'unread')
    host.respond('workspace.list', { workspaces: [{ ...workspace, status: {
      state: 'done', unread: false, terminalCount: 1, lastActivityAt: 2
    } }], truncated: false })
    await w.request('overview.summary')
    assert.deepEqual(w.posts.map(p => p.payload), [
      { waiting: 1, working: 0, unread: 0 }, { waiting: 0, working: 1, unread: 0 },
      { waiting: 0, working: 0, unread: 1 }, { waiting: 0, working: 0, unread: 0 }
    ])
  } finally { await w.deactivate() }
})

test('工作區優先顯示等你，只有閒置才帶入 Agent 的完成未讀或工作中', async () => {
  const workspace = { id: 'one', name: '測試', kind: 'worktree', path: '/w/one', branch: 'main', hostId: 'local' } as const
  const cases = [
    { workspaceState: 'done', agentStates: ['done', 'working', 'blocked'], expected: 'waiting' },
    { workspaceState: 'done', agentStates: ['working'], expected: 'unread' },
    { workspaceState: 'working', agentStates: ['done'], expected: 'working' },
    { workspaceState: 'inactive', agentStates: ['working', 'done'], expected: 'unread' },
    { workspaceState: 'inactive', agentStates: ['done', 'working'], expected: 'unread' },
    { workspaceState: 'inactive', agentStates: ['working'], expected: 'working' }
  ] as const
  let handle: FeatureHandle
  const host = mockHost()
  const worker = await mountWorker({
    default: async orca => { handle = await overviewFeature.start(orca) },
    deactivate: () => handle.dispose()
  }, { host })
  try {
    for (const { workspaceState, agentStates, expected } of cases) {
      host.respond('workspace.list', { workspaces: [{ ...workspace, status: {
        state: workspaceState, unread: true, terminalCount: agentStates.length, lastActivityAt: 1
      } }], truncated: false })
      host.respond('agents.list', { agents: agentStates.map(state => ({
        state, terminalId: null, title: '測試', agent: 'codex', stateStartedAt: 1
      })) })
      await worker.request('overview.summary')
      const board = await worker.request('overview.board')
      assert.equal(board.spaces[0].state, expected, `${workspaceState} / ${agentStates.join(', ')}`)
    }
  } finally { await worker.deactivate() }
})

test('總覽點擊 Agent 跳到終端', async () => {
  let opened: unknown
  const host = mockHost({ requests: {
    ...scenarios['overview-waiting'].requests,
    'overview.open': input => { opened = input; return true }
  } })
  const v = await mount({ default: OverviewTab, setup: setupTab }, { host })
  try {
    assert.deepEqual(v.errors, [])
    assert.deepEqual(v.warnings, [])
    assert.match(JSON.stringify(v.tree()), /PR 清單不完整/)
    assert.match(JSON.stringify(v.tree()), /檢查失敗/)
    await v.press(v.findAll({ type: 'ListItem' })[0])
    assert.deepEqual(opened, { workspaceId: 'one', terminalId: 'term' })
  } finally { await v.unmount() }
})

test('面板隱藏時不請求清單', async () => {
  let reads = 0
  const requests = scenarios['overview-waiting'].requests
  const host = mockHost({ requests: {
    ...requests, 'overview.board': () => { reads++; return requests['overview.board'] }
  } })
  const v = await mount({ default: OverviewTab, setup: setupTab }, { host, visible: false })
  try {
    await v.post('overview.changed', null)
    assert.equal(reads, 0)
    await v.setVisible(true)
    await v.post('overview.changed', null)
    assert.equal(reads, 1)
  } finally { await v.unmount() }
})

test('PR 清單被截斷且無匹配時，完整刷新後才顯示空清單', async () => {
  let list = pulls([], { worktrees: [], truncated: true })
  const host = mockHost({ requests: {
    ...scenarios['overview-waiting'].requests,
    'overview.prs': () => list
  } })
  const v = await mount({ default: OverviewTab, setup: setupTab }, { host })
  try {
    const description = () => v.find({ type: 'Collapsible', label: '待處理 PR' })?.props.description
    assert.equal(description(), 'PR 清單不完整')
    list = pulls([], { worktrees: [] })
    await v.press({ label: '重新整理總覽' })
    assert.equal(description(), '沒有待處理的 PR')
    assert.deepEqual(v.errors, [])
  } finally { await v.unmount() }
})


test('預設隱藏閒置，切換同時套用兩張清單並跨掛載保存', async () => {
  const requests = scenarios['overview-waiting'].requests
  const panelModule = { default: OverviewTab, setup: setupTab }
  const panel = await mount(panelModule, { host: mockHost({ requests }) })
  let persisted
  try {
    await panel.toggle({ type: 'Collapsible', label: '工作區' })
    const idleRows = () => panel.findAll({ type: 'ListItem' }).filter(node => node.props.title === '文件 / 閒置範例')
    assert.equal(idleRows().length, 0)
    assert.ok(panel.find({ text: '已隱藏 Agent：1 個閒置' }))
    assert.ok(!panel.find({ text: '已隱藏 Agent：2 個閒置' }))
    await panel.toggle({ label: '閒置' })
    assert.equal(idleRows().length, 2)
    assert.ok(!panel.find({ text: '已隱藏 Agent：1 個閒置' }))
    for (const label of ['等你', '工作中', '完成未讀', '閒置']) await panel.toggle({ label })
    assert.ok(panel.find({ type: 'EmptyState' }))
    await panel.toggle({ label: '閒置' })
    persisted = panel.persisted
  } finally { await panel.unmount() }
  const reopened = await mount(panelModule, { host: mockHost({ requests }), persisted })
  try {
    const titles = reopened.findAll({ type: 'ListItem' }).map(node => node.props.title)
    assert.ok(titles.includes('文件 / 閒置範例'))
    assert.ok(!titles.includes('商店 / 結帳流程'))
  } finally { await reopened.unmount() }
})
