// Build alongside index.html with esbuild preview/main.ts --bundle --outfile=preview/bundle.js
import { scenarios as resources } from '../src/features/resources/fixtures'
import { scenarios as cleanup } from '../src/features/cleanup/fixtures'
import { scenarios as skills } from '../src/features/skills/fixtures'
import { scenarios as overview } from '../src/features/overview/fixtures'
const params = new URLSearchParams(location.search)
document.documentElement.className = params.get('theme') || 'dark'
const tab = params.get('tab') || 'overview',
  state = params.get('state'),
  empty = state === 'empty'
const now = Date.now(),
  from = now - 7200000
const source = overview[empty ? 'overview-empty' : 'overview-waiting'].requests
const board = source['overview.board']
const parent = board.agents.find((a) => a.state === 'working')
if (parent) {
  parent.description = '派工 2 個工作中'
  board.agents.push(
    ...['介面', '審查'].map((title, i) => ({
      ...parent,
      id: 10 + i,
      title,
      workspaceId: 'sub' + i,
      parentId: parent.id,
      description: '',
      dispatched: true,
      state: 'delegated' as const,
      dispatchState: 'working' as const,
    })),
  )
}
const lanes = board.agents.map((a, i) => ({
  ...a,
  current:
    a.state === 'waiting' || a.state === 'working' || a.dispatched
      ? a.state === 'waiting'
        ? 'waiting'
        : 'working'
      : null,
  spans: [
    { state: 'working', start: from + 1200000 + i * 450000, end: i < 2 || i === 3 ? now - 1200000 : null },
    ...(!i ? [{ state: 'waiting', start: now - 1200000, end: null }] : []),
  ],
  marks: i === 1 || i === 3 ? [{ at: now - 1200000, kind: i === 1 ? 'done' : 'interrupted' }] : [],
}))
const sample = resources['resources-busy'].requests['resources.snapshot']
sample.machines = [
  { ...sample.machines[0], pressure: null, cpuTrend: '▂▃▂▄▅▂▃▄▅▅▄▃▃▅▇▆▄▃▅▂▃▄▂▅▃▂▄▄▃▅' },
  sample.machines[2],
]
sample.warnings = []
const session = { workspaceId: 'web', agent: 'Other', updated: now, title: '修導覽列' }
const data: Record<string, unknown> = {
  ...source,
  'timeline.get': { lanes, from, to: now, coverage: [{ start: from + 1000000, end: now }] },
  'journal.get': {
    projects: empty
      ? []
      : ['web-app', 'api-server', 'build-server'].map((name, i) => ({
          name,
          workspaceId: i === 2 ? null : name,
          remote: i === 2,
          sessionsStatus: i === 2 ? 'unavailable' : 'ok',
          commitsStatus: i === 2 ? 'unavailable' : 'ok',
          sessions:
            i === 2 ? [] : ['修導覽列', '登入頁', '表單驗證', '其他'].map((title) => ({ ...session, title })),
          commits: i
            ? []
            : ['導覽列跑版', '表單驗證', '檢查', '更新'].map((subject) => ({
                subject,
                at: now,
                workspaceId: 'web',
              })),
        })),
  },
  'cleanup.scan': empty
    ? { rows: [], at: now }
    : { ...cleanup['cleanup-dirty'].requests['cleanup.scan'], truncated: false },
  'skills.snapshot': {
    ...skills[empty ? 'skills-empty' : 'skills-used'].requests['skills.snapshot'],
    partial: false,
  },
  'resources.snapshot': empty ? { machines: [], loads: [], warnings: [] } : sample,
}
const api = {
  storage: { get: async () => tab, set: async () => {} },
  settings: { get: async () => 5 },
  plugin: {
    on() {},
    async request(name: string) {
      if (name === 'core.features')
        return Object.fromEntries(
          ['overview', 'timeline', 'resources', 'cleanup', 'skills', 'journal'].map((k) => [k, true]),
        )
      if (state === 'error') throw Error('fixture')
      if (state === 'loading') return new Promise(() => {})
      if (name.endsWith('.open')) return true
      return data[name]
    },
  },
}
globalThis.orca = api as unknown as typeof orca
void import('../src/panel/main').then(() =>
  setTimeout(() => {
    if (tab === 'journal') document.querySelector<HTMLButtonElement>('.journal button')?.click()
    if (state === 'focus') document.querySelector<HTMLButtonElement>('[data-action="focus:working"]')?.click()
  }, 0),
)
