// 契約（主管定案，worker 不得修改）：送到 Agent Team 畫面（本機網頁、Orca 分頁、OBS）的唯一資料格式。
//
// 隱私規則：這裡的每個欄位都是白名單。不得新增任何能放任意字串的欄位。
// 不得出現：prompt、AI 回覆、終端內容、程式碼、工具參數與結果、任務或 Agent 標題、
// 檔名與路徑、分支名稱、專案或客戶名稱、主機名稱、Orca 內部 id、金鑰與憑證。
// id 一律是背景程式隨機產生、只在記憶體對照的匿名代號，不能由真實 id 推回。

export const PUBLIC_SNAPSHOT_VERSION = 1 as const

/** 只依 Orca 回報的 agent 種類對應；不認得的一律 'other'。 */
export type AgentVendor = 'claude' | 'codex' | 'gemini' | 'other'

/** 有資料支持才填 lead／worker／subagent；不確定一律 'unknown'。單獨工作、不屬於派工的填 'solo'。 */
export type AgentRole = 'lead' | 'worker' | 'subagent' | 'solo' | 'unknown'

/**
 * working：工作中。waiting：需要人（Orca 的 blocked 或 waiting）。idle：閒置。
 * done：任務完成回報。failed：任務失敗回報。released：worker 已釋放（即將離場）。
 */
export type AgentState = 'working' | 'waiting' | 'idle' | 'done' | 'failed' | 'released'

/** 只有派工資料明確標示時才填；第一版可一律留空陣列。 */
export type AgentTag = 'discussion' | 'review'

export interface PublicAgent {
  /** 匿名代號，例如 "a3"。同一個 Agent 在背景程式存活期間保持不變。 */
  id: string
  vendor: AgentVendor
  role: AgentRole
  state: AgentState
  /** 進入目前 state 的時間（epoch ms）。 */
  stateSince: number
  /** 第一次被看到的時間（epoch ms）。 */
  firstSeenAt: number
  /** 所屬團隊的匿名代號；不屬於任何派工批次的 solo Agent 用 null。 */
  teamId: string | null
  /** 有資料支持的上層 Agent 匿名代號，否則 null。 */
  parentId: string | null
  tags: AgentTag[]
}

export interface PublicTeam {
  /** 匿名代號，例如 "t1"。 */
  id: string
  /** 背景程式產生的顯示名稱，只能是 "Team 1"、"Team 2" 這種流水號。 */
  label: string
  /** 主管身分是否有資料支持；false 時畫面顯示「主管未知」。 */
  leadKnown: boolean
}

export interface PublicCounts {
  working: number
  waiting: number
  idle: number
  done: number
  failed: number
}

export interface PublicSnapshot {
  version: typeof PUBLIC_SNAPSHOT_VERSION
  /** epoch ms */
  generatedAt: number
  teams: PublicTeam[]
  agents: PublicAgent[]
  counts: PublicCounts
}

// 本機網頁介面（studio 背景程式提供，viewer 使用）：
//   GET /                 → viewer/index.html（其餘靜態檔照 viewer/ 目錄提供，只限白名單副檔名）
//   GET /api/snapshot     → PublicSnapshot（JSON，Cache-Control: no-store）
//   GET /api/events       → text/event-stream；每次變化送 `event: snapshot` + `data: <PublicSnapshot JSON>`，
//                           每 15 秒送一行註解保持連線
//   只綁定 127.0.0.1；只接受 GET；Host 必須是 127.0.0.1:<port> 或 localhost:<port>；不送 CORS 標頭。
//   viewer 加上 `?demo=1` 時不連 /api，改載入 viewer/fixtures/demo-snapshot.json 並在本機模擬狀態變化。
