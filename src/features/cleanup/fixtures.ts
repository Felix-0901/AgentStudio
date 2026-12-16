// Adapted from brodesigns/orca-session-check @ bb2f77a243cbace5cd3ef120475c281a67b925ae (MIT, licenses/session-check.txt)
import type { Scan } from './protocol'

export const scenarios = {
  'cleanup-dirty': {
    results: { 'workspace.list': { workspaces: [], truncated: false } },
    requests: {
      'core.features': { cleanup: true, overview: false, resources: false, skills: false, studio: false },
      'cleanup.scan': {
        at: Date.now(), truncated: true,
        rows: [
          { workspaceId: 'two', title: '文件', agent: null, reasons: [], secrets: [] },
          { workspaceId: 'one', title: '結帳流程', agent: 'working', reasons: ['2 個檔案未提交', '疑似機密檔案 1 個'], secrets: ['private/.env.local'] },
          { workspaceId: 'three', title: '首頁排版', agent: 'working', reasons: ['1 筆未推送'], secrets: [] },
          { workspaceId: 'four', title: '範例工作樹', agent: 'waiting', reasons: [], secrets: [] },
          { workspaceId: 'five', title: '後台', agent: null, reasons: ['5 個檔案未提交'], secrets: [] },
          { workspaceId: 'six', title: '工具', agent: null, reasons: ['7 筆未推送'], secrets: [] },
          { workspaceId: 'seven', title: '新分支', agent: null, reasons: ['未推送數未知'], secrets: [] }
        ]
      } satisfies Scan
    },
    persisted: { plugin: { selectedTab: 'cleanup' } }
  }
}
