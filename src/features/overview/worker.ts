// 待實作（由負責 overview 的 worker 取代）。契約：src/contracts/feature.ts
import type { WorkerFeature } from '../../contracts/feature'

export const overviewFeature: WorkerFeature = {
  id: 'overview',
  settingKey: 'features.overview',
  start: () => ({ dispose: () => undefined })
}
