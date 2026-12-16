// Adapted from Juanpe/orca-pit-wall @ 8609658bdecce832b95316d4756bf8a60584dd14 (MIT, licenses/pit-wall.txt)
import type { Board } from './protocol'
const board: Board = {
  agents: [
    { workspaceId: 'one', terminalId: 'term', title: 'Codex', detail: '結帳流程', state: 'waiting' },
    { workspaceId: 'two', title: 'Claude', detail: '頁面排版', state: 'working' }
  ],
  spaces: [{ workspaceId: 'one', title: '結帳流程', detail: 'checkout', state: 'waiting' }],
  partial: false
}

export const scenarios = {
  'overview-waiting': {
    results: { 'workspace.list': { workspaces: [], truncated: false } },
    requests: {
      'overview.board': board,
      'overview.summary': { waiting: 1, working: 1, unread: 0 },
      'overview.prs': {
        rows: [{ workspaceId: 'one', title: '#42 結帳流程', detail: '檢查失敗', failing: true }],
        truncated: true
      }
    },
    persisted: { plugin: { selectedTab: 'overview' } }
  }
}
