// Adapted from brodesigns/orca-session-check @ bb2f77a243cbace5cd3ef120475c281a67b925ae (MIT, licenses/session-check.txt)
import { atom, Heading, IconButton, List, ListItem, plugin, read, RelativeTime, Row, set, settings, Stack, Text, type PanelContext, type ReadonlyAtom } from 'orca'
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
      enabled = features.cleanup
      update()
    })
  )
  void settings.get('features.cleanup').then(value => {
    if (ctx.signal.aborted) return
    enabled = value !== false
    update()
  })
}

async function open(workspaceId: string) {
  const ok = await plugin.request('cleanup.open', { workspaceId }).catch(() => false)
  set(error, ok ? '' : '無法開啟工作區。')
}

function group(title: string, rows: Session[]) {
  if (!rows.length) return null
  return <Stack gap="xs">
    <Heading level={3}>{title} · {rows.length}</Heading>
    <List>{rows.map(row => (
      <ListItem key={row.workspaceId} title={row.title} description={row.reasons.join(' · ')}
        onPress={() => open(row.workspaceId)}>
        {row.secrets.length > 0 && <Text tone="danger">Git 未忽略或已追蹤 · {row.secrets.join('、')}</Text>}
      </ListItem>
    ))}</List>
  </Stack>
}

export default function CleanupTab() {
  const scan = read(data)
  return <Stack gap="sm">
    <Row justify="between">
      <Heading level={2}>收尾檢查</Heading>
      <IconButton icon="refresh" label="重新檢查" disabled={read(busy)} onPress={refresh} />
    </Row>
    {read(error) && <Text tone="warning">{read(error)}</Text>}
    {read(busy) && <Text muted>正在檢查工作樹…</Text>}
    {scan && <Stack gap="sm">
      <Text muted>上次檢查 <RelativeTime at={scan.at} /> · 關閉前請重新檢查</Text>
      {scan.truncated && <Text tone="warning">工作區清單不完整</Text>}
      {!scan.rows.length && <Text muted>目前沒有工作樹</Text>}
      {group('需確認', scan.rows.filter(row => row.reasons.length))}
      {group('可安心關閉', scan.rows.filter(row => !row.reasons.length))}
    </Stack>}
  </Stack>
}
