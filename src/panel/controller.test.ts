import { test, assert } from 'orca/testing'
import { Panel } from './controller'
import { scenarios as ov } from '../features/overview/fixtures'
import { scenarios as cl } from '../features/cleanup/fixtures'
import { scenarios as sk } from '../features/skills/fixtures'
import { scenarios as rs } from '../features/resources/fixtures'
import { open, states } from './ui'
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
function fakeClock() {
  let now = 0
  const jobs = new Set<{ due: number; fn: () => void; ms: number }>()
  return {
    every(fn: () => void, ms: number) {
      const job = { due: now + ms, fn, ms }
      jobs.add(job)
      return () => {
        jobs.delete(job)
      }
    },
    advance(ms: number) {
      now += ms
      for (const j of jobs)
        while (jobs.has(j) && j.due <= now) {
          j.due += j.ms
          j.fn()
        }
    },
  }
}
function fixture() {
  const clock = fakeClock()
  const frames: string[] = []
  const data: Record<string, unknown> = {
    ...ov['overview-waiting'].requests,
    ...cl['cleanup-dirty'].requests,
    ...sk['skills-used'].requests,
    ...rs['resources-busy'].requests,
    'core.features': { overview: true, resources: true, cleanup: true, skills: true },
  }
  const calls: { name: string; input: unknown }[] = []
  const count = (name: string) => calls.filter((c) => c.name === name).length
  const api = {
    storage: {
      get: async () => 'resources',
      set: async () => {
        throw Error()
      },
    },
    settings: {
      get: async () => ({ 'features.cleanup': true, 'features.overview': false, 'features.resources': false }),
    },
    plugin: {
      request: async (name: string, input: unknown) => {
        calls.push({ name, input })
        if (data[name] instanceof Error) throw data[name]
        return data[name] ?? true
      },
    },
  }
  const panel: Panel = new Panel(
    api as unknown as ConstructorParameters<typeof Panel>[0],
    () => {
      frames.push(panel.html())
    },
    clock.every,
  )
  return { data, calls, panel, count, clock, frames, api }
}
test('儲存失敗仍切換，分頁關閉後改選第一頁，摘要可聚焦與取消', async () => {
  const { panel: p, count, calls, clock } = fixture()
  await p.start(false)
  await settle()
  assert.equal(count('resources.snapshot'), 0)
  p.show(true)
  await settle()
  assert.equal(count('resources.snapshot'), 1)
  assert.equal(count('overview.board'), 0)
  for (const s of states) {
    await p.act('focus:' + s)
    await settle()
    assert.equal(p.active, 'overview')
    assert.equal(p.ui.focus, s)
    assert.equal(p.html().split('data-action="open:').length - 1, 1)
  }
  await p.act('focus:background')
  assert.equal(p.ui.focus, undefined)
  for (const target of [
    { workspaceId: 'one', terminalId: 'term' },
    { workspaceId: 'two', terminalId: null },
  ]) {
    await p.act(open(target))
    assert.deepEqual(calls.at(-1), { name: 'overview.open', input: target })
  }
  p.updateSummary({ backgroundUnavailable: true, waiting: 0, working: 1, unread: 0, background: 0 })
  assert.match(p.html(), /focus:background.*—/)
  p.apply({ resources: true, cleanup: true })
  await settle()
  assert.equal(p.active, 'resources')
  assert.equal(count('resources.snapshot'), 2)
  assert.ok(!p.html().includes('focus:background'))
  await p.act('refresh')
  await settle()
  assert.equal(count('resources.snapshot'), 3)
  p.show(false)
  p.changed('resources')
  clock.advance(60000)
  assert.equal(count('resources.snapshot'), 3)
  p.show(true)
  await settle()
  assert.equal(count('resources.snapshot'), 4)
  p.apply({})
  assert.match(p.html(), /所有分頁/)
  p.show(false)
})
test('總覽 15 秒更新，PR 只在完整刷新讀取，隱藏暫停', async () => {
  const { panel: p, count, data, clock } = fixture()
  data['core.features'] = { overview: true }
  data['overview.prs'] = { rows: [], truncated: true }
  await p.start(true)
  await settle()
  assert.match(p.html(), /PR 清單不完整/)
  clock.advance(14999)
  assert.equal(count('overview.board'), 1)
  clock.advance(1)
  await settle()
  assert.deepEqual(['overview.summary', 'overview.board', 'overview.prs'].map(count), [2, 2, 1])
  p.show(false)
  clock.advance(15000)
  p.changed('overview')
  assert.equal(count('overview.board'), 2)
  data['overview.prs'] = { rows: [], truncated: false }
  p.show(true)
  await settle()
  assert.match(p.html(), /沒有待處理的 PR/)
  assert.deepEqual(['overview.summary', 'overview.board', 'overview.prs'].map(count), [3, 3, 2])
  p.show(false)
})
test('共用請求失敗時讀設定，收尾僅在顯示時掃描並可跳轉', async () => {
  const { panel: p, data, count, calls } = fixture()
  data['core.features'] = Error()
  await p.start(false)
  assert.equal(count('cleanup.scan'), 0)
  p.show(true)
  await settle()
  assert.equal(count('cleanup.scan'), 1)
  await p.act(open({ workspaceId: 'one' }))
  assert.deepEqual(calls.at(-1), { name: 'cleanup.open', input: { workspaceId: 'one' } })
  p.apply({ cleanup: false })
  assert.equal(count('cleanup.scan'), 1)
  p.show(false)
})
test('Skill 切換期間和專案隱藏舊數據，隱藏時暫停', async () => {
  const { panel: p, calls, count } = fixture()
  await p.start(true)
  await settle()
  assert.equal(count('skills.snapshot'), 0)
  await p.act('tab:skills')
  await settle()
  assert.match(p.html(), /29 次/)
  for (const action of ['days:7', 'project:範例專案']) {
    const pending = p.act(action)
    assert.ok(!p.html().includes('29 次'))
    assert.match(p.html(), /正在整理/)
    await pending
    await settle()
  }
  const filters = calls
    .filter((c) => c.name === 'skills.snapshot')
    .map((c) => {
      const { days, project } = c.input as { days: number; project: string }
      return [days, project]
    })
  assert.deepEqual(filters, [
    [30, ''],
    [7, ''],
    [7, '範例專案'],
  ])
  void p.load()
  p.show(false)
  assert.equal(count('skills.pause'), 1)
})

