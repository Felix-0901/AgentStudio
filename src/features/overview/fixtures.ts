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
  sites: [{ state: 'site', workspaceId: 'two', title: '品牌網站 / 頁面排版', command: 'vite', port: 5173 }],
  spaces: agents.map(({ workspaceId, title, state }) => ({ workspaceId, title, state, detail: '' })),
  partial: false
}

export const scenarios = {
  'overview-waiting': {
    results: { 'workspace.list': { workspaces: [], truncated: false } },
    requests: {
      'overview.board': board,
      'overview.summary': { waiting: 1, working: 1, unread: 1, sites: 1 },
      'overview.prs': {
        rows: [{ workspaceId: 'one', title: '#42 結帳流程', detail: '檢查失敗', failing: true }],
        truncated: true
      }
    },
    persisted: { plugin: { selectedTab: 'overview' } }
  }
}
