// 第二版待實作（stub，由 worker 取代）：手機 功能的背景程式。
import type { WorkerFeature } from '../../contracts/feature'

export const mobileFeature: WorkerFeature = {
  id: 'mobile',
  settingKey: 'features.mobile',
  start() {
    return { dispose() {} }
  }
}
