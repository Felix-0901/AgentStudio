// Adapted from brodesigns/orca-session-check @ bb2f77a243cbace5cd3ef120475c281a67b925ae (MIT, licenses/session-check.txt)
import { atom, Callout, Collapsible, EmptyState, IconButton, List, ListItem, plugin, read, RelativeTime, Row, set, settings, Stack, Text, type IconName, type PanelContext, type ReadonlyAtom } from 'orca'
import type { Scan, Session } from './protocol'

const data = atom<Scan | null>(null)
const error = atom('')
const busy = atom(false)

async function refresh() {
  if (read(busy)) return
  set(busy, true)
  set(error, '')
  set(data, null)
  try {
    set(data, await plugin.request('cleanup.scan'))
  } catch {
    set(error, '檢查失敗，請重試。')
  } finally {
    set(busy, false)
  }
}

export function setupTab(ctx: PanelContext, selected?: ReadonlyAtom<string>) {
  let enabled = false
  let active = false
  let receivedFeatures = false
  const visible = () => enabled && read(ctx.visible) && (!selected || read(selected) === 'cleanup')
  function update() {
    const next = visible()
    if (next && !active) void refresh()
    active = next
  }
  // Panel atoms have no change subscription. Check visibility locally, without calling the worker.
  const timer = setInterval(update, 1000)
  ctx.subscriptions.push(
    { dispose: () => clearInterval(timer) },
    plugin.on('core.featuresChanged', features => {
      receivedFeatures = true
      enabled = features.cleanup
      update()
    })
  )
  async function initialize() {
    let value: boolean
    try {
      // The shell resolves its selected tab asynchronously from the same request.
      const features = selected ? await plugin.request('core.features').catch(() => null) : null
      if (ctx.signal.aborted || receivedFeatures) return
      value = features ? features.cleanup : (await settings.get('features.cleanup')) !== false
    } catch {
      if (!ctx.signal.aborted && !receivedFeatures) set(error, '無法讀取收尾設定。')
      return
    }
    if (ctx.signal.aborted || receivedFeatures) return
    enabled = value
    update()
  }
  void initialize()
}

async function open(workspaceId: string) {
  const ok = await plugin.request('cleanup.open', { workspaceId }).catch(() => false)
  set(error, ok ? '' : '無法開啟工作區。')
}

const isSecretReason = (reason: string) => reason.startsWith('疑似機密')

function issue(reason: string): { icon: IconName; tone?: 'danger'; priority: number } {
  if (isSecretReason(reason)) return { icon: 'warning', tone: 'danger', priority: 0 }
  if (reason === 'Git 狀態未知') return { icon: 'info', tone: 'danger', priority: 1 }
  if (reason.endsWith('未提交')) return { icon: 'edit', priority: 2 }
  if (reason.endsWith('未推送') || reason === '未推送數未知') return { icon: 'upload', priority: 3 }
  return { icon: 'info', priority: 4 }
}

function rowsList(rows: Session[], running = false) {
  return <List>{rows.map(row => {
    const reasons = [...row.reasons].sort((a, b) => issue(a).priority - issue(b).priority)
    if (row.agent === 'unknown') reasons.push('Agent 狀態未知')
    const main = reasons[0]
    const primary = main ? issue(main) : null
    const activity = row.agent === 'waiting' ? 'Agent 等你' : row.agent === 'working' ? 'Agent 工作中' : null
    const details = [...(running ? reasons : reasons.slice(1)), ...row.secrets]
    if (!running && activity) details.push(activity)
    return <ListItem key={row.workspaceId} title={row.title}
      icon={running ? 'activity' : primary?.icon ?? 'check'}
      description={details.join(' · ') || undefined} onPress={() => open(row.workspaceId)}>
      {running ? <Text tone={row.agent === 'waiting' ? 'warning' : undefined} muted={row.agent !== 'waiting'}>{activity}</Text>
        : primary && <Text tone={primary.tone} muted={!primary.tone}>{main}</Text>}
    </ListItem>
  })}</List>
}

export default function CleanupTab() {
  const scan = read(data)
  const running: Session[] = []
  const needsAttention: Session[] = []
  const clean: Session[] = []
  for (const row of scan?.rows ?? []) {
    const active = row.agent === 'waiting' || row.agent === 'working'
    if (active && !row.reasons.some(isSecretReason)) running.push(row)
    else if (row.reasons.length || row.agent === 'unknown') needsAttention.push(row)
    else clean.push(row)
  }
  return <Stack gap="md">
    <Row justify="between" align="center">
      {scan ? <Text>{`${needsAttention.length} 個要處理 · `}<RelativeTime at={scan.at} /></Text>
        : <Text muted>{read(error) ? '收尾檢查' : '正在檢查工作樹…'}</Text>}
      <IconButton icon="refresh" label="重新檢查" variant="ghost" size="sm" disabled={read(busy)} onPress={refresh} />
    </Row>
    {read(error) && <Text tone="danger">{read(error)}</Text>}
    {scan && <Stack gap="sm">
      {scan.truncated && <Callout tone="warning" icon="warning">清單不完整</Callout>}
      {!scan.rows.length ? (!scan.truncated && <EmptyState title="目前沒有工作樹" />) : <>
        {!!needsAttention.length && rowsList(needsAttention)}
        <Collapsible title={`還在跑 ${running.length} 個`} defaultOpen={false}>{rowsList(running, true)}</Collapsible>
        <Collapsible title={`已乾淨 ${clean.length} 個`} defaultOpen={false}>{rowsList(clean)}</Collapsible>
      </>}
    </Stack>}
  </Stack>
}
