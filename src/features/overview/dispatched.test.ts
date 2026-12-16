import { assert, mockHost, mountWorker, test } from 'orca/testing'
import type { FeatureHandle } from '../../contracts/feature'
import { classifyAgents, summarize, type Observation } from './model'
import { dispatchSampler } from './dispatched'
import { createOverviewFeature } from './worker'

const lead: Observation = { workspaceId: 'a', title: '甲', detail: 'Agent', state: 'done', unread: true }
const child: Observation = { ...lead, workspaceId: 'b', title: '乙', parent: lead, dispatched: true }

test('一般工作、完成或工作中的主管與多筆進行中派工都只計一列', () => {
  const working = { ...lead, state: 'working' }
  assert.deepEqual(summarize(classifyAgents([working]), []), { waiting: 0, working: 1, unread: 0, background: 0 })
  for (const parent of [lead, working]) {
    const active = { ...child, parent, state: 'working' }
    const rows = classifyAgents([parent, active, { ...active, stateStartedAt: 20 }, { ...active, stateStartedAt: 10 }, { ...child, parent }])
    assert.equal(rows[0].stateStartedAt, 10)
    assert.deepEqual(summarize(rows, []), { waiting: 0, working: 1, unread: 0, background: 0 })
    assert.equal(rows[0].description, '派工 3 個工作中')
    assert.equal(rows[0].dispatched, false)
  }
})

test('主管需要人處理時顯示工作中的派工數，仍只計等你', () => {
  const parent = { ...lead, state: 'waiting', stateStartedAt: 30 }
  const active = { ...child, parent, state: 'working', stateStartedAt: 10 }
  const rows = classifyAgents([parent, active, { ...active }])
  assert.deepEqual(summarize(rows, []), { waiting: 1, working: 0, unread: 0, background: 0 })
  assert.equal(rows[0].state, 'waiting')
  assert.equal(rows[0].description, '派工 2 個工作中')
  assert.equal(rows[0].stateStartedAt, 10)
})

test('完成未讀只計主管，等你優先於中斷，孤兒派工自行列入工作中', () => {
  const rows = classifyAgents([lead, child, { ...child, interrupted: true },
    ...['waiting', 'blocked', 'permission'].map(state => ({ ...child, interrupted: true, state })),
    { ...child, state: 'working', parent: undefined }])
  assert.deepEqual(summarize(rows, []), { waiting: 3, working: 1, unread: 1, background: 0 })
  assert.equal(rows.filter(row => row.dispatchState === 'interrupted').length, 1)
  assert.equal(rows.find(row => row.state === 'unread')?.description, '含 1 個派工完成')
  assert.equal(rows.find(row => row.state === 'working')?.description, '派工')
  assert.equal(rows.filter(row => row.description === '派工 · 甲').length, 3)
})

function chat(key: string, state = 'done') {
  return { orcaSessionId: key, paneKey: 'pane-' + key, address: 'orca_session_id:' + key, agentType: 'Test',
    activity: { unread: true }, state, title: '【子代理】私密標題', prompt: '私密提示', lastAssistantMessage: '私密回覆' }
}

function json(result: unknown) {
  return JSON.stringify({ ok: true, result })
}

const tree = { hostId: 'local', worktreeId: 'a', identity: { key: 'x' } }
const lineage = { origin: 'orchestration', capture: { confidence: 'explicit' }, taskId: 't' }
function owned(key: string) {
  return { dispatchId: 'current', terminalState: 'retained', resource: {
    ownershipState: 'owned', ownerDispatchId: 'current', releaseState: 'retained', endpointIncarnation: 'structured:' + key
  } }
}

function sampler(agents: unknown[], workers: unknown[] = []) {
  return dispatchSampler(new AbortController().signal, async (_, args) => {
    if (args[1] === 'worker-list') return json({ workers: args[3] === 'retained' ? workers : [] })
    return json({ worktrees: args[1] === 'ps' ? [{ ...tree, agents }] : [] })
  })
}

