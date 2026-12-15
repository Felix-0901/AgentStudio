// 待實作（由負責 resources 的 worker 取代）。契約：src/contracts/feature.ts
import type { WorkerFeature } from '../../contracts/feature'

export const resourcesFeature: WorkerFeature = {
  id: 'resources',
  settingKey: 'features.resources',
  start: () => ({ dispose: () => undefined })
}
