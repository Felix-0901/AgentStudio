// 契約（主管定案，worker 不得修改）：每個功能模組在背景程式裡的生命週期。
// src/worker.ts 依設定開關呼叫 start()，關閉或外掛停止時呼叫 dispose()。
import type { OrcaWorkerApi } from 'orca/worker'

export type FeatureId = 'overview' | 'timeline' | 'resources' | 'cleanup' | 'skills' | 'journal' | 'studio'

export interface FeatureHandle {
  /** 停止取樣、計時器、伺服器，並解除所有 panels.handle / events.on / commands.register。 */
  dispose(): void | Promise<void>
}

export interface WorkerFeature {
  id: FeatureId
  /** 對應 orca-plugin.json 的 settings key，值為 false 時不啟動。 */
  settingKey: `features.${FeatureId}`
  start(orca: OrcaWorkerApi): FeatureHandle | Promise<FeatureHandle>
}