test('終端必須仍有效且 handle 一致，聊天端點與逐筆未讀獨立，排除遠端和已移交紀錄', async () => {
  const agents = ['old', 'live', 'stale'].map(key => ({ ...chat(key), address: 'term_' + key }))
  const terminal = { resource: { worktreeId: 'a', ownershipState: 'owned' }, terminalState: 'retained', agentTerminalHandle: 'term_live' }
  const snapshot = await sampler([...agents, chat('first'), chat('remote'), chat('other'), chat('transferred')], [
    terminal, { ...terminal, terminalState: 'released', agentTerminalHandle: 'term_old' },
    { ...terminal, agentTerminalHandle: 'term_stale', resource: { ...terminal.resource, terminalHandle: 'term_different' } },
    { ...owned('first'), projection: { outcome: 'failed' } },
    { ...owned('remote'), projection: { host: { id: 'ssh:test' } } },
    { ...owned('other'), resource: { ...owned('other').resource, worktreeId: 'b' } },
    { ...owned('transferred'), dispatchId: 'old' }
  ])()
  const rows = snapshot.agents.get('a')!
  assert.deepEqual(rows.map(row => row.dispatched), [false, true, false, true, false, false, false])
  assert.equal(rows[3].interrupted, true)
})

test('父鍵互斥、指向自己或成環都移除關係，找不到主管仍保留派工', async () => {
  const snapshot = await sampler([
    { ...chat('a'), parentPaneKey: 'pane-b' }, { ...chat('b'), activity: { unread: true, childOf: 'pane-a' } },
    { ...chat('c'), parentPaneKey: 'pane-c' },
    { ...chat('d'), parentPaneKey: 'pane-c', activity: { unread: true, childOf: 'pane-a' } },
    { ...chat('e'), activity: { unread: true, childOf: 'gone', foldedChild: true }, mainAgent: { outcome: 'interruption' } }
  ])()
  assert.equal(snapshot.partial, true)
  const rows = snapshot.agents.get('a')!
  assert.ok(rows.every(row => !row.parent))
  assert.ok(rows[4].dispatched && rows[4].interrupted)
})

test('明示 lineage 查受派人和主管，跳過已有父鍵、手動工作區，限三路且按任務快取', async () => {
  let active = 0
  let max = 0
  const tasks: string[] = []
  const trees = Array.from({ length: 8 }, (_, i) => ({ ...tree, worktreeId: String(i), agents: [
    { ...chat('work' + i), parentPaneKey: i === 5 ? 'pane-lead' : null }
  ] }))
  const sample = dispatchSampler(new AbortController().signal, async (_, args) => {
    if (args[1] === 'worker-list') return json({ workers: args[3] === 'retained' ? [owned('work7')] : [] })
    if (args[1] === 'ps') return json({ worktrees: [...trees, { ...tree, agents: [chat('lead'), chat('manual')] }] })
    if (args[1] === 'list') return json({ worktrees: trees.map((t, i) => ({ ...t, id: t.worktreeId,
      lineage: { ...lineage, taskId: 't' + i, origin: i === 6 ? 'cli' : 'orchestration' } })) })
    const task = args[3]
    tasks.push(task)
    max = Math.max(max, ++active)
    await new Promise(resolve => setTimeout(resolve, 1))
    active--
    return json({ dispatch: { task_id: task, status: 'completed', creator_orca_session_id: 'lead',
      assignee_orca_session_id: task === 't4' ? 'manual' : 'work' + task.slice(1) } })
  })
  for (let i = 0; i < 2; i++) {
    const { agents } = await sample()
    assert.equal(agents.get('0')![0].parent, agents.get('a')![0])
    assert.equal(agents.get('5')![0].parent, agents.get('a')![0])
    assert.equal(agents.get('4')![0].dispatched, false)
    assert.equal(agents.get('a')![1].dispatched, false)
    assert.equal(agents.get('6')![0].dispatched, false)
    assert.equal(agents.get('7')![0].dispatched, true)
    sample.invalidate()
  }
  assert.deepEqual(tasks.sort(), ['t0', 't1', 't2', 't3', 't4'])
  assert.equal(max, 3)
})

