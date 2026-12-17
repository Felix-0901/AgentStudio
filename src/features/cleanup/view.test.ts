// Adapted from brodesigns/orca-session-check @ bb2f77a243cbace5cd3ef120475c281a67b925ae (MIT, licenses/session-check.txt)
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { inspect, reasons } from './git'
import { scenarios } from './fixtures'
import { cleanupFeature } from './worker'
import type { Scan, Session } from './protocol'

const clean = '# branch.upstream origin/main\x00# branch.ab +0 -3\x00'
test('已同步、無上游、上游消失、未推送與 stash', () => {
  assert.deepEqual(reasons(inspect(clean, ''), null), [])
  assert.equal(inspect('# branch.head main\x00', '').ahead, null)
  assert.equal(inspect('# branch.upstream origin/main\x00', '').ahead, null)
  const state = inspect(clean.replace('+0', '+4') + '# stash 2\x00', '')
  assert.equal(state.ahead, 4)
  assert.equal(state.stash, 2)
  assert.deepEqual(reasons(state, null), ['4 筆未推送', '儲存庫共 2 筆 stash'])
  assert.deepEqual(reasons(inspect('# branch.head main\x00? file\x00', ''), null), [
    '1 個檔案未提交',
    '未推送數未知',
  ])
})

test('含空格的新檔、變更、衝突、改名只算一次，警示未忽略及已追蹤的機密檔名', () => {
  const info = inspect(
    clean + '? a b/.env.local\x00? .env.example\x001 M. N... x\x002 R. N... y\x00? original\x00u UU x\x00',
    '100644 hash 0\tkeys/prod.pem\x00100644 hash 0\tid_rsa.pub\x00',
  )
  assert.equal(info.dirty, 5)
  assert.deepEqual(info.secrets, ['a b/.env.local', 'keys/prod.pem'])
})

test('工作樹的 Agent 狀態與 Git 收尾原因分開', async () => {
  const states = ['waiting', 'working', 'unknown', 'idle']
  const host = mockHost({
    results: {
      'workspace.list': {
        workspaces: states.map((id) => ({
          id,
          name: id,
          kind: 'worktree',
          path: '/test',
          branch: 'main',
          hostId: 'ssh:test',
        })),
        truncated: false,
      },
      'agents.list': ({ workspaceId }: { workspaceId: string }) => {
        if (workspaceId === 'unknown') throw new Error('Agent unavailable')
        if (workspaceId === 'idle') return { agents: [] }
        const agent = { agent: 'codex', title: 'test', terminalId: null, stateStartedAt: 1 }
        return {
          agents:
            workspaceId === 'waiting'
              ? [
                  { ...agent, state: 'working' },
                  { ...agent, state: 'blocked' },
                ]
              : [{ ...agent, state: 'working' }],
        }
      },
    },
  })
  let handle: ReturnType<typeof cleanupFeature.start>
  const worker = await mountWorker(
    {
      default: (orca) => {
        handle = cleanupFeature.start(orca)
      },
      deactivate: async () => {
        ;(await handle).dispose()
      },
    },
    { host },
  )
  try {
    const result = (await worker.request('cleanup.scan')) as Scan
    assert.equal(result.rows.length, 4)
    assert.deepEqual(Object.fromEntries(result.rows.map((row) => [row.workspaceId, row.agent])), {
      waiting: 'waiting',
      working: 'working',
      unknown: 'unknown',
      idle: null,
    })
    for (const row of result.rows) assert.deepEqual(row.reasons, ['非本機或主機未知，未檢查 Git'])
  } finally {
    await worker.deactivate()
  }
})

import { cleanup } from './view'
import { UI } from '../../panel/ui'
test('分類、危險標示、未知狀態、機密只列檔名與歸零清除', () => {
  const u = new UI(),
    s = scenarios['cleanup-dirty'].requests['cleanup.scan']
  const h = cleanup(u, s)
  assert.match(h, /清單不完整.*\.env.local.*2 檔未提交.*Agent 工作中.*5 檔.*7 筆.*4 個要處理/)
  assert.ok(!h.includes('private/') && !h.includes('首頁排版'))
  for (const [k, n] of Object.entries({ secret: 1, dirty: 2, ahead: 2, running: 2, clean: 1 })) {
    u.category = k
    assert.equal(cleanup(u, s).split('data-action="open:').length - 1, n)
  }
  u.category = 'running'
  assert.match(cleanup(u, s), /首頁排版.*1 筆未推送.*範例工作樹.*Agent 等你/)
  const row: Session = { title: '尚未確認', workspaceId: 'a', agent: 'unknown', reasons: [], secrets: [] }
  assert.match(cleanup(u, { ...s, rows: [row] }), /尚未確認.*Agent 狀態未知.*1 個要處理/)
  assert.equal(u.category, '')
  assert.match(
    cleanup(u, { ...s, rows: [{ ...row, reasons: ['未推送數未知', '2 個檔案未提交', 'Git 狀態未知'] }] }),
    /tag fail" title="Git 狀態未知".*2 檔未提交.*無上游/,
  )
})
test('標題、原因與機密檔名跳脫', () => {
  const bad = '"><img src=x onerror=alert(1)>'
  const h = cleanup(new UI(), {
    at: 0,
    truncated: false,
    rows: [
      {
        workspaceId: 'a',
        agent: null,
        title: 'title' + bad,
        reasons: ['reason' + bad],
        secrets: ['private/secret' + bad],
      },
    ],
  })
  assert.ok(!h.includes('<img') && !h.includes('private/'))
  for (const id of ['title', 'reason', 'secret']) assert.ok(h.includes(id + '&quot;&gt;&lt;img'), id)
})