test('連續更新合併請求，延遲回應不覆蓋切換後的分頁', async () => {
  const { panel: p, data, count } = fixture()
  let resolve!: (value: unknown) => void
  const snapshot = data['resources.snapshot']
  data['resources.snapshot'] = new Promise((r) => {
    resolve = r
  })
  await p.start(true)
  for (let i = 0; i < 10; i++) p.changed('resources')
  await new Promise((r) => setTimeout(r, 220))
  assert.equal(count('resources.snapshot'), 1)
  data['resources.snapshot'] = snapshot
  resolve(snapshot)
  await settle()
  assert.equal(count('resources.snapshot'), 2)
  assert.match(p.html(), /範例工作區/)
  data['resources.snapshot'] = new Promise((r) => {
    resolve = r
  })
  await p.act('refresh')
  await p.act('tab:cleanup')
  resolve(snapshot)
  await settle()
  assert.match(p.html(), /結帳流程/)
  assert.ok(!p.html().includes('範例工作區'))
  p.show(false)
})
test('非同步初始化後按分頁啟用時間計時，不因相位延後或重複啟動', async () => {
  const { clock, panel: p, data, count, api } = fixture()
  api.storage.get = async () => 'overview'
  data['timeline.get'] = { lanes: [], coverage: [] }
  data['journal.get'] = { projects: [] }
  data['core.features'] = { overview: true, timeline: true, resources: true, journal: true }
  const start = p.start(true)
  clock.advance(37)
  await start
  await settle()
  assert.match(p.html(), /aria-label="等你 1"/)
  for (const [tab, name, ms] of [
    ['resources', 'resources.snapshot', 30000],
    ['timeline', 'timeline.get', 30000],
    ['journal', 'journal.get', 60000],
    ['overview', 'overview.board', 15000],
  ] as const) {
    clock.advance(73)
    await p.act('tab:' + tab)
    await settle()
    const before = count(name),
      summary = count('overview.summary')
    clock.advance(ms - 1)
    await settle()
    assert.equal(count(name), before, tab)
    clock.advance(1)
    await settle()
    assert.equal(count(name), before + 1, tab)
    assert.equal(count('overview.summary'), summary + ms / 15000)
  }
  p.show(false)
  const n = count('overview.summary')
  clock.advance(60000)
  assert.equal(count('overview.summary'), n)
})
test('時間線與總覽事件配對刷新，錯誤、換期與日誌跳轉失敗時保留控制項', async () => {
  const { api, panel: p, data, count, calls } = fixture()
  api.storage.get = async () => {
    throw Error()
  }
  data['core.features'] = { timeline: true, overview: true, journal: true }
  data['timeline.get'] = Error()
  data['journal.get'] = { projects: [] }
  await p.start(true)
  await settle()
  assert.equal(p.active, 'overview')
  assert.match(p.html(), /暫時讀不到時間線/)
  p.changed('timeline')
  await new Promise((r) => setTimeout(r, 220))
  assert.equal(count('overview.board'), 2)
  await p.act('tab:timeline')
  await settle()
  assert.match(p.html(), /timeline:30m.*暫時無法讀取時間線/)
  data['timeline.get'] = { lanes: [], coverage: [] }
  const n = count('timeline.get')
  p.changed('overview')
  p.changed('timeline')
  await new Promise((r) => setTimeout(r, 220))
  assert.equal(count('timeline.get'), n + 1)
  for (const [tab, range] of [
    ['timeline', '30m'],
    ['journal', 'week'],
  ]) {
    await p.act('tab:' + tab)
    await settle()
    const change = p.act(tab + ':' + range)
    assert.ok(p.html().includes(tab + ':' + range))
    assert.match(p.html(), /bar2.*載入中/)
    await change
    await settle()
    assert.deepEqual(calls.filter((c) => c.name === tab + '.get').at(-1)?.input, { range })
  }
  data['journal.open'] = false
  await p.act(open({ workspaceId: 'w' }))
  assert.deepEqual(calls.at(-1), { name: 'journal.open', input: { workspaceId: 'w' } })
  assert.match(p.html(), /無法開啟工作區/)
  p.show(false)
})
test('每次慢請求完成先畫出新資料，後續請求未完成時仍可見', async () => {
  const { panel: p, data, frames, count } = fixture()
  data['core.features'] = { resources: true }
  const snapshot = rs['resources-busy'].requests['resources.snapshot']
  let finish!: (s: unknown) => void
  const defer = () =>
    new Promise((r) => {
      finish = r
    })
  data['resources.snapshot'] = defer()
  await p.start(true)
  for (let i = 0; i < 3; i++) {
    p.changed('resources')
    await new Promise((r) => setTimeout(r, 210))
    const done = finish
    data['resources.snapshot'] = defer()
    done({ ...snapshot, warnings: ['batch' + i] })
    await settle()
    assert.equal(count('resources.snapshot'), i + 2)
    assert.ok(frames.at(-1)?.includes('batch' + i))
  }
  p.show(false)
  finish(snapshot)
})
test('Skill 載入與重試保留篩選及專案選項', async () => {
  const { panel: p, data } = fixture()
  data['core.features'] = { skills: true }
  await p.start(true)
  await settle()
  await p.act('fold:filters')
  data['skills.snapshot'] = Error()
  const loading = p.act('days:7')
  assert.match(p.html(), /days:7.*aria-expanded="true".*select.*範例專案.*checkbox.*kind:agent.*正在整理/)
  await loading
  await settle()
  assert.match(p.html(), /days:7.*select.*範例專案.*暫時無法讀取Skill/)
  p.show(false)
})