test('摘要、清單和 PR 共用 ps，續頁找聊天，逐筆未讀，不外洩提示，事件不清除補充快取', async () => {
  let handle: FeatureHandle
  let now = 0
  let mode = 'ok'
  const calls: string[] = []
  const feature = createOverviewFeature(() => async () => [], signal => dispatchSampler(signal, async (_, args) => {
    calls.push(args[1] === 'worker-list' ? args[3] : args[1])
    if (mode === 'fail') throw new Error()
    if (args[1] === 'list') return json({ worktrees: [] })
    if (args[1] === 'worker-list') {
      if (!args.includes('--cursor')) return json({ workers: [], page: { hasMore: true, nextCursor: 'next' } })
      return json({ workers: args[3] === 'retained' ? [owned('worker')] : [], page: { hasMore: false } })
    }
    return json({ truncated: mode === 'truncated', worktrees: [{ ...tree, linkedPR: { number: 1 }, agents: [
      chat('lead'), { ...chat('read'), activity: { unread: false } }, { ...chat('worker'), stateStartedAt: 3 }
    ] }] })
  }, () => now))
  const host = mockHost({ results: {
    'workspace.list': { workspaces: [{ id: 'identity:x', kind: 'worktree', name: '甲', path: '/w', branch: null, hostId: null,
      status: { state: 'done', unread: true, terminalCount: 3, lastActivityAt: 0 } }], truncated: false },
    'agents.list': { agents: [2, 3, 1].map(stateStartedAt => ({ agent: 'Test', state: 'done', stateStartedAt,
      terminalId: null, title: '【子代理】私密任務' })) }
  } })
  const worker = await mountWorker({
    default: async orca => { handle = await feature.start(orca) },
    deactivate: () => handle.dispose()
  }, { host })
  try {
    assert.equal(calls.length, 0)
    assert.equal((await worker.request('overview.summary')).unread, 1)
    const board = await worker.request('overview.board')
    assert.deepEqual(board.agents.map(row => row.state), ['unread', 'idle', 'delegated'])
    assert.deepEqual(board.agents.map(row => row.dispatched), [false, false, true])
    assert.ok(!/私密|pane-|structured:/.test(JSON.stringify(board)))
    assert.equal(board.partial, false)
    assert.equal((await worker.request('overview.prs'))?.rows.length, 1)
    assert.deepEqual(calls, ['ps', 'active', 'list', 'active', 'retained', 'retained', 'reclaimable', 'reclaimable'])
    await worker.emit('workspace.changed', { context: null })
    await worker.emit('agent.status.changed', { workspaceId: 'identity:x', paneKey: 'pane', receivedAt: 1, state: 'done' })
    now = 3_999
    await worker.request('overview.summary')
    assert.equal(calls.length, 8)
    now = 4_000
    await worker.request('overview.summary')
    assert.deepEqual(calls.slice(8), ['ps'])
    now = 59_999
    await worker.request('overview.summary')
    assert.deepEqual(calls.slice(8), ['ps', 'ps'])
    now++
    await worker.request('overview.summary')
    assert.deepEqual(calls.slice(10), calls.slice(1, 8))
    for (mode of ['truncated', 'fail']) {
      now += 4_000
      assert.equal((await worker.request('overview.summary')).unread, 1)
      const fallback = await worker.request('overview.board')
      assert.equal(fallback.agents[0].stateStartedAt, 3)
      assert.ok(fallback.partial && fallback.agents.length === 3 && fallback.agents.every(row => !row.dispatched))
    }
  } finally { await worker.deactivate() }
})

test('補充分頁失敗、舊版缺未讀或受派人欄位，保留一般列並標示缺資料', async () => {
  for (const failure of ['page', 'activity', 'assignment', 'lineage']) {
    const agent = { ...chat('worker'), activity: failure === 'activity' ? null : { unread: true } }
    const sample = dispatchSampler(new AbortController().signal, async (_, args) => {
      switch (args[1]) {
        case 'ps': return json({ worktrees: [{ ...tree, agents: [agent] }] })
        case 'list': return json({ worktrees: [{ id: 'a', hostId: 'local', lineage }], truncated: failure === 'lineage' })
        case 'dispatch-show': return json({ dispatch: {} })
        default: return json({ workers: failure === 'assignment' ? [] : [owned('worker')],
          page: { hasMore: failure === 'page' } })
      }
    })
    const snapshot = await sample()
    assert.equal(snapshot.partial, true, failure)
    assert.equal(snapshot.agents.get('a')![0].dispatched, false, failure)
  }
})

