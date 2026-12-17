// 契約（主管定案，worker 不得修改）：工作日誌在背景程式與側邊欄之間的資料格式。
// 資料來源：Orca 的 Agent Session History（agent.listSessions）與各本機工作區的 git log。
// 對話與提交分開列，不推論哪個提交是哪個 Agent 做的。

/** today＝本機時區今天 00:00 起；week＝本機時區本週一 00:00 起。 */
export type JournalRange = 'today' | 'week'

/** 每個來源的讀取結果。ok＝讀到了（可能是 0 筆）；truncated＝讀到但有截斷；unsupported＝這版 Orca 沒有這個 API；unavailable＝暫時讀不到或是遠端主機。 */
export type SourceStatus = 'ok' | 'truncated' | 'unsupported' | 'unavailable'

export type JournalSession = {
  /** Orca 回報的 Agent 種類，例如 claude、codex、antigravity；不認得就原樣顯示。 */
  agent: string
  /** Orca 的對話標題（可能是第一句話的開頭），已截到 80 字以內。 */
  title: string
  branch: string | null
  /** 對話建立時間；Orca 沒給時為 null。 */
  start: number | null
  updated: number
  running: boolean
  /** 可跳轉的工作區；找不到對應工作區時為 null。 */
  workspaceId: string | null
}

export type JournalCommit = {
  /** 7 碼短 SHA，只用來去重與當 key。 */
  sha: string
  /** commit 訊息第一行，已截到 80 字以內。 */
  subject: string
  /** committer 時間（epoch ms）。 */
  at: number
  /** 在哪個工作區的分支上看到；同一個 SHA 只列一次。 */
  workspaceId: string
  branch: string | null
}

export type JournalProject = {
  /** 用 project.list 的名稱；沒有專案歸屬的資料夾用資料夾名稱。 */
  name: string
  /** 點專案列時跳轉的工作區（最近有活動的那個）；沒有則為 null。 */
  workspaceId: string | null
  remote: boolean
  /** 依 updated 由新到舊。 */
  sessions: JournalSession[]
  /** 依 at 由新到舊。 */
  commits: JournalCommit[]
  sessionsStatus: SourceStatus
  commitsStatus: SourceStatus
}

export type Journal = {
  range: JournalRange
  from: number
  /** 依最近活動由新到舊；範圍內完全沒有活動的專案不列。遠端專案即使讀不到也列出，狀態標 unavailable。 */
  projects: JournalProject[]
  at: number
}

declare module 'orca' {
  interface PluginRequests {
    'journal.get': { input: { range: JournalRange }; output: Journal }
    'journal.open': { input: { workspaceId: string }; output: boolean }
  }
  interface PluginPanelEvents {
    'journal.changed': null
  }
}
