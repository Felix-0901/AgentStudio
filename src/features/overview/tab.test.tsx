// Adapted from Juanpe/orca-pit-wall @ 8609658bdecce832b95316d4756bf8a60584dd14 (MIT, licenses/pit-wall.txt)
import { assert, mockHost, mount, mountWorker, test } from 'orca/testing'
import type { FeatureHandle } from '../../contracts/feature'
import { classify, cleanTaskTitle, compare, isDispatched, pulls, summarize } from './model'
import { dispatchSampler, hostCounts, matchesDispatch } from './dispatched'
import { createOverviewFeature } from './worker'
import { matchBackground, run, elapsedSeconds, backgroundSampler } from './servers'
import OverviewTab, { setupTab } from './tab'
import { scenarios } from './fixtures'

const noDispatch = (signal: AbortSignal) => dispatchSampler(signal, async () => '{"ok":false}')
const overviewFeature = createOverviewFeature(() => async () => [], noDispatch)

test('等你排在工作中與閒置前，摘要按 Agent 計數', () => {
  const rows = ['done', 'working', 'blocked', 'waiting', 'idle'].map(state => ({
    title: state, state: classify(state, state === 'done'), workspaceId: 'one', detail: ''
  })).sort(compare)
  assert.deepEqual(rows.map(r => r.state), ['waiting', 'waiting', 'unread', 'working', 'idle'])
  assert.deepEqual(summarize(rows, []), { waiting: 2, working: 1, unread: 1, background: 0 })
})

