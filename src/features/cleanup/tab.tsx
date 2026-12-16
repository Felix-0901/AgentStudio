// Adapted from brodesigns/orca-session-check @ bb2f77a243cbace5cd3ef120475c281a67b925ae (MIT, licenses/session-check.txt)
import { atom, Badge, Card, Collapsible, EmptyState, Grid, Heading, IconButton, List, ListItem, plugin, read, RelativeTime, Row, set, settings, Stack, Text, type PanelContext, type ReadonlyAtom } from 'orca'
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

function tone(reason: string) {
  if (reason.startsWith('疑似機密')) return 'danger'
  if (reason.endsWith('未提交')) return 'warning'
  if (reason.endsWith('未推送')) return 'accent'
  return 'neutral'
}

function rowsList(rows: Session[]) {
  return <List>{rows.map(row => (
    <ListItem key={row.workspaceId} title={row.title} onPress={() => open(row.workspaceId)}>
      <Stack gap="xs">
        {!!row.reasons.length && <Row gap="xs" wrap>
          {row.reasons.map(reason => <Badge key={reason} tone={tone(reason)}>{reason}</Badge>)}
        </Row>}
        {row.secrets.length > 0 && <Text size="sm" tone="danger">Git 未忽略或已追蹤 · {row.secrets.join('、')}</Text>}
      </Stack>
    </ListItem>
  ))}</List>
}

export default function CleanupTab() {
  const scan = read(data)
  const needsAttention = scan?.rows.filter(row => row.reasons.length > 0) ?? []
  const clean = scan?.rows.filter(row => !row.reasons.length) ?? []
  return <Stack gap="md">
    {scan && <Grid columns={2} gap="xs">
      <Card><Stack gap="xs">
        <Heading level={2}><Text tone="warning" muted={!needsAttention.length}>{needsAttention.length}</Text></Heading>
        <Text size="xs">需要處理</Text>
      </Stack></Card>
      <Card><Stack gap="xs">
        <Heading level={2}><Text tone="success" muted={!clean.length}>{clean.length}</Text></Heading>
        <Text size="xs">已乾淨</Text>
      </Stack></Card>
    </Grid>}
    <Row justify="between">
      <Heading level={2}>收尾檢查</Heading>
      <IconButton icon="refresh" label="重新檢查" disabled={read(busy)} onPress={refresh} />
    </Row>
    {read(error) && <Text tone="warning">{read(error)}</Text>}
    {read(busy) && <Text muted>正在檢查工作樹…</Text>}
    {scan && <Stack gap="sm">
      <Text muted>上次檢查 <RelativeTime at={scan.at} /> · 關閉前請重新檢查</Text>
      {scan.truncated && <Text tone="warning">工作區清單不完整</Text>}
      {!scan.rows.length && <EmptyState title="目前沒有工作樹" />}
      {!!needsAttention.length && rowsList(needsAttention)}
      {!!clean.length && <Collapsible title={`已乾淨 ${clean.length} 個`} defaultOpen={false}>{rowsList(clean)}</Collapsible>}
    </Stack>}
  </Stack>
}
