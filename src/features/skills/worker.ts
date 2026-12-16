// 第二版待實作（stub，由 worker 取代）：Skill 功能的背景程式。
import type { WorkerFeature } from '../../contracts/feature'

export const skillsFeature: WorkerFeature = {
  id: 'skills',
  settingKey: 'features.skills',
  start() {
    return { dispose() {} }
  }
}
