// Adapted from brodesigns/orca-session-check @ bb2f77a243cbace5cd3ef120475c281a67b925ae (MIT, licenses/session-check.txt)
export const scenarios = {
  'cleanup-dirty': {
    results: { 'workspace.list': { workspaces: [], truncated: false } },
    requests: {
      'cleanup.scan': {
        at: Date.now(), truncated: false,
        rows: [
          { workspaceId: 'two', title: '文件', reasons: [], secrets: [] },
          { workspaceId: 'one', title: '結帳流程', reasons: ['2 個檔案未提交', '疑似機密檔案 1 個'], secrets: ['.env.local'] },
          { workspaceId: 'three', title: '首頁排版', reasons: ['1 筆未推送', 'Agent 工作中'], secrets: [] }
        ]
      }
    },
    persisted: { plugin: { selectedTab: 'cleanup' } }
  }
}
