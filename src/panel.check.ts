// `orca plugin check` 的情境入口（主管維護）。Orca 只讀這個檔，會排除其他 *.check.ts，
// 所以各功能把情境放在 src/features/<id>/fixtures.ts 的具名匯出 `scenarios`。
import { defineCheck } from 'orca/testing'
import { scenarios as cleanupScenarios } from './features/cleanup/fixtures'
import { scenarios as mobileScenarios } from './features/mobile/fixtures'
import { scenarios as overviewScenarios } from './features/overview/fixtures'
import { scenarios as resourcesScenarios } from './features/resources/fixtures'
import { scenarios as skillsScenarios } from './features/skills/fixtures'

export default defineCheck({
  empty: {},
  ...overviewScenarios,
  ...resourcesScenarios,
  ...cleanupScenarios,
  ...skillsScenarios,
  ...mobileScenarios
})
