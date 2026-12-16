// Adapted from Juanpe/orca-pit-wall @ 8609658bdecce832b95316d4756bf8a60584dd14 (MIT, licenses/pit-wall.txt)
import { assert, mockHost, mount, mountWorker, test } from 'orca/testing'
import type { FeatureHandle } from '../../contracts/feature'
import { classify, cleanTaskTitle, compare, pulls, summarize } from './model'
import { createOverviewFeature } from './worker'
import { matchSites, siteSampler } from './servers'
import OverviewTab, { setupTab } from './tab'
import { scenarios } from './fixtures'

const overviewFeature = createOverviewFeature(() => async () => [])

test('等你排在工作中與閒置前，摘要按 Agent 計數', () => {
  const rows = ['done', 'working', 'blocked', 'waiting', 'idle'].map(state => ({
    title: state, state: classify(state, state === 'done'), workspaceId: 'one', detail: ''
  })).sort(compare)
  assert.deepEqual(rows.map(r => r.state), ['waiting', 'waiting', 'unread', 'working', 'idle'])
  assert.deepEqual(summarize(rows, []), { waiting: 2, working: 1, unread: 1, sites: 0 })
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
    assert.deepEqual(await w.request('overview.summary'), { waiting: 1, working: 0, unread: 0, sites: 0 })
    await w.request('overview.summary')
    host.respond('agents.list', { agents: [{ state: 'working', terminalId: null, title: '測試', agent: 'codex', stateStartedAt: 1 }] })
    await w.request('overview.summary')
    host.respond('agents.list', { agents: [{ state: 'done', terminalId: null, title: '測試', agent: 'codex', stateStartedAt: 2 }] })
    const workspace = { id: 'one', name: '測試', kind: 'worktree', path: '/w/one', branch: 'main', hostId: 'local' } as const
    host.respond('workspace.list', { workspaces: [{ ...workspace, status: {
      state: 'done', unread: true, terminalCount: 1, lastActivityAt: 2
    } }], truncated: false })
    assert.deepEqual(await w.request('overview.summary'), { waiting: 0, working: 0, unread: 1, sites: 0 })
    const board = await w.request('overview.board')
    assert.equal(board.agents[0].state, 'unread')
    assert.equal(board.spaces[0].state, 'unread')
    host.respond('workspace.list', { workspaces: [{ ...workspace, status: {
      state: 'done', unread: false, terminalCount: 1, lastActivityAt: 2
    } }], truncated: false })
    await w.request('overview.summary')
    assert.deepEqual(w.posts.map(p => p.payload), [
      { waiting: 1, working: 0, unread: 0, sites: 0 }, { waiting: 0, working: 1, unread: 0, sites: 0 },
      { waiting: 0, working: 0, unread: 1, sites: 0 }, { waiting: 0, working: 0, unread: 0, sites: 0 }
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
    const rows = v.findAll({ type: 'ListItem' })
    assert.deepEqual(rows.map(row => row.props.icon), ['bell', 'check', 'activity', 'globe'])
    assert.deepEqual(rows.map(row => row.props.description ?? null), ['Codex · 確認付款方式', null, null, null])
    assert.equal(v.findAll({ type: 'Checkbox' }).length, 0)
    assert.equal(v.findAll({ type: 'Badge' }).length, 0)
    assert.equal(v.find({ type: 'Collapsible', label: 'PR 1' })?.props.description, '1 個檢查失敗')
    await v.press(rows[3])
    assert.deepEqual(opened, { workspaceId: 'two', terminalId: null })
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
    const description = () => v.findAll({ type: 'Text' }).find(node => node.text.includes('PR'))?.text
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
    await panel.toggle({ type: 'Collapsible', label: '工作區 3' })
    const idleRows = () => panel.findAll({ type: 'ListItem' }).filter(node => node.props.title === '文件 / 閒置範例')
    assert.equal(idleRows().length, 0)
    assert.ok(panel.find({ text: '隱藏 1 個閒置' }))
    assert.ok(!panel.find({ text: '隱藏 2 個閒置' }))
    await panel.press({ label: '篩選狀態' })
    await panel.toggle({ label: '閒置' })
    assert.equal(idleRows().length, 2)
    assert.ok(!panel.find({ text: '隱藏 1 個閒置' }))
    for (const label of ['等你', 'Agent 工作中', '完成未讀', '網站運行中', '閒置']) await panel.toggle({ label })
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

test('網站只算本機最深工作區，去重並優先保留埠號，不傳命令或路徑', async () => {
  let calls = 0
  const sample = siteSampler(new AbortController().signal, async (file, args) => {
    calls++
    if (file === '/bin/ps') return ['npm run dev', 'node /secret/vite --token secret', 'next-server', 'vite', 'vitest']
      .map((command, i) => (i + 1) + ' 1 0:01 42 ' + command).join('\n')
    if (args.includes('-d')) return 'p1\nfcwd\nn/w/a/ui\np2\nn/w/a/ui\np3\nn/remote\np4\nn/wrong'
    return 'p2\nn[::1]:5173\np3\nn*:3000'
  })
  const servers = await sample()
  await sample()
  assert.equal(calls, 3)
  const sites = matchSites(['/w', '/w/a', '/remote'].map((path, i) => ({
    id: String(i), path, name: 'main', project: '商店', hostId: i === 2 ? 'ssh:test' : 'local'
  })), servers ?? [])
  assert.deepEqual(sites, [{ workspaceId: '1', state: 'site', command: 'vite', title: '商店 / main', port: 5173 }])
  const agents = ['idle', 'working'].map(state => ({ workspaceId: '1', title: '', state: classify(state), detail: '' }))
  assert.deepEqual([...agents, ...sites].sort(compare).map(r => r.state), ['working', 'site', 'idle'])
  assert.deepEqual(summarize(agents, sites), { waiting: 0, working: 1, unread: 0, sites: 1 })
})

test('無法讀取埠時保留短名稱，無法取樣時回報缺資料', async () => {
  const signal = new AbortController().signal
  const sample = siteSampler(signal, async (file, args) => {
    if (file === '/bin/ps') return '12 1 0:00 123 next-server'
    if (args.includes('-d')) return 'p12\nn/a'
    throw new Error()
  })
  assert.deepEqual(await sample(), [{ cwd: '/a', command: 'next' }])
  assert.equal(await siteSampler(signal, async () => { throw new Error() })(), null)
})

test('網站單獨變動與偵測失敗都更新標頭，Agent 清單不受影響', async () => {
  let handle: FeatureHandle
  let servers: { cwd: string; command: string }[] | null = []
  const feature = createOverviewFeature(() => async () => servers)
  const host = mockHost({ results: {
    'workspace.list': { workspaces: [{ id: 'one', name: '商店', kind: 'worktree', path: '/w', branch: 'main', hostId: 'local' }], truncated: false },
    'agents.list': { agents: [{ state: 'working', terminalId: null, title: '測試', agent: 'codex', stateStartedAt: 1 }] }
  } })
  const worker = await mountWorker({
    default: async orca => { handle = await feature.start(orca) },
    deactivate: () => handle.dispose()
  }, { host })
  try {
    const base = { waiting: 0, working: 1, unread: 0, sites: 0 }
    await worker.request('overview.summary')
    servers = [{ cwd: '/w', command: 'vite' }]
    await worker.request('overview.summary')
    servers = null
    await worker.request('overview.summary')
    const board = await worker.request('overview.board')
    assert.equal(board.sitesUnavailable, true)
    assert.equal(board.agents[0].state, 'working')
    servers = []
    await worker.request('overview.summary')
    assert.deepEqual(worker.posts.map(p => p.payload), [base, { ...base, sites: 1 }, { ...base, sitesUnavailable: true }, base])
  } finally { await worker.deactivate() }
})
