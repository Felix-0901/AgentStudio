// 待實作（由負責 Agent Team 資料層的 worker 取代）。契約：src/contracts/feature.ts、src/contracts/public-snapshot.ts
import type { WorkerFeature } from '../contracts/feature'

export const studioFeature: WorkerFeature = {
  id: 'studio',
  settingKey: 'features.studio',
  start: () => ({ dispose: () => undefined })
}
