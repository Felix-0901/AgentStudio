// 右側邊欄外殼（主管維護）：最上方固定顯示「等你 / 完成未讀 / Agent 工作中 / 背景執行」，按一下只看該類，再按一次回到總覽；下面用分頁切換各功能。
// 各分頁的內容由 src/features/<id>/tab.tsx 提供：default export 元件，選擇性 export setupTab(ctx, selectedTab)；
// selectedTab 是目前選中的分頁 id，分頁沒被選中時可以略過刷新。
import { atom, Button, Heading, plugin, read, Row, set, Stack, Tab, Tabs, Text, type PanelContext } from 'orca'
import type { EnabledFeatures } from './core/protocol'
import CleanupTab, { setupTab as setupCleanup } from './features/cleanup/tab'
import OverviewTab, { clearFocus, focus, focusState, icons, labels, summary, summaryStates, setupTab as setupOverview } from './features/overview/tab'
import ResourcesTab, { setupTab as setupResources } from './features/resources/tab'
import SkillsTab, { setupTab as setupSkills } from './features/skills/tab'

const features = atom<EnabledFeatures | null>(null)
/** 使用者最後選的分頁（跨面板保存）。 */
const selectedTab = atom('selectedTab', 'overview', { persist: 'plugin' })
/** 實際顯示的分頁：selectedTab 被關掉時改用第一個開著的分頁。各分頁用它判斷要不要刷新。 */
const activeTab = atom<string>('overview')
const TAB_ORDER = ['overview', 'resources', 'cleanup', 'skills'] as const

function applyFeatures(next: EnabledFeatures): void {
  set(features, next)
  const preferred = read(selectedTab)
  const open = TAB_ORDER.filter((id) => next[id])
  set(activeTab, open.includes(preferred as (typeof TAB_ORDER)[number]) ? preferred : (open[0] ?? preferred))
}

function selectTab(value: string): void {
  // 從其他分頁切回總覽時一律回到完整總覽；聚焦只由上方按鈕觸發。
  if (value === 'overview' && read(activeTab) !== 'overview') clearFocus()
  set(selectedTab, value)
  set(activeTab, value)
}

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(
    plugin.on('core.featuresChanged', applyFeatures),
    plugin.on('overview.summaryChanged', (next) => set(summary, next))
  )
  void plugin.request('core.features').then(applyFeatures)
  setupOverview?.(ctx, activeTab)
  setupResources?.(ctx, activeTab)
  setupCleanup?.(ctx, activeTab)
  setupSkills?.(ctx, activeTab)
}

export default function Panel() {
  const enabled = read(features)
  const counts = read(summary)
  const focused = read(focus)
  if (!enabled) return <Text muted>載入中…</Text>

  const tabs = [
    enabled.overview && (
      <Tab value="overview" label="總覽" icon="layers">
        <OverviewTab />
      </Tab>
    ),
    enabled.resources && (
      <Tab value="resources" label="資源" icon="gauge">
        <ResourcesTab />
      </Tab>
    ),
    enabled.cleanup && (
      <Tab value="cleanup" label="收尾" icon="branch">
        <CleanupTab />
      </Tab>
    ),
    enabled.skills && (
      <Tab value="skills" label="Skill" icon="puzzle">
        <SkillsTab />
      </Tab>
    )
  ].filter(Boolean)

  return (
    <Stack gap="md">
      <Heading>Agent Studio</Heading>
      {enabled.overview && (
        <Row gap="xs">
          {summaryStates.map(state => {
            const count = counts?.[state]
            const unavailable = count == null || (state === 'background' && counts?.backgroundUnavailable)
            return <Button key={state} variant={focused === state ? 'solid' : 'outline'} size="sm" icon={icons[state]}
              tooltip={labels[state] + (focused === state ? '（再按一次回到總覽）' : '')}
              tone={state === 'waiting' && (count ?? 0) > 0 ? 'warning' : 'neutral'}
              onPress={() => { selectTab('overview'); focusState(state) }}>
              {unavailable ? '—' : String(count)}
            </Button>
          })}
        </Row>
      )}
      {tabs.length === 0 ? (
        <Text muted>所有分頁都已在設定中關閉。</Text>
      ) : (
        <Tabs label="功能" value={read(activeTab)} onChange={selectTab}>
          {tabs}
        </Tabs>
      )}
    </Stack>
  )
}