test('派工辨識只接受開頭的中文標記或任意位置的英文派工句', () => {
  for (const title of ['  【子代理】排版', '\n你是執行者：測試', 'Orca. YOU ARE A dispatched Worker.']) {
    assert.equal(isDispatched(title), true)
  }
  for (const title of ['', '調整版面', '【其他標記】測試', '討論【子代理】和你是執行者']) {
    assert.equal(isDispatched(title), false)
  }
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
    assert.deepEqual(await w.request('overview.summary'), { waiting: 1, working: 0, unread: 0, background: 0 })
    assert.equal((await w.request('overview.board')).agents[0].dispatched, false)
    await w.request('overview.summary')
    host.respond('agents.list', { agents: [{ state: 'working', terminalId: null, title: '測試', agent: 'codex',
      stateStartedAt: 1, task: { title: '【子代理】修正排版' } }] })
    await w.request('overview.summary')
    const [working] = (await w.request('overview.board')).agents
    assert.equal(working.dispatched, true)
    assert.equal(working.taskTitle, '修正排版')
    host.respond('agents.list', { agents: [{ state: 'done', terminalId: null, title: 'You are a dispatched worker', agent: 'codex', stateStartedAt: 2 }] })
    const workspace = { id: 'one', name: '測試', kind: 'worktree', path: '/w/one', branch: 'main', hostId: 'local' } as const
    host.respond('workspace.list', { workspaces: [{ ...workspace, status: {
      state: 'done', unread: true, terminalCount: 1, lastActivityAt: 2
    } }], truncated: false })
    assert.deepEqual(await w.request('overview.summary'), { waiting: 0, working: 0, unread: 1, background: 0 })
    const board = await w.request('overview.board')
    assert.equal(board.agents[0].state, 'unread')
    assert.equal(board.agents[0].dispatched, true)
    assert.equal(board.spaces[0].state, 'unread')
    host.respond('workspace.list', { workspaces: [{ ...workspace, status: {
      state: 'done', unread: false, terminalCount: 1, lastActivityAt: 2
    } }], truncated: false })
    await w.request('overview.summary')
    assert.deepEqual(w.posts.map(p => p.payload), [
      { waiting: 1, working: 0, unread: 0, background: 0 }, { waiting: 0, working: 1, unread: 0, background: 0 },
      { waiting: 0, working: 0, unread: 1, background: 0 }, { waiting: 0, working: 0, unread: 0, background: 0 }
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
    assert.deepEqual(rows.map(row => row.props.icon), ['bell', 'check', 'bot', 'globe'])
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

test('派工篩選保留狀態圖示、跨掛載隱藏所有派工列並可重設', async () => {
  const requests = scenarios['overview-waiting'].requests
  const board = requests['overview.board']
  const agents = board.agents.map(row => ({ ...row, dispatched: true }))
  const host = mockHost({ requests: { ...requests, 'overview.board': { ...board, agents, background: [] },
    'overview.summary': { ...requests['overview.summary'], background: 0 } } })
  const panelModule = { default: OverviewTab, setup: setupTab }
  const panel = await mount(panelModule, { host, persisted: { plugin: {
    'overview.filters': { waiting: true, working: true, unread: true, background: true, idle: true }
  } } })
  const checkbox = { label: '主管派的 Agent' }
  let persisted
  try {
    await panel.press({ label: '篩選狀態' })
    assert.equal(panel.find(checkbox)?.props.checked, true)
    const rows = panel.findAll({ type: 'ListItem' })
    assert.deepEqual(rows.map(row => row.props.icon), ['bell', 'check', 'hammer', 'pause'])
    assert.deepEqual(rows.map(row => row.props.title), agents.map(row => row.title))
    await panel.toggle(checkbox)
    assert.equal(panel.findAll({ type: 'ListItem' }).length, 0)
    assert.ok(panel.find({ text: '隱藏 4 個主管派的' }))
    persisted = panel.persisted
  } finally { await panel.unmount() }
  const reopened = await mount(panelModule, { host, persisted })
  try {
    assert.ok(reopened.find({ text: '隱藏 4 個主管派的' }))
    await reopened.press({ text: '顯示預設項目' })
    assert.deepEqual(reopened.findAll({ type: 'ListItem' }).map(row => row.props.icon), ['bell', 'check', 'hammer'])
    assert.ok(reopened.find({ text: '隱藏 1 個閒置' }))
  } finally { await reopened.unmount() }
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
    for (const label of ['等你', 'Agent 工作中', '完成未讀', '背景執行', '閒置']) await panel.toggle({ label })
    assert.ok(panel.find({ type: 'EmptyState' }))
    // 全部篩掉時，一鍵回到預設篩選（閒置仍隱藏）。
    await panel.press({ text: '顯示預設項目' })
    assert.ok(!panel.find({ type: 'EmptyState' }))
    assert.equal(idleRows().length, 0)
    assert.ok(panel.find({ text: '隱藏 1 個閒置' }))
    for (const label of ['等你', 'Agent 工作中', '完成未讀', '背景執行']) await panel.toggle({ label })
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

test('網站只算本機最深工作區，去重並保留埠號，不傳命令或路徑', async () => {
  let calls = 0
  const sample = backgroundSampler(new AbortController().signal, async (file, args) => {
    calls++
    if (file === '/bin/ps') return ['npm run dev', 'node /secret/vite --token secret', 'next-server', 'vite', 'vitest']
      .map((command, i) => (i + 1) + ' 1 03:00 ' + command).join('\n')
    if (args.includes('-d')) return 'p1\nfcwd\nn/w/a/ui\np2\nn/w/a/ui\np3\nn/remote\np4\nn/wrong'
    return 'p2\nn[::1]:5173\np3\nn*:3000\np4\nn*:4000'
  }, () => 180_000, '')
  const servers = await sample()
  await sample()
  assert.equal(calls, 3)
  const background = matchBackground(['/w', '/w/a', '/remote'].map((path, i) => ({
    id: String(i), path, name: 'main', project: '商店', hostId: i === 2 ? 'ssh:test' : 'local'
  })), servers ?? [])
  assert.deepEqual(background, [{ workspaceId: '1', state: 'background', kind: '網站', count: 1, startedAt: 0, title: '商店 / main', port: 5173 }])
  const agents = ['idle', 'working'].map(state => ({ workspaceId: '1', title: '', state: classify(state), detail: '' }))
  assert.deepEqual([...agents, ...background].sort(compare).map(r => r.state), ['working', 'background', 'idle'])
  assert.deepEqual(summarize(agents, background), { waiting: 0, working: 1, unread: 0, background: 1 })
})

test('無法讀取監聽埠或程序時回報缺資料', async () => {
  const signal = new AbortController().signal
  const sample = backgroundSampler(signal, async (file, args) => {
    if (file === '/bin/ps') return '12 1 03:00 next-server'
    if (args.includes('-d')) return 'p12\nn/a'
    throw new Error()
  })
  assert.equal(await sample(), null)
  assert.equal(await backgroundSampler(signal, async () => { throw new Error() })(), null)
})

test('網站單獨變動與偵測失敗都更新標頭，Agent 清單不受影響', async () => {
  let handle: FeatureHandle
  let servers: import('./servers').Sample[] | null = []
  const feature = createOverviewFeature(() => async () => servers, noDispatch)
  const host = mockHost({ results: {
    'workspace.list': { workspaces: [{ id: 'one', name: '商店', kind: 'worktree', path: '/w', branch: 'main', hostId: 'local' }], truncated: false },
    'agents.list': { agents: [{ state: 'working', terminalId: null, title: '測試', agent: 'codex', stateStartedAt: 1 }] }
  } })
  const worker = await mountWorker({
    default: async orca => { handle = await feature.start(orca) },
    deactivate: () => handle.dispose()
  }, { host })
  try {
    const base = { waiting: 0, working: 1, unread: 0, background: 0 }
    await worker.request('overview.summary')
    servers = [{ cwd: '/w', kind: '網站', port: 5173, startedAt: 0 }]
    await worker.request('overview.summary')
    servers = null
    await worker.request('overview.summary')
    const board = await worker.request('overview.board')
    assert.equal(board.backgroundUnavailable, true)
    assert.equal(board.agents[0].state, 'working')
    servers = []
    await worker.request('overview.summary')
    assert.deepEqual(worker.posts.map(p => p.payload), [base, { ...base, background: 1 }, { ...base, backgroundUnavailable: true }, base])
  } finally { await worker.deactivate() }
})

test('只有 TCP LISTEN 的候選程序計入網站，排除未監聽的建置、檢查與背景工作', async () => {
  const commands = ['next build', 'vite build --watch', 'webpack --mode production', 'next lint',
    'tsx watch scripts/x.ts', 'nodemon worker.js', 'node /next-app/.bin/vite', 'next dev', 'vite', 'next-server']
  const sample = backgroundSampler(new AbortController().signal, async (file, args) => {
    if (file === '/bin/ps') return commands.map((cmd, i) => (i + 1) + ' 1 03:00 ' + cmd).join('\n')
    if (args.includes('-d')) return commands.map((_, i) => 'p' + (i + 1) + '\nn/w/' + i).join('\n')
    assert.ok(args.includes('-sTCP:LISTEN') && args.includes('-iTCP') && args.includes('-a'))
    return 'p7\nn*:5173\np8\nn127.0.0.1:3000\np9\nn*:0\np10\nn*:65536'
  }, Date.now, '')
  assert.deepEqual((await sample())?.map(({ cwd, port }) => [cwd, port]), [['/w/6', 5173], ['/w/7', 3000]])
})

test('取樣在 12 秒內共用，屆滿重讀並移除已停止監聽的網站', async () => {
  let now = 0
  let reads = 0
  const sample = backgroundSampler(new AbortController().signal, async (file, args) => {
    if (file === '/bin/ps') { reads++; return '1 1 03:00 vite' }
    if (args.includes('-d')) return 'p1\nn/work'
    return reads === 1 ? 'p1\nn*:5173' : ''
  }, () => now, '')
  const initial = sample()
  assert.equal(initial, sample())
  assert.equal((await initial)?.[0].port, 5173)
  now = 11_999
  assert.equal((await sample())?.[0].port, 5173)
  assert.equal(reads, 1)
  now++
  assert.deepEqual(await sample(), [])
  assert.equal(reads, 2)
})

test('取樣逾時與中斷會終止子程序，已中斷不再執行', async () => {
  for (const abort of [false, true]) {
    const controller = new AbortController()
    let calls = 0
    const sample = backgroundSampler(controller.signal, (_file, _args, signal) => {
      calls++
      return run('/bin/sleep', ['5'], signal, abort ? 10_000 : 50)
    })
    const start = Date.now()
    const pending = sample()
    if (abort) controller.abort()
    assert.equal(await pending, null)
    assert.ok(Date.now() - start < 3000)
    assert.equal(await sample(), null)
    assert.equal(calls, 1)
  }
})

test('沒有 Agent 事件也會每 15 秒重取摘要和清單，隱藏時暫停', async () => {
  let now = 0
  let summaries = 0
  let boards = 0
  let prs = 0
  const requests = scenarios['overview-waiting'].requests
  const host = mockHost({ requests: {
    'overview.summary': () => { summaries++; return requests['overview.summary'] },
    'overview.board': () => { boards++; return { ...requests['overview.board'], background: boards === 1 ? [] : requests['overview.board'].background } },
    'overview.prs': () => { prs++; return requests['overview.prs'] }
  } })
  const panel = await mount({ default: OverviewTab, setup: ctx => setupTab(ctx, undefined, () => now) }, { host })
  const tick = async (time: number) => {
    now = time
    await new Promise(resolve => setTimeout(resolve, 1100))
    await panel.settled()
  }
  try {
    await tick(14_999)
    assert.deepEqual([summaries, boards, prs], [1, 1, 1])
    assert.ok(!panel.find({ text: ':5173' }))
    await tick(15_000)
    assert.deepEqual([summaries, boards, prs], [2, 2, 1])
    assert.ok(panel.find({ text: ':5173' }))
    await panel.setVisible(false)
    await tick(30_000)
    await panel.post('overview.changed', null)
    assert.deepEqual([summaries, boards, prs], [2, 2, 1])
    await panel.setVisible(true)
    await tick(31_000)
    assert.deepEqual([summaries, boards, prs], [3, 3, 2])
  } finally { await panel.unmount() }
})

test('etime 解析分、時和天，拒絕錯誤欄位', () => {
  assert.deepEqual(['01:00', '01:01', '02:03:04', '3-02:03:04'].map(elapsedSeconds), [60, 61, 7384, 266584])
  for (const value of ['00:60', '1-01:02', '-', '']) assert.ok(Number.isNaN(elapsedSeconds(value)))
})

test('只對 Orca 下超過一分鐘的候選取樣，依工作區合併包裝程序與容器', async () => {
  const calls: string[] = []
  const selected: string[] = []
  const sample = backgroundSampler(new AbortController().signal, async (file, args) => {
    calls.push(file)
    if (file === '/bin/ps') return [
      '2 1 3-02:00:00 /Applications/Orca.app/Contents/MacOS/Orca --flag',
      '21 1 03:10 /Users/example/Library/Application Support/orca/daemon-host/current/Orca Agents --listen',
      '22 21 03:05 /Applications/Orca.app/Contents/MacOS/orca-provider-exec', '3 22 03:00 codex', '4 3 03:00 npm run dev', '5 4 03:00 /bin/zsh -c vite preview', '6 5 02:59 node /secret/vite preview',
      '7 3 01:00 python old.py', '8 99 03:00 vite', '9 3 01:01 tsc -w', '10 2 02:00 vitest',
      '11 3 02:00 pnpm run build', '12 11 01:40 node tasks.js', '13 3 01:40 python script.py',
      '14 2 01:30 python secret.py', '15 3 02:00 /bin/ps', '16 2 02:00 /usr/sbin/lsof',
      '17 2 02:00 node mcp-server', '18 3 02:00 chromium', '19 2 01:00 vite', '20 2 00:59 node'
    ].join('\n')
    if (file === '/docker') return ['Up 3 hours (healthy)', 'Up 2 minutes', 'Up 25 seconds']
      .map((status, i) => i + '\t/w/學生/db\t\t' + status).join('\n')
    selected.push(args[args.indexOf('-p') + 1])
    if (args.includes('-d')) return [4, 6, 9, 10, 11, 12, 13, 14].map(pid => 'p' + pid + '\nn/w/\\xe5\\xad\\xb8\\xe7\\x94\\x9f').join('\n')
    return 'p6\nn*:4187'
  }, () => 20_000_000, '/docker')
  const rows = matchBackground([{ id: 'a', name: 'A', path: '/w/學生', hostId: null }], await sample() ?? [])
  assert.deepEqual(calls, ['/bin/ps', '/docker', '/usr/sbin/lsof', '/usr/sbin/lsof'])
  assert.deepEqual(selected, Array(2).fill('4,6,9,10,11,12,13,14'))
  assert.deepEqual(rows.map(r => [r.kind, r.count]), [['網站', 1], ['監看', 1], ['測試', 1], ['建置', 1], ['腳本', 2], ['容器', 2]])
  assert.equal(rows[0].port, 4187)
  assert.equal(rows[5].startedAt, 9_200_000)
  assert.equal(summarize([], rows).background, 6)
  assert.ok(!/secret|學生|docker|parents|wrapperPid/.test(JSON.stringify(rows)))
})

test('Docker 無法連線不影響程序取樣', async () => {
  const sample = backgroundSampler(new AbortController().signal, async file => {
    if (file === '/docker') throw new Error()
    return '1 0 01:01 launchd'
  }, Date.now, '/docker')
  assert.deepEqual(await sample(), [])
})

test('舊版 site 篩選與長回合提示，閒置不隱藏背景列', async () => {
  const host = mockHost({ requests: scenarios['overview-background'].requests })
  const panel = await mount({ default: OverviewTab, setup: setupTab }, { host, persisted: { plugin: {
    'overview.filters': { waiting: true, working: true, unread: true, site: false, idle: false }
  } } })
  try {
    assert.deepEqual(panel.errors, [])
    const rows = () => panel.findAll({ type: 'ListItem' })
    assert.deepEqual(rows().map(r => r.props.description), ['回合超過 2 小時沒結束，工作區還有背景程式', '回合超過 2 小時沒結束'])
    assert.equal(panel.findAll({ type: 'Text' }).filter(r => r.props.tone === 'warning').length, 2)
    await panel.press({ label: '篩選狀態' })
    await panel.toggle({ label: '背景執行' })
    assert.deepEqual(rows().map(r => r.props.icon), ['bot', 'hammer', 'globe', 'terminal', 'package'])
  } finally { await panel.unmount() }
})

async function sampleTree(lines: string[], listeners = '', outside = 0) {
  const selected: string[] = []
  const sample = backgroundSampler(new AbortController().signal, async (file, args) => {
    if (file === '/bin/ps') return lines.join('\n')
    const pids = args[args.indexOf('-p') + 1]
    selected.push(pids)
    return args.includes('-d') ? pids.split(',').map(pid => 'p' + pid + '\nn' + (+pid === outside ? '/other' : '/w')).join('\n') : listeners
  }, Date.now, '')
  const samples = await sample()
  assert.ok(samples)
  return { selected, rows: matchBackground([{ id: 'w', name: 'W', path: '/w', hostId: null }], samples ?? []) }
}

test('主程序不存在也辨識多棵 ppid 1 daemon 樹，排除根本身與其他 App', async () => {
  const { selected, rows } = await sampleTree([
    '2 1 05:00 /Library/Application Support/orca/daemon-host/v2/host --listen',
    '3 1 05:00 Orca Agents', '4 1 05:00 /another/orca-terminal-host --listen',
    '5 2 02:00 node worker.js', '6 3 02:00 tsc -w', '7 4 02:00 vitest',
    '8 1 04:00 /bin/tool /orca/daemon-host/arg', '9 8 02:00 vite'
  ])
  assert.deepEqual(selected, ['5,6,7', '5,6,7'])
  assert.deepEqual(rows.map(r => r.kind), ['腳本', '監看', '測試'])
})

test('脫離的網站須有監聽埠與本機工作區，僅查候選 runtime 或 dev-server', async () => {
  const { selected, rows } = await sampleTree([
    '2 1 10:00 /Applications/Orca.app/Contents/MacOS/Orca', '3 1 05:00 /opt/bin/node app.js',
    '4 1 04:00 /usr/bin/python3.12 -m http.server', '5 1 03:00 deno run app.ts', '6 1 02:00 bun run app.ts',
    '7 1 01:30 vite preview', '8 1 05:00 python job.py', '9 1 02:00 /bin/other node',
    '10 1 05:00 node worker.js', '11 1 02:00 vite', '12 1 01:00 node server.js', '13 8 02:00 node app.js'
  ], [3, 4, 5, 6, 7, 9, 10, 12, 13].map(pid => 'p' + pid + '\nn*:' + (4184 + pid)).join('\n'), 10)
  assert.deepEqual(selected, Array(2).fill('3,4,5,6,7,8,10,11'))
  assert.deepEqual(rows.map(r => [r.kind, r.port, r.count]), [['網站', 4187, 5]])
})

test('所有 Orca 根都不存在時只查 dev-server，仍須監聽', async () => {
  const { selected, rows } = await sampleTree(['2 1 01:10 node server.js', '3 2 01:10 vite', '4 2 01:10 next dev'],
    'p2\nn*:4186\np3\nn*:4187')
  assert.deepEqual(selected, ['3,4', '3,4'])
  assert.deepEqual(rows.map(r => r.port), [4187])
})

test('turbo 和 concurrently 包裝網站不重算，腳本不按目錄名分類', async () => {
  const { rows } = await sampleTree([
    '2 1 10:00 orca-terminal-host', '3 2 05:00 turbo run dev', '4 3 04:00 node .bin/concurrently vite',
    '5 4 03:00 node .bin/vite', '6 2 02:00 node build/index.js', '7 2 02:00 python /test/tool.py',
    '8 2 02:00 node /watch/test/build/worker.js', '9 2 02:00 npm run build', '10 2 02:00 vite build',
    '11 2 02:00 bun test', '12 2 02:00 pnpm run test:unit'
  ], 'p3\nn*:9999\np5\nn*:4187')
  assert.equal(rows[0].port, 4187)
  assert.deepEqual(rows.map(r => [r.kind, r.count]), [['網站', 1], ['腳本', 3], ['建置', 2], ['測試', 2]])
})

test('同工作區多網站顯示額外數量', async () => {
  const requests = scenarios['overview-waiting'].requests
  const board = requests['overview.board']
  const host = mockHost({ requests: { ...requests, 'overview.board': { ...board,
    background: [{ ...board.background[0], port: 4187, count: 2 }]
  } } })
  const panel = await mount({ default: OverviewTab, setup: setupTab }, { host })
  try { assert.ok(panel.find({ text: ':4187 +1' })) }
  finally { await panel.unmount() }
})

test('lsof cwd 空白時摘要和清單都標記背景不可讀', async () => {
  const feature = createOverviewFeature(signal => backgroundSampler(signal, async file =>
    file === '/bin/ps' ? '2 1 03:00 vite' : '', Date.now, ''))
  let handle: FeatureHandle
  const worker = await mountWorker({
    default: async orca => { handle = await feature.start(orca) },
    deactivate: () => handle.dispose()
  }, { host: mockHost({ results: { 'workspace.list': { workspaces: [], truncated: false } } }) })
  try {
    assert.equal((await worker.request('overview.summary')).backgroundUnavailable, true)
    assert.equal((await worker.request('overview.board')).backgroundUnavailable, true)
  } finally { await worker.deactivate() }
})

const cliAgent = {
  hostId: 'local', worktreeId: 'repo::/work', agent: 'Claude', state: 'working',
  title: '【子代理】私密任務', lastAssistantMessage: '私密回覆'
}

test('CLI 只配對本機同路徑與同類型，混合群組須由原始狀態唯一確定標記', async () => {
  const personal = { ...cliAgent, title: '一般工作' }
  const agents = [
    cliAgent, { ...cliAgent, agent: 'CLAUDE' }, { ...personal, state: 'done' },
    { ...cliAgent, state: 'blocked' }, { ...personal, state: 'waiting' },
    { ...cliAgent, agent: 'codex' }, { ...personal, agent: 'codex' },
    { ...cliAgent, agent: 'other', hostId: 'ssh:test' },
    { ...personal, agent: 'manual' }, { ...personal, agent: 'manual', state: 'done' }
  ]
  const groups = await dispatchSampler(new AbortController().signal,
    async () => JSON.stringify({ ok: true, result: { agents } }))()
  const local = { path: '/work', hostId: 'local' }
  const host = hostCounts()
  for (const row of agents) host.add(local, row.agent, row.state)
  for (const row of agents) host.add({ ...local, path: '/work/sub' }, row.agent, row.state)
  assert.deepEqual(['working', 'done', 'blocked', 'waiting', 'unknown'].map(state =>
    matchesDispatch(groups, host.counts, local, 'claude', state)), [true, false, true, false, false])
  for (const agent of ['codex', 'other', 'manual', null]) {
    assert.equal(matchesDispatch(groups, host.counts, local, agent, 'working'), false)
  }
  assert.equal(matchesDispatch(groups, host.counts, { ...local, path: '/work/sub' }, 'claude', 'working'), false)
  assert.equal(matchesDispatch(groups, host.counts, { ...local, hostId: 'ssh:test' }, 'claude', 'working'), false)
})

test('沒有 host 標題也能標記整組派工，CLI 私密內容不傳到面板，12 秒後失敗即清除標記', async () => {
  let handle: FeatureHandle
  let now = 0
  let reads = 0
  const feature = createOverviewFeature(() => async () => [], signal => dispatchSampler(signal, async () => {
    if (++reads > 1) throw new Error('CLI unavailable')
    return JSON.stringify({ ok: true, result: { agents: [cliAgent, { ...cliAgent, state: 'done' }] } })
  }, () => now))
  const host = mockHost({ results: {
    'workspace.list': { workspaces: [{ id: 'one', name: '工作', kind: 'worktree', path: '/work', branch: null, hostId: null }], truncated: false },
    'agents.list': { agents: (['working', 'waiting'] as const).map(state => ({
      title: null, task: null, terminalId: null, state, stateStartedAt: 1, agent: 'claude'
    })) }
  } })
  const worker = await mountWorker({
    default: async orca => { handle = await feature.start(orca) },
    deactivate: () => handle.dispose()
  }, { host })
  try {
    assert.equal(reads, 0)
    for (now of [0, 11_999, 12_000]) {
      await worker.request('overview.summary')
      const board = await worker.request('overview.board')
      assert.deepEqual(board.agents.map(a => a.dispatched), now < 12_000 ? [true, true] : [false, false])
      assert.equal(board.partial, false)
      assert.equal(JSON.stringify(board).includes('私密'), false)
      assert.equal(reads, now < 12_000 ? 1 : 2)
    }
  } finally { await worker.deactivate() }
})

test('兩端路徑統一 NFC 並移除尾斜線，總數或混合群組的狀態筆數不符時不套用', async () => {
  const local = { path: '/café/', hostId: 'local' }
  const row = { ...cliAgent, worktreeId: 'repo::/cafe\u0301//' }
  const read = (agents: typeof row[]) => dispatchSampler(new AbortController().signal,
    async () => JSON.stringify({ ok: true, result: { agents } }))()
  const host = hostCounts()
  host.add(local, 'claude', 'working')
  const one = await read([row])
  assert.equal(matchesDispatch(one, host.counts, local, 'Claude', 'working'), true)
  host.add({ ...local, path: '/cafe\u0301' }, 'CLAUDE', 'working')
  assert.equal(matchesDispatch(one, host.counts, local, 'Claude', 'working'), false)
  const mixed = await read([row, { ...row, state: 'done', title: '一般工作' }])
  assert.equal(matchesDispatch(mixed, host.counts, local, 'Claude', 'working'), false)
})

test('快取期間狀態互換，事件只清除快取，下一次收集才重新配對', async () => {
  let handle: FeatureHandle
  let reads = 0
  let swapped = false
  const feature = createOverviewFeature(() => async () => [], signal => dispatchSampler(signal, async () => {
    reads++
    const agents = [
      { ...cliAgent, state: swapped ? 'done' : 'working' },
      { ...cliAgent, title: '一般工作', state: swapped ? 'working' : 'done' }
    ]
    return JSON.stringify({ ok: true, result: { agents } })
  }, () => 0))
  const agent = { title: null, terminalId: null, agent: 'claude', stateStartedAt: 1 }
  const host = mockHost({ results: {
    'workspace.list': { workspaces: [{ id: 'one', name: '工作', kind: 'worktree', path: '/work', branch: null, hostId: 'local' }], truncated: false },
    'agents.list': { agents: [{ ...agent, state: 'working' }, { ...agent, state: 'done' }] }
  } })
  const worker = await mountWorker({
    default: async orca => { handle = await feature.start(orca) },
    deactivate: () => handle.dispose()
  }, { host })
  const flags = async () => {
    await worker.request('overview.summary')
    return (await worker.request('overview.board')).agents.map(a => a.dispatched)
  }
  try {
    assert.deepEqual(await flags(), [true, false])
    swapped = true
    host.respond('agents.list', { agents: [{ ...agent, state: 'done' }, { ...agent, state: 'working' }] })
    await worker.emit('agent.status.changed', { workspaceId: 'one', paneKey: 'pane', receivedAt: 1, state: 'done' })
    assert.equal(reads, 1)
    assert.deepEqual(await flags(), [false, true])
    assert.equal(reads, 2)
    await worker.emit('workspace.changed', { context: null })
    assert.equal(reads, 2)
    assert.deepEqual(await flags(), [false, true])
    assert.equal(reads, 3)
    host.respond('agents.list', { agents: [{ ...agent, state: 'working' }, { ...agent, state: 'done' }, { ...agent, state: 'done' }] })
    assert.deepEqual(await flags(), [false, false, false])
  } finally { await worker.deactivate() }
})
