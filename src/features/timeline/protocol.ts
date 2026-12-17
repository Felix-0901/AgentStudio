// 契約（主管定案，worker 不得修改）：時間線功能在背景程式與側邊欄之間的資料格式。
// 背景程式從外掛啟動起記錄每個 Agent 的狀態變化，存在外掛自己的儲存空間，保留 7 天。
import type { Target } from '../overview/protocol'

/** 側邊欄能選的時間範圍。today＝本機時區今天 00:00 到現在。 */
export type TimelineRange = '30m' | '2h' | 'today'

/** 一段已知狀態。end 為 null 表示到現在仍是這個狀態。waiting 含 Orca 的 blocked／waiting／permission。 */
export type Span = { state: 'working' | 'waiting'; start: number; end: number | null }

/** 時間點標記：Agent 結束的那一刻。interrupted＝Orca 回報失敗、取消或中斷。 */
export type Mark = { at: number; kind: 'done' | 'interrupted' }

/**
 * 一個 Agent 的一條時間帶。workspaceId／terminalId 與 overview.board 的 Target 同一套 id，
 * 側邊欄用它把時間帶對到總覽的列，再用 overview.board 的 parentId 把派工縮排到主管底下。
 * 只回傳在範圍內有 span 或 mark 的 Agent。
 */
export type Lane = Target & {
  /** 最後一次看到的顯示名稱（工作區 / 分支）。Agent 已不在總覽時用它顯示。 */
  title: string
  /** 依 start 排序、彼此不重疊，已裁切到查詢範圍內。 */
  spans: Span[]
  marks: Mark[]
  /** 目前的狀態；已結束或查不到為 null。 */
  current: 'working' | 'waiting' | null
}

export type Timeline = {
  range: TimelineRange
  /** 查詢範圍的起訖（epoch ms），側邊欄用來畫時間軸。 */
  from: number
  to: number
  /**
   * 外掛有在記錄的時段，已裁切到範圍內、依時間排序。不在這些時段裡的部分沒有紀錄，側邊欄畫成斜紋；
   * 在時段內但沒有 span 的部分是「有紀錄、沒在工作」，畫成平的底色。
   */
  coverage: { start: number; end: number }[]
  lanes: Lane[]
  /** 儲存空間無法讀寫（例如使用者還沒同意 storage 權限）時為 true；仍回傳記憶體裡的紀錄。 */
  memoryOnly: boolean
}

declare module 'orca' {
  interface PluginRequests {
    'timeline.get': { input: { range: TimelineRange }; output: Timeline }
  }
  interface PluginPanelEvents {
    /** 有新的狀態變化時發送（最多每秒一次）。 */
    'timeline.changed': null
  }
}
