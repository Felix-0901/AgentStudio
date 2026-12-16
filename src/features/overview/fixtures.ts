// Adapted from Juanpe/orca-pit-wall @ 8609658bdecce832b95316d4756bf8a60584dd14 (MIT, licenses/pit-wall.txt)
import type { Board } from './protocol'
const now = Date.now()
const agents: Board['agents'] = [
  { workspaceId: 'one', terminalId: 'term', title: '商店 / 結帳流程', detail: 'Codex',
    state: 'waiting', stateStartedAt: now - 180_000, taskTitle: '確認付款方式' },
  { workspaceId: 'three', title: '商店 / 訂單測試', detail: 'Claude',
    state: 'unread', stateStartedAt: now - 60_000, taskTitle: '補齊退款測試' },
  { workspaceId: 'two', title: '品牌網站 / 頁面排版', detail: 'Gemini',
    state: 'working', stateStartedAt: now - 600_000, taskTitle: '調整首頁版面' },
  { workspaceId: 'four', title: '文件 / 閒置範例', detail: 'Codex', state: 'idle', stateStartedAt: now }
]
const board: Board = {
  agents,
  background: [{ state: 'background', workspaceId: 'two', title: '品牌網站 / 頁面排版', kind: '網站', count: 1, port: 5173, startedAt: now - 180_000 }],
  spaces: agents.map(({ workspaceId, title, state }) => ({ workspaceId, title, state, detail: '' })),
  partial: false
}

const long = { ...agents[2], stateStartedAt: now - 7_300_000 }
const active: Board = {
  ...board,
  agents: [long, { ...long, dispatched: true, workspaceId: 'one', title: agents[0].title }, agents[3]],
  background: [...board.background,
    { state: 'background', workspaceId: 'four', title: agents[3].title, kind: '監看', count: 1, startedAt: now - 600_000 },
    { state: 'background', workspaceId: 'three', title: agents[1].title, kind: '容器', count: 2, startedAt: now - 3_600_000 }]
}

export const scenarios = {
  'overview-background': {
    results: { 'workspace.list': { workspaces: [], truncated: false } },
    requests: {
      'overview.board': active,
      'overview.summary': { waiting: 0, working: 2, unread: 0, background: 3 },
      'overview.prs': { rows: [], truncated: false }
    },
    persisted: { plugin: { selectedTab: 'overview' } }
  },
  'overview-waiting': {
    results: { 'workspace.list': { workspaces: [], truncated: false } },
    requests: {
      'overview.board': board,
      'overview.summary': { waiting: 1, working: 1, unread: 1, background: 1 },
      'overview.prs': {
        rows: [{ workspaceId: 'one', title: '#42 結帳流程', detail: '檢查失敗', failing: true }],
        truncated: true
      }
    },
    persisted: { plugin: { selectedTab: 'overview' } }
  }
}
