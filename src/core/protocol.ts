// 契約（主管定案，worker 不得修改）：側邊欄外殼（src/panel.tsx）與背景程式之間的共用請求。
// 各功能自己的請求寫在 src/features/<id>/protocol.ts，用同樣的 module augmentation 合併，
// 名稱一律以 `<featureId>.` 開頭，避免互相衝突。
import type { FeatureId } from '../contracts/feature'

export {}

export type EnabledFeatures = Record<FeatureId, boolean>

export interface OverviewSummary {
  /** 需要人處理的 Agent 數（Orca 的 blocked、waiting 或 permission），包含派工。 */
  waiting: number
  /** 工作中的列數：自己開的 Agent 各算一個；主管底下有派工在跑時，主管連同派工只算一個。 */
  working: number
  /** 已完成且使用者還沒看過的 Agent 數（逐個 Agent 判斷）。派工正常完成不算在內，改收進總覽的派工區。 */
  unread: number
  /** 本機工作區的背景執行列數；與 Agent 狀態分開計算，不計入 working。 */
  background: number
  backgroundUnavailable?: boolean
}

declare module 'orca' {
  interface PluginRequests {
    /** 目前開啟的功能（由 src/worker.ts 依設定回答）。 */
    'core.features': { output: EnabledFeatures }
    /** 側邊欄最上方固定顯示的摘要（由 overview 功能回答；overview 關閉時外殼不呼叫）。 */
    'overview.summary': { output: OverviewSummary }
  }
  interface PluginPanelEvents {
    'core.featuresChanged': EnabledFeatures
    /** overview 功能在摘要變化時發送。 */
    'overview.summaryChanged': OverviewSummary
  }
}