test('外部、使用者接手、釋放或未知歸屬的失敗紀錄不會隱藏聊天或終端，也不觸發中斷', async () => {
  for (const ownershipState of ['external', 'user_owned', 'released', 'unknown', undefined]) {
    const bad = { ...owned('chat'), resource: { ...owned('chat').resource, ownershipState }, dispatchStatus: 'failed' }
    const snapshot = await sampler([chat('chat'), { ...chat('term'), address: 'term_test' }], [
      bad, { ...bad, resource: { ownershipState, terminalHandle: 'term_test' }, agentTerminalHandle: 'term_test' }
    ])()
    const agents = snapshot.agents.get('a')!
    assert.ok(agents.every(a => !a.dispatched && !a.interrupted))
    const rows = classifyAgents(agents.map(a => ({ ...lead, dispatched: a.dispatched, interrupted: a.interrupted })))
    assert.ok(rows.every(row => row.state === 'unread' && !row.dispatchState))
  }
  const released = await sampler([chat('one'), chat('two')], [
    { ...owned('one'), terminalState: 'released', workerState: 'failed' },
    { ...owned('two'), resource: { ...owned('two').resource, releaseState: 'released' }, workerState: 'failed' }
  ])()
  assert.ok(released.agents.get('a')!.every(a => !a.dispatched && !a.interrupted))
})

test('同端點只取目前擁有者的結果，不因舊的失敗紀錄標示中斷或資料不完整', async () => {
  const current = owned('one')
  const snapshot = await sampler([chat('one')], [
    { ...current, dispatchId: 'old', dispatchStatus: 'failed' },
    { ...current, dispatchId: 'older', resource: { ...current.resource, ownerDispatchId: null }, workerState: 'stopped' },
    { ...current, dispatchStatus: 'completed' }
  ])()
  const row = snapshot.agents.get('a')![0]
  assert.ok(row.dispatched && !row.interrupted && !snapshot.partial)
})

test('worker-list 的派工、工作者和投影欄位都可獨立判定中斷', async () => {
  for (const failure of [{ dispatchStatus: 'failed' }, { projection: { stage: { dispatch: 'failed' } } },
    { workerState: 'stopped' }, { workerState: 'failed' }, { projection: { outcome: 'failed' } },
    { projection: { outcome: 'stopped' } }]) {
    const snapshot = await sampler([chat('one')], [{ ...owned('one'), ...failure }])()
    assert.equal(snapshot.agents.get('a')![0].interrupted, true)
  }
})

test('dispatch-show 只快取終態，失敗、終止原因或錯誤紀錄會觸發中斷', async () => {
  for (const outcome of [{ status: 'failed' }, { status: 'completed', termination_reason: 'stopped' },
    { status: 'completed', last_failure: 'failed' }]) {
    let lookups = 0
    const sample = dispatchSampler(new AbortController().signal, async (_, args) => {
      if (args[1] === 'ps') return json({ worktrees: [{ ...tree, agents: [chat('one')] }] })
      if (args[1] === 'list') return json({ worktrees: [{ id: 'a', hostId: 'local', lineage }] })
      if (args[1] === 'worker-list') return json({ workers: [] })
      return json({ dispatch: { assignee_orca_session_id: 'one', task_id: 't',
        ...(lookups++ === 0 ? { status: 'dispatched' } : outcome) } })
    })
    for (const expected of [false, true, true]) {
      const row = (await sample()).agents.get('a')![0]
      assert.equal(row.dispatched, true)
      assert.equal(row.interrupted, expected)
    }
    assert.equal(lookups, 2)
  }
})

test('同一工作區出現新 session 或終端位址才提前更新補充快取', async () => {
  let now = 0
  let reads = 0
  let agent = chat('one')
  const sample = dispatchSampler(new AbortController().signal, async (_, args) => {
    if (args[1] === 'ps') return json({ worktrees: [{ ...tree, agents: [agent] }] })
    if (args[1] === 'list') { reads++; return json({ worktrees: [] }) }
    return json({ workers: [] })
  }, () => now)
  for (const [index, row] of [agent, { ...agent, state: 'working' }, chat('two'), { ...chat('two'), address: 'term_2' }].entries()) {
    now += 4_000
    agent = row
    sample.invalidate()
    await sample()
    assert.equal(reads, [1, 1, 2, 3][index])
  }
})

function workspaceHost(hostId: string, times: number[]) {
  return mockHost({ results: {
    'workspace.list': { workspaces: [{ id: 'a', kind: 'worktree', name: '甲', path: '/w', branch: null, hostId,
      status: { state: 'done', unread: true, terminalCount: times.length, lastActivityAt: 0 } }], truncated: false },
    'agents.list': { agents: times.map(stateStartedAt => ({ agent: 'Test', state: 'done', stateStartedAt, terminalId: null, title: null })) }
  } })
}

