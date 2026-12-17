// 外掛背景程式入口（主管維護）。依設定開關各功能模組，並回答側邊欄外殼的共用請求。
import type { OrcaWorkerApi } from 'orca/worker'
import type { FeatureHandle, FeatureId, WorkerFeature } from './contracts/feature'
import type { EnabledFeatures } from './core/protocol'
import { cleanupFeature } from './features/cleanup/worker'
import { overviewFeature } from './features/overview/worker'
import { resourcesFeature } from './features/resources/worker'
import { skillsFeature } from './features/skills/worker'
import { timelineFeature } from './features/timeline/worker'
import { journalFeature } from './features/journal/worker'

// Agent Team 畫面（src/studio/、viewer/）延後到重新設計多種場景時再啟用，第一版不載入。
const FEATURES: readonly WorkerFeature[] = [overviewFeature, timelineFeature, resourcesFeature, cleanupFeature, skillsFeature, journalFeature]

const running = new Map<FeatureId, FeatureHandle>()
let reconciling: Promise<void> = Promise.resolve()
let stopped = false

async function readEnabled(orca: OrcaWorkerApi): Promise<EnabledFeatures> {
  const all = await orca.settings.get()
  const enabled = {} as EnabledFeatures
  for (const feature of FEATURES) enabled[feature.id] = all[feature.settingKey] !== false
  enabled.studio = false
  return enabled
}

async function reconcile(orca: OrcaWorkerApi): Promise<EnabledFeatures> {
  const enabled = await readEnabled(orca)
  for (const feature of FEATURES) {
    const handle = running.get(feature.id)
    if (stopped) break
    if (enabled[feature.id] && !handle) {
      try {
        const started = await feature.start(orca)
        // deactivate() 可能在 start() 進行中發生：這時直接釋放，不再登記。
        if (stopped) await started.dispose()
        else running.set(feature.id, started)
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
  const fail = (error: unknown) => orca.log(`[core] reconcile failed: ${(error as Error).message}`)
  orca.settings.onDidChange(() => {
    void queueReconcile(orca)
      .then((enabled) => orca.panels.post('core.featuresChanged', enabled))
      .catch(fail)
  })
  void queueReconcile(orca).catch(fail)
}

export async function deactivate(): Promise<void> {
  stopped = true
  await reconciling
  const handles = [...running.values()]
  running.clear()
  await Promise.allSettled(handles.map((handle) => handle.dispose()))
}
