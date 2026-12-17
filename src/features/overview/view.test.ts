// Adapted from Juanpe/orca-pit-wall @ 8609658bdecce832b95316d4756bf8a60584dd14 (MIT, licenses/pit-wall.txt)
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import type { FeatureHandle } from '../../contracts/feature'
import { classify, compare, pulls, summarize } from './model'
import { dispatchSampler } from './dispatched'
import { createOverviewFeature } from './worker'
import { matchBackground, run, elapsedSeconds, backgroundSampler } from './servers'
import { scenarios } from './fixtures'

const noDispatch = (signal: AbortSignal) => dispatchSampler(signal, async () => '{"ok":false}')
const overviewFeature = createOverviewFeature(() => async () => [], noDispatch)

test('等你排在工作中與閒置前，摘要按 Agent 計數', () => {
  const rows = ['done', 'working', 'blocked', 'waiting', 'idle']
    .map((state) => ({
      title: state,
      state: classify(state, state === 'done'),
      workspaceId: 'one',
      detail: '',
    }))
    .sort(compare)
  assert.deepEqual(
    rows.map((r) => r.state),
    ['waiting', 'waiting', 'unread', 'working', 'idle'],
  )
  assert.deepEqual(summarize(rows, []), { waiting: 2, working: 1, unread: 1, background: 0 })
})

test('PR 依 identity 或工作區配對，失敗置頂並排除已合併', () => {
  const spaces = ['a', 'identity:b', 'c'].map((workspaceId) => ({
    workspaceId,
    title: '',
    state: classify(),
    detail: '',
  }))
  const list = pulls(spaces, {
    truncated: true,
    worktrees: [
      { worktreeId: 'a', linkedPR: { number: 1, checksStatus: 'pending' } },
      { worktreeId: 'B', identity: { key: 'b' }, linkedPR: { number: 2, checksStatus: 'failure' } },
      { worktreeId: 'c', linkedPR: { number: 3, state: 'merged' } },
    ],
  })
  assert.equal(list.truncated, true)
  assert.deepEqual(
    list.rows.map((p) => p.workspaceId),
    ['identity:b', 'a'],
  )
})

test('摘要只有在計數變動時才送出', async () => {
  let handle: FeatureHandle
  const host = mockHost({
    results: {
      'workspace.list': {
        workspaces: [
          { id: 'one', name: '測試', kind: 'worktree', path: '/w/one', branch: 'main', hostId: 'local' },
        ],
        truncated: false,
      },
      'agents.list': {
        agents: [{ state: 'waiting', terminalId: null, title: '測試', agent: 'codex', stateStartedAt: 1 }],
      },
    },
  })
  const w = await mountWorker(
    {
      default: async (orca) => {
        handle = await overviewFeature.start(orca)
      },
      deactivate: () => handle.dispose(),
    },
    { host },
  )
  try {
    assert.deepEqual(await w.request('overview.summary'), { waiting: 1, working: 0, unread: 0, background: 0 })
    assert.equal((await w.request('overview.board')).agents[0].dispatched, false)
    await w.request('overview.summary')
    host.respond('agents.list', {
      agents: [
        {
          state: 'working',
          terminalId: null,
          title: '測試',
          agent: 'codex',
          stateStartedAt: 1,
          task: { title: '【子代理】修正排版' },
        },
      ],
    })
    await w.request('overview.summary')
    const [working] = (await w.request('overview.board')).agents
    assert.equal(working.dispatched, false)
    assert.equal(JSON.stringify(working).includes('修正排版'), false)
    host.respond('agents.list', {
      agents: [
        {
          state: 'done',
          terminalId: null,
          title: 'You are a dispatched worker',
          agent: 'codex',
          stateStartedAt: 2,
        },
      ],
    })
    const workspace = {
      id: 'one',
      name: '測試',
      kind: 'worktree',
      path: '/w/one',
      branch: 'main',
      hostId: 'local',
    } as const
    host.respond('workspace.list', {
      workspaces: [
        {
          ...workspace,
          status: {
            state: 'done',
            unread: true,
            terminalCount: 1,
            lastActivityAt: 2,
          },
        },
      ],
      truncated: false,
    })
    assert.deepEqual(await w.request('overview.summary'), { waiting: 0, working: 0, unread: 1, background: 0 })
    const board = await w.request('overview.board')
    assert.equal(board.agents[0].state, 'unread')
    assert.equal(board.agents[0].dispatched, false)
    assert.equal(board.partial, true)
    assert.equal(board.spaces[0].state, 'unread')
    host.respond('workspace.list', {
      workspaces: [
        {
          ...workspace,
          status: {
            state: 'done',
            unread: false,
            terminalCount: 1,
            lastActivityAt: 2,
          },
        },
      ],
      truncated: false,
    })
    await w.request('overview.summary')
    assert.deepEqual(
      w.posts.map((p) => p.payload),
      [
        { waiting: 1, working: 0, unread: 0, background: 0 },
        { waiting: 0, working: 1, unread: 0, background: 0 },
        { waiting: 0, working: 0, unread: 1, background: 0 },
        { waiting: 0, working: 0, unread: 0, background: 0 },
      ],
    )
  } finally {
    await w.deactivate()
  }
})

