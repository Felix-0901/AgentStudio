// 待實作（由負責 cleanup 的 worker 取代）。契約：src/contracts/feature.ts
import type { WorkerFeature } from '../../contracts/feature'

export const cleanupFeature: WorkerFeature = {
  id: 'cleanup',
  settingKey: 'features.cleanup',
  start: () => ({ dispose: () => undefined })
}
