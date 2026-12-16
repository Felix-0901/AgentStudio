// 第二版待實作（stub，由 worker 取代）：Skill 分頁。
import { Text, type PanelContext, type ReadonlyAtom } from 'orca'

/** 選擇性：分頁被選中（selected 讀到 'skills'）且側邊欄可見時才刷新。 */
export function setupTab(_ctx: PanelContext, _selected?: ReadonlyAtom<string>): void {}

export default function SkillsTab() {
  return <Text muted>準備中…</Text>
}