test('工作區優先顯示等你，只有閒置才帶入 Agent 的完成未讀或工作中', async () => {
  const workspace = {
    id: 'one',
    name: '測試',
    kind: 'worktree',
    path: '/w/one',
    branch: 'main',
    hostId: 'local',
  } as const
  const cases = [
    { workspaceState: 'done', agentStates: ['done', 'working', 'blocked'], expected: 'waiting' },
    { workspaceState: 'done', agentStates: ['working'], expected: 'unread' },
    { workspaceState: 'working', agentStates: ['done'], expected: 'working' },
    { workspaceState: 'inactive', agentStates: ['working', 'done'], expected: 'unread' },
    { workspaceState: 'inactive', agentStates: ['done', 'working'], expected: 'unread' },
    { workspaceState: 'inactive', agentStates: ['working'], expected: 'working' },
  ] as const
  let handle: FeatureHandle
  const host = mockHost()
  const worker = await mountWorker(
    {
      default: async (orca) => {
        handle = await overviewFeature.start(orca)
      },
      deactivate: () => handle.dispose(),
    },
    { host },
  )
  try {
    for (const { workspaceState, agentStates, expected } of cases) {
      host.respond('workspace.list', {
        workspaces: [
          {
            ...workspace,
            status: {
              state: workspaceState,
              unread: true,
              terminalCount: agentStates.length,
              lastActivityAt: 1,
            },
          },
        ],
        truncated: false,
      })
      host.respond('agents.list', {
        agents: agentStates.map((state) => ({
          state,
          terminalId: null,
          title: '測試',
          agent: 'codex',
          stateStartedAt: 1,
        })),
      })
      await worker.request('overview.summary')
      const board = await worker.request('overview.board')
      assert.equal(board.spaces[0].state, expected, `${workspaceState} / ${agentStates.join(', ')}`)
    }
  } finally {
    await worker.deactivate()
  }
})

test('網站只算本機最深工作區，去重並保留埠號，不傳命令或路徑', async () => {
  let calls = 0
  const sample = backgroundSampler(
    new AbortController().signal,
    async (file, args) => {
      calls++
      if (file === '/bin/ps')
        return ['npm run dev', 'node /secret/vite --token secret', 'next-server', 'vite', 'vitest']
          .map((command, i) => i + 1 + ' 1 03:00 ' + command)
          .join('\n')
      if (args.includes('-d')) return 'p1\nfcwd\nn/w/a/ui\np2\nn/w/a/ui\np3\nn/remote\np4\nn/wrong'
      return 'p2\nn[::1]:5173\np3\nn*:3000\np4\nn*:4000'
    },
    () => 180_000,
    '',
  )
  const servers = await sample()
  await sample()
  assert.equal(calls, 3)
  const background = matchBackground(
    ['/w', '/w/a', '/remote'].map((path, i) => ({
      id: String(i),
      path,
      name: 'main',
      project: '商店',
      hostId: i === 2 ? 'ssh:test' : 'local',
    })),
    servers ?? [],
  )
  assert.deepEqual(background, [
    {
      workspaceId: '1',
      state: 'background',
      kind: '網站',
      count: 1,
      startedAt: 0,
      title: '商店 / main',
      port: 5173,
    },
  ])
  const agents = ['idle', 'working'].map((state) => ({
    workspaceId: '1',
    title: '',
    state: classify(state),
    detail: '',
  }))
  assert.deepEqual(
    [...agents, ...background].sort(compare).map((r) => r.state),
    ['working', 'background', 'idle'],
  )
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
  assert.equal(
    await backgroundSampler(signal, async () => {
      throw new Error()
    })(),
    null,
  )
})

