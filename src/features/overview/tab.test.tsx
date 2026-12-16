// Adapted from Juanpe/orca-pit-wall @ 8609658bdecce832b95316d4756bf8a60584dd14 (MIT, licenses/pit-wall.txt)
import { assert, mockHost, mount, mountWorker, test } from 'orca/testing'
import type { FeatureHandle } from '../../contracts/feature'
import { classify, compare, pulls, summarize } from './model'
import { overviewFeature } from './worker'
import OverviewTab, { setupTab } from './tab'
import { scenarios } from './fixtures'

test('等你排在工作中與閒置前，摘要按 Agent 計數', () => {
  const rows = ['done', 'working', 'blocked', 'waiting'].map(state => ({
    title: state, state: classify(state), workspaceId: 'one', detail: ''
  })).sort(compare)
  assert.deepEqual(rows.map(r => r.state), ['waiting', 'waiting', 'working', 'idle'])
  assert.deepEqual(summarize(rows), { waiting: 2, working: 1, unread: 0 })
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
    assert.deepEqual(w.posts.map(p => p.payload), [{ waiting: 1, working: 0, unread: 0 }, { waiting: 0, working: 1, unread: 0 }])
  } finally { await w.deactivate() }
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
    assert.ok(v.find({ text: 'PR 清單不完整' }))
    assert.equal(v.find({ text: '沒有待處理的 PR' }), null)
    list = pulls([], { worktrees: [] })
    await v.press({ label: '重新整理總覽' })
    assert.equal(v.find({ text: 'PR 清單不完整' }), null)
    assert.ok(v.find({ text: '沒有待處理的 PR' }))
    assert.deepEqual(v.errors, [])
  } finally { await v.unmount() }
})
