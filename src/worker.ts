// 外掛背景程式入口（主管維護）。依設定開關各功能模組，並回答側邊欄外殼的共用請求。
import type { OrcaWorkerApi } from 'orca/worker'
import type { FeatureHandle, FeatureId, WorkerFeature } from './contracts/feature'
import type { EnabledFeatures } from './core/protocol'
import { cleanupFeature } from './features/cleanup/worker'
import { overviewFeature } from './features/overview/worker'
import { resourcesFeature } from './features/resources/worker'
import { studioFeature } from './studio/worker'

const FEATURES: readonly WorkerFeature[] = [overviewFeature, resourcesFeature, cleanupFeature, studioFeature]

const running = new Map<FeatureId, FeatureHandle>()
let reconciling: Promise<void> = Promise.resolve()

async function readEnabled(orca: OrcaWorkerApi): Promise<EnabledFeatures> {
  const all = await orca.settings.get()
  const enabled = {} as EnabledFeatures
  for (const feature of FEATURES) enabled[feature.id] = all[feature.settingKey] !== false
  return enabled
}

async function reconcile(orca: OrcaWorkerApi): Promise<EnabledFeatures> {
  const enabled = await readEnabled(orca)
  for (const feature of FEATURES) {
    const handle = running.get(feature.id)
    if (enabled[feature.id] && !handle) {
      try {
        running.set(feature.id, await feature.start(orca))
      } catch (error) {
        orca.log(`[${feature.id}] start failed: ${(error as Error).message}`)
      }
    } else if (!enabled[feature.id] && handle) {
      running.delete(feature.id)
      try {
        await handle.dispose()
      } catch (error) {
        orca.log(`[${feature.id}] dispose failed: ${(error as Error).message}`)
      }
    }
  }
  return enabled
}

function queueReconcile(orca: OrcaWorkerApi): Promise<EnabledFeatures> {
  const next = reconciling.then(() => reconcile(orca))
  reconciling = next.then(
    () => undefined,
    () => undefined
  )
  return next
}

export default function activate(orca: OrcaWorkerApi): void {
  orca.panels.handle('core.features', () => readEnabled(orca))
  orca.settings.onDidChange(() => {
    void queueReconcile(orca).then((enabled) => orca.panels.post('core.featuresChanged', enabled))
  })
  void queueReconcile(orca)
}

export async function deactivate(): Promise<void> {
  const handles = [...running.values()]
  running.clear()
  await Promise.allSettled(handles.map((handle) => handle.dispose()))
}