test('網站單獨變動與偵測失敗都更新標頭，Agent 清單不受影響', async () => {
  let handle: FeatureHandle
  let servers: import('./servers').Sample[] | null = []
  const feature = createOverviewFeature(() => async () => servers, noDispatch)
  const host = mockHost({
    results: {
      'workspace.list': {
        workspaces: [{ id: 'one', name: '商店', kind: 'worktree', path: '/w', branch: 'main', hostId: 'local' }],
        truncated: false,
      },
      'agents.list': {
        agents: [{ state: 'working', terminalId: null, title: '測試', agent: 'codex', stateStartedAt: 1 }],
      },
    },
  })
  const worker = await mountWorker(
    {
      default: async (orca) => {
        handle = await feature.start(orca)
      },
      deactivate: () => handle.dispose(),
    },
    { host },
  )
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
    assert.deepEqual(
      worker.posts.map((p) => p.payload),
      [base, { ...base, background: 1 }, { ...base, backgroundUnavailable: true }, base],
    )
  } finally {
    await worker.deactivate()
  }
})

test('只有 TCP LISTEN 的候選程序計入網站，排除未監聽的建置、檢查與背景工作', async () => {
  const commands = [
    'next build',
    'vite build --watch',
    'webpack --mode production',
    'next lint',
    'tsx watch scripts/x.ts',
    'nodemon worker.js',
    'node /next-app/.bin/vite',
    'next dev',
    'vite',
    'next-server',
  ]
  const sample = backgroundSampler(
    new AbortController().signal,
    async (file, args) => {
      if (file === '/bin/ps') return commands.map((cmd, i) => i + 1 + ' 1 03:00 ' + cmd).join('\n')
      if (args.includes('-d')) return commands.map((_, i) => 'p' + (i + 1) + '\nn/w/' + i).join('\n')
      assert.ok(args.includes('-sTCP:LISTEN') && args.includes('-iTCP') && args.includes('-a'))
      return 'p7\nn*:5173\np8\nn127.0.0.1:3000\np9\nn*:0\np10\nn*:65536'
    },
    Date.now,
    '',
  )
  assert.deepEqual(
    (await sample())?.map(({ cwd, port }) => [cwd, port]),
    [
      ['/w/6', 5173],
      ['/w/7', 3000],
    ],
  )
})

