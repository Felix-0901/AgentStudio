// 待實作（由負責 resources 的 worker 取代）。default export 分頁元件，選擇性 export setupTab(ctx)。
import { Text, type PanelContext } from 'orca'

export function setupTab(_ctx: PanelContext): void {}

export default function Tab() {
  return <Text muted>開發中</Text>
}
