// Adapted from Juanpe/orca-pit-wall @ 8609658bdecce832b95316d4756bf8a60584dd14 (MIT, licenses/pit-wall.txt)
import { set } from 'orca'
import { focus } from './tab'
import { classifyAgents, summarize, type Observation } from './model'
import type { Board, PullList } from './protocol'

const now = Date.now()
const waiting: Observation = { workspaceId: 'one', terminalId: 'term', title: '商店 / 結帳流程', detail: 'Codex',
  state: 'waiting', stateStartedAt: now - 180_000, unread: true }
const unread: Observation = { workspaceId: 'three', title: '商店 / 訂單測試', detail: 'Claude',
  state: 'done', stateStartedAt: now - 60_000, unread: true }
const working: Observation = { workspaceId: 'two', title: '品牌網站 / 頁面排版', detail: 'Gemini',
  state: 'working', stateStartedAt: now - 600_000, unread: false }
const idle: Observation = { workspaceId: 'four', title: '文件 / 閒置範例', detail: 'Codex',
  state: 'done', stateStartedAt: now, unread: false }
const site: Board['background'][number] = { state: 'background', workspaceId: 'two', title: working.title,
  kind: '網站', count: 1, port: 5173, startedAt: now - 180_000 }
const prs: PullList = {
  rows: [{ workspaceId: 'one', title: '#42 結帳流程', detail: '檢查失敗', failing: true }],
  truncated: true
}

function scenario(input: Observation[], background: Board['background'] = [], links: PullList = { rows: [], truncated: false }) {
  const agents = classifyAgents(input)
  const spaces = [...new Map(input.map(a => [a.workspaceId, a])).values()].map(({ workspaceId, title }) =>
    ({ workspaceId, title, state: 'idle' as const, detail: '' }))
  const board: Board = { agents, spaces, background, partial: false }
  return {
    results: { 'workspace.list': { workspaces: [], truncated: false } },
    requests: {
      'overview.board': board,
      'overview.summary': summarize(agents, background),
      'overview.prs': links
    },
    persisted: { plugin: { selectedTab: 'overview' } }
  }
}

const overview = scenario([
  { ...waiting, dispatched: true, parent: working }, unread, working, idle,
  { ...working, detail: 'Codex', dispatched: true, parent: working },
  { ...working, detail: 'Claude', dispatched: true, parent: working },
  { ...idle, dispatched: true, parent: unread },
  { ...idle, interrupted: true, dispatched: true, parent: unread }
], [site], prs)

const long = { ...working, stateStartedAt: now - 7_300_000 }
export const scenarios = {
  'overview-default': overview,
  'overview-focus-working': {
    ...overview,
    requests: { ...overview.requests, 'overview.board': () => {
      set(focus, 'working')
      return overview.requests['overview.board']
    } }
  },
  'overview-empty': scenario([]),
  'overview-waiting': scenario([waiting, unread, working, idle], [site], prs),
  'overview-background': scenario([long, { ...long, dispatched: true, workspaceId: 'one', title: waiting.title }, idle], [site,
    { state: 'background', workspaceId: 'four', title: idle.title, kind: '監看', count: 1, startedAt: now - 600_000 },
    { state: 'background', workspaceId: 'three', title: unread.title, kind: '容器', count: 2, startedAt: now - 3_600_000 }
  ])
}