test('取樣在 12 秒內共用，屆滿重讀並移除已停止監聽的網站', async () => {
  let now = 0
  let reads = 0
  const sample = backgroundSampler(
    new AbortController().signal,
    async (file, args) => {
      if (file === '/bin/ps') {
        reads++
        return '1 1 03:00 vite'
      }
      if (args.includes('-d')) return 'p1\nn/work'
      return reads === 1 ? 'p1\nn*:5173' : ''
    },
    () => now,
    '',
  )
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

test('etime 解析分、時和天，拒絕錯誤欄位', () => {
  assert.deepEqual(['01:00', '01:01', '02:03:04', '3-02:03:04'].map(elapsedSeconds), [60, 61, 7384, 266584])
  for (const value of ['00:60', '1-01:02', '-', '']) assert.ok(Number.isNaN(elapsedSeconds(value)))
})

test('只對 Orca 下超過一分鐘的候選取樣，依工作區合併包裝程序與容器', async () => {
  const calls: string[] = []
  const selected: string[] = []
  const sample = backgroundSampler(
    new AbortController().signal,
    async (file, args) => {
      calls.push(file)
      if (file === '/bin/ps')
        return [
          '2 1 3-02:00:00 /Applications/Orca.app/Contents/MacOS/Orca --flag',
          '21 1 03:10 /Users/example/Library/Application Support/orca/daemon-host/current/Orca Agents --listen',
          '22 21 03:05 /Applications/Orca.app/Contents/MacOS/orca-provider-exec',
          '3 22 03:00 codex',
          '4 3 03:00 npm run dev',
          '5 4 03:00 /bin/zsh -c vite preview',
          '6 5 02:59 node /secret/vite preview',
          '7 3 01:00 python old.py',
          '8 99 03:00 vite',
          '9 3 01:01 tsc -w',
          '10 2 02:00 vitest',
          '11 3 02:00 pnpm run build',
          '12 11 01:40 node tasks.js',
          '13 3 01:40 python script.py',
          '14 2 01:30 python secret.py',
          '15 3 02:00 /bin/ps',
          '16 2 02:00 /usr/sbin/lsof',
          '17 2 02:00 node mcp-server',
          '18 3 02:00 chromium',
          '19 2 01:00 vite',
          '20 2 00:59 node',
        ].join('\n')
      if (file === '/docker')
        return ['Up 3 hours (healthy)', 'Up 2 minutes', 'Up 25 seconds']
          .map((status, i) => i + '\t/w/學生/db\t\t' + status)
          .join('\n')
      selected.push(args[args.indexOf('-p') + 1])
      if (args.includes('-d'))
        return [4, 6, 9, 10, 11, 12, 13, 14]
          .map((pid) => 'p' + pid + '\nn/w/\\xe5\\xad\\xb8\\xe7\\x94\\x9f')
          .join('\n')
      return 'p6\nn*:4187'
    },
    () => 20_000_000,
    '/docker',
  )
  const rows = matchBackground([{ id: 'a', name: 'A', path: '/w/學生', hostId: null }], (await sample()) ?? [])
  assert.deepEqual(calls, ['/bin/ps', '/docker', '/usr/sbin/lsof', '/usr/sbin/lsof'])
  assert.deepEqual(selected, Array(2).fill('4,6,9,10,11,12,13,14'))
  assert.deepEqual(
    rows.map((r) => [r.kind, r.count]),
    [
      ['網站', 1],
      ['監看', 1],
      ['測試', 1],
      ['建置', 1],
      ['腳本', 2],
      ['容器', 2],
    ],
  )
  assert.equal(rows[0].port, 4187)
  assert.equal(rows[5].startedAt, 9_200_000)
  assert.equal(summarize([], rows).background, 6)
  assert.ok(!/secret|學生|docker|parents|wrapperPid/.test(JSON.stringify(rows)))
})

test('Docker 無法連線不影響程序取樣', async () => {
  const sample = backgroundSampler(
    new AbortController().signal,
    async (file) => {
      if (file === '/docker') throw new Error()
      return '1 0 01:01 launchd'
    },
    Date.now,
    '/docker',
  )
  assert.deepEqual(await sample(), [])
})

async function sampleTree(lines: string[], listeners = '', outside = 0) {
  const selected: string[] = []
  const sample = backgroundSampler(
    new AbortController().signal,
    async (file, args) => {
      if (file === '/bin/ps') return lines.join('\n')
      const pids = args[args.indexOf('-p') + 1]
      selected.push(pids)
      return args.includes('-d')
        ? pids
            .split(',')
            .map((pid) => 'p' + pid + '\nn' + (+pid === outside ? '/other' : '/w'))
            .join('\n')
        : listeners
    },
    Date.now,
    '',
  )
  const samples = await sample()
  assert.ok(samples)
  return { selected, rows: matchBackground([{ id: 'w', name: 'W', path: '/w', hostId: null }], samples ?? []) }
}

test('主程序不存在也辨識多棵 ppid 1 daemon 樹，排除根本身與其他 App', async () => {
  const { selected, rows } = await sampleTree([
    '2 1 05:00 /Library/Application Support/orca/daemon-host/v2/host --listen',
    '3 1 05:00 Orca Agents',
    '4 1 05:00 /another/orca-terminal-host --listen',
    '5 2 02:00 node worker.js',
    '6 3 02:00 tsc -w',
    '7 4 02:00 vitest',
    '8 1 04:00 /bin/tool /orca/daemon-host/arg',
    '9 8 02:00 vite',
  ])
  assert.deepEqual(selected, ['5,6,7', '5,6,7'])
  assert.deepEqual(
    rows.map((r) => r.kind),
    ['腳本', '監看', '測試'],
  )
})

test('脫離的網站須有監聽埠與本機工作區，僅查候選 runtime 或 dev-server', async () => {
  const { selected, rows } = await sampleTree(
    [
      '2 1 10:00 /Applications/Orca.app/Contents/MacOS/Orca',
      '3 1 05:00 /opt/bin/node app.js',
      '4 1 04:00 /usr/bin/python3.12 -m http.server',
      '5 1 03:00 deno run app.ts',
      '6 1 02:00 bun run app.ts',
      '7 1 01:30 vite preview',
      '8 1 05:00 python job.py',
      '9 1 02:00 /bin/other node',
      '10 1 05:00 node worker.js',
      '11 1 02:00 vite',
      '12 1 01:00 node server.js',
      '13 8 02:00 node app.js',
    ],
    [3, 4, 5, 6, 7, 9, 10, 12, 13].map((pid) => 'p' + pid + '\nn*:' + (4184 + pid)).join('\n'),
    10,
  )
  assert.deepEqual(selected, Array(2).fill('3,4,5,6,7,8,10,11'))
  assert.deepEqual(
    rows.map((r) => [r.kind, r.port, r.count]),
    [['網站', 4187, 5]],
  )
})

test('所有 Orca 根都不存在時只查 dev-server，仍須監聽', async () => {
  const { selected, rows } = await sampleTree(
    ['2 1 01:10 node server.js', '3 2 01:10 vite', '4 2 01:10 next dev'],
    'p2\nn*:4186\np3\nn*:4187',
  )
  assert.deepEqual(selected, ['3,4', '3,4'])
  assert.deepEqual(
    rows.map((r) => r.port),
    [4187],
  )
})

test('turbo 和 concurrently 包裝網站不重算，腳本不按目錄名分類', async () => {
  const { rows } = await sampleTree(
    [
      '2 1 10:00 orca-terminal-host',
      '3 2 05:00 turbo run dev',
      '4 3 04:00 node .bin/concurrently vite',
      '5 4 03:00 node .bin/vite',
      '6 2 02:00 node build/index.js',
      '7 2 02:00 python /test/tool.py',
      '8 2 02:00 node /watch/test/build/worker.js',
      '9 2 02:00 npm run build',
      '10 2 02:00 vite build',
      '11 2 02:00 bun test',
      '12 2 02:00 pnpm run test:unit',
    ],
    'p3\nn*:9999\np5\nn*:4187',
  )
  assert.equal(rows[0].port, 4187)
  assert.deepEqual(
    rows.map((r) => [r.kind, r.count]),
    [
      ['網站', 1],
      ['腳本', 3],
      ['建置', 2],
      ['測試', 2],
    ],
  )
})

test('lsof cwd 空白時摘要和清單都標記背景不可讀', async () => {
  const feature = createOverviewFeature((signal) =>
    backgroundSampler(signal, async (file) => (file === '/bin/ps' ? '2 1 03:00 vite' : ''), Date.now, ''),
  )
  let handle: FeatureHandle
  const worker = await mountWorker(
    {
      default: async (orca) => {
        handle = await feature.start(orca)
      },
      deactivate: () => handle.dispose(),
    },
    { host: mockHost({ results: { 'workspace.list': { workspaces: [], truncated: false } } }) },
  )
  try {
    assert.equal((await worker.request('overview.summary')).backgroundUnavailable, true)
    assert.equal((await worker.request('overview.board')).backgroundUnavailable, true)
  } finally {
    await worker.deactivate()
  }
})
import { overview } from './view'
import { UI } from '../../panel/ui'
test('中斷與派工分組、工作中聚焦、空結果、背景時長和分頁', () => {
  const u = new UI(),
    r = scenarios['overview-default'].requests,
    b = r['overview.board']
  const render = () => overview(u, b, r['overview.prs'])
  for (const s of [
    '1 個派工中斷了',
    '派工 · 品牌網站 / 頁面排版',
    '2 工作中 · 1 完成 · 1 中斷',
    'PR 清單不完整',
    '1 個檢查失敗',
  ])
    assert.ok(render().includes(s), s)
  u.toggle('dispatch')
  for (const s of ['品牌網站 / 頁面排版 派出', '商店 / 訂單測試 派出', '中斷']) assert.ok(render().includes(s))
  u.focus = 'working'
  assert.equal(render().split('data-action="open:').length - 1, 3)
  assert.ok(!render().includes('class="fold"'))
  u.focus = 'waiting'
  const empty = scenarios['overview-empty'].requests['overview.board']
  assert.match(overview(u, empty), /目前沒有等你處理的 Agent/)
  u.focus = undefined
  assert.match(overview(u, empty), /目前沒有 Agent 或背景程式/)
  const idle = { ...b, background: [], agents: Array(8).fill(b.agents.find((a) => a.state === 'idle')) }
  u.toggle('idle')
  assert.match(overview(u, idle), /目前沒有需要查看的動態.*顯示其餘 3 個.*工作區 4/)
  u.toggle('idleMore')
  assert.equal(overview(u, idle).split('data-action="open:').length - 1, 8)
  const bg = scenarios['overview-background'].requests['overview.board']
  assert.match(
    overview(u, bg),
    /回合超過 2 小時沒結束，工作區還有背景程式.*派工 · 回合超過 2 小時沒結束.*:5173.*監看.*容器 2/,
  )
  assert.match(overview(u, { ...b, background: [{ ...b.background[0], port: 4187, count: 2 }] }), /:4187 \+1/)
})
test('不可信標題與部分狀態', () => {
  const u = new UI(),
    b = scenarios['overview-waiting'].requests['overview.board']
  const html = overview(
    u,
    {
      ...b,
      partial: true,
      backgroundUnavailable: true,
      agents: [{ ...b.agents[0], title: '<img src=x onerror=alert(1)>' }],
    },
    null,
  )
  assert.ok(!html.includes('<img'))
  assert.match(html, /部分狀態.*無法讀取背景程式.*&lt;img.*無法取得 PR/)
})
test('時間條同時對應工作區與終端，只有 Agent 保留缺少時間條的空間', () => {
  const ui = new UI()
  for (const k of ['spaces', 'prs']) ui.toggle(k)
  const r = scenarios['overview-waiting'].requests
  const b = r['overview.board']
  const a = b.agents[0]
  const board = {
    ...b,
    agents: [a, { ...a, id: 88, terminalId: 'other' }, { ...a, id: 89, workspaceId: 'other' }],
  }
  const html = overview(ui, board, r['overview.prs'], {
    range: '2h',
    from: 0,
    to: 100,
    coverage: [],
    memoryOnly: false,
    lanes: [{ ...a, current: 'working', marks: [], spans: [{ state: 'working', start: 25, end: null }] }],
  })
  assert.match(html, /class="strip"><i class="wk" style="left:25%;width:75%/)
  assert.equal(html.split('class="strip"').length - 1, 1)
  assert.equal(html.split('class="strip blank"').length - 1, 2)
  const buttons = html.split('</button>').filter((row) => row.includes('data-action="open:'))
  assert.equal(buttons.length, 3 + b.background.length + b.spaces.length + r['overview.prs'].rows.length)
  assert.ok(buttons.slice(3).every((row) => !row.includes('strip')))
  const missing = overview(ui, board, r['overview.prs'], null)
  assert.match(missing, /暫時讀不到時間線/)
  assert.equal(missing.split('class="strip blank"').length - 1, 3)
  assert.ok(!overview(ui, board, r['overview.prs']).includes('strip'))
})
