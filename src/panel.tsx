// 右側邊欄外殼（主管維護）：最上方固定顯示「等你 / 工作中 / 完成未讀」，下面用分頁切換各功能。
// 各分頁的內容由 src/features/<id>/tab.tsx 提供：default export 元件，選擇性 export setupTab(ctx, selectedTab)；
// selectedTab 是目前選中的分頁 id，分頁沒被選中時可以略過刷新。
import { atom, Badge, Heading, plugin, read, Row, set, Stack, Tab, Tabs, Text, type PanelContext } from 'orca'
import type { EnabledFeatures, OverviewSummary } from './core/protocol'
import CleanupTab, { setupTab as setupCleanup } from './features/cleanup/tab'
import OverviewTab, { setupTab as setupOverview } from './features/overview/tab'
import MobileTab, { setupTab as setupMobile } from './features/mobile/tab'
import ResourcesTab, { setupTab as setupResources } from './features/resources/tab'
import SkillsTab, { setupTab as setupSkills } from './features/skills/tab'

const features = atom<EnabledFeatures | null>(null)
const summary = atom<OverviewSummary | null>(null)
/** 使用者最後選的分頁（跨面板保存）。 */
const selectedTab = atom('selectedTab', 'overview', { persist: 'plugin' })
/** 實際顯示的分頁：selectedTab 被關掉時改用第一個開著的分頁。各分頁用它判斷要不要刷新。 */
const activeTab = atom<string>('overview')
const TAB_ORDER = ['overview', 'resources', 'cleanup', 'skills', 'mobile'] as const

function applyFeatures(next: EnabledFeatures): void {
  set(features, next)
  const preferred = read(selectedTab)
  const open = TAB_ORDER.filter((id) => next[id])
  set(activeTab, open.includes(preferred as (typeof TAB_ORDER)[number]) ? preferred : (open[0] ?? preferred))
  void refreshSummary()
}

function selectTab(value: string): void {
  set(selectedTab, value)
  set(activeTab, value)
}

async function refreshSummary(): Promise<void> {
  if (read(features)?.overview === false) return set(summary, null)
  try {
    set(summary, await plugin.request('overview.summary'))
  } catch {
    set(summary, null)
  }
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
  setupMobile?.(ctx, activeTab)
}

export default function Panel() {
  const enabled = read(features)
  const counts = read(summary)
  if (!enabled) return <Text muted>載入中…</Text>

  const tabs = [
    enabled.overview && (
      <Tab value="overview" label="總覽" icon="agent">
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
    ),
    enabled.mobile && (
      <Tab value="mobile" label="手機" icon="rocket">
        <MobileTab />
      </Tab>
    )
  ].filter(Boolean)

  return (
    <Stack gap="md">
      <Row justify="between">
        <Heading>Agent Studio</Heading>
        {counts && (
          <Row gap="xs">
            <Badge tone={counts.waiting > 0 ? 'warning' : 'neutral'}>等你 {counts.waiting}</Badge>
            <Badge tone="accent">工作中 {counts.working}</Badge>
            {counts.unread > 0 && <Badge tone="success">未讀 {counts.unread}</Badge>}
          </Row>
        )}
      </Row>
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