test('未取得逐筆未讀時只推定最近一筆完成未讀，遠端不查 CLI 也不設 partial', async () => {
  for (const hostId of ['ssh:remote', 'local']) {
    let handle: FeatureHandle
    let calls = 0
    const feature = createOverviewFeature(() => async () => [], signal => dispatchSampler(signal, async (_, args) => {
      calls++
      if (args[1] === 'ps') return json({ worktrees: [{ ...tree, agents: [1, 3, 2].map(at => ({
        ...chat(String(at)), activity: at === 3 ? { unread: false } : null, stateStartedAt: at
      })) }] })
      return json({ workers: [], worktrees: [] })
    }))
    const worker = await mountWorker({
      default: async orca => { handle = await feature.start(orca) },
      deactivate: () => handle.dispose()
    }, { host: workspaceHost(hostId, [1, 3, 2]) })
    try {
      assert.equal((await worker.request('overview.summary')).unread, 1)
      const board = await worker.request('overview.board')
      assert.deepEqual(board.agents.map(a => a.state), ['unread', 'idle', 'idle'])
      assert.equal(board.agents[0].stateStartedAt, hostId === 'local' ? 2 : 3)
      assert.equal(board.partial, hostId === 'local')
      if (hostId !== 'local') assert.equal(calls, 0)
    } finally { await worker.deactivate() }
  }
})

test('補充資料失效只重試一次，兩度失效時保留前次清單與摘要，之後能恢復', async () => {
  let handle: FeatureHandle
  let now = 0
  let ps = 0
  let attempts = 0
  let invalidations = 0
  let invalidate: () => void
  const feature = createOverviewFeature(() => async () => [], signal => {
    const sample = dispatchSampler(signal, async (_, args) => {
      if (args[1] === 'ps') {
        ps++
        return json({ worktrees: [{ ...tree, agents: [
          chat('lead', now === 0 ? 'done' : 'waiting'), { ...chat('worker', 'working'), parentPaneKey: 'pane-lead' }
        ] }] })
      }
      if (args[1] === 'list') return json({ worktrees: [] })
      if (args[3] === 'active') {
        attempts++
        if (invalidations > 0) { invalidations--; invalidate() }
      }
      return json({ workers: [] })
    }, () => now)
    invalidate = sample.invalidate
    return sample
  })
  const worker = await mountWorker({
    default: async orca => { handle = await feature.start(orca) },
    deactivate: () => handle.dispose()
  }, { host: workspaceHost('local', [1, 2]) })
  try {
    invalidations = 1
    assert.equal((await worker.request('overview.summary')).working, 1)
    const initial = await worker.request('overview.board')
    assert.equal(initial.partial, false)
    assert.deepEqual([ps, attempts, worker.posts.length], [1, 2, 1])
    now = 60_000
    invalidations = 2
    assert.equal((await worker.request('overview.summary')).working, 1)
    assert.deepEqual(await worker.request('overview.board'), initial)
    assert.deepEqual([ps, attempts, worker.posts.length], [2, 4, 1])
    assert.equal((await worker.request('overview.summary')).waiting, 1)
    assert.deepEqual([ps, attempts, worker.posts.length], [2, 5, 2])
  } finally { await worker.deactivate() }
})

test('首次載入兩次失效也保留 ps 的逐筆未讀與主管關係，不把 host 的完成狀態套回去', async () => {
  let handle: FeatureHandle
  let invalidate: () => void
  const feature = createOverviewFeature(() => async () => [], signal => {
    const sample = dispatchSampler(signal, async (_, args) => {
      if (args[1] === 'ps') return json({ worktrees: [{ ...tree, agents: [
        chat('lead'), { ...chat('worker', 'working'), parentPaneKey: 'pane-lead' },
        { ...chat('read'), activity: { unread: false } }
      ] }] })
      if (args[1] === 'list') return json({ worktrees: [] })
      invalidate()
      return json({ workers: [owned('read')] })
    })
    invalidate = sample.invalidate
    return sample
  })
  const worker = await mountWorker({
    default: async orca => { handle = await feature.start(orca) },
    deactivate: () => handle.dispose()
  }, { host: workspaceHost('local', [1, 2, 3]) })
  try {
    assert.deepEqual(await worker.request('overview.summary'), { waiting: 0, working: 1, unread: 0, background: 0 })
    const board = await worker.request('overview.board')
    assert.equal(board.partial, true)
    assert.deepEqual(board.agents.map(a => a.state), ['working', 'idle', 'delegated'])
    assert.equal(worker.posts.length, 0)
  } finally { await worker.deactivate() }
})
