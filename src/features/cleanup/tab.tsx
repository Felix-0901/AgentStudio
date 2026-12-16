// Adapted from brodesigns/orca-session-check @ bb2f77a243cbace5cd3ef120475c281a67b925ae (MIT, licenses/session-check.txt)
import { atom, Button, Callout, EmptyState, Grid, IconButton, List, ListItem, plugin, read, RelativeTime, Row, set, settings, Stack, Text, type PanelContext, type ReadonlyAtom } from 'orca'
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
    const scan = await plugin.request('cleanup.scan')
    const selected = read(selection)
    if (selected && !groupSessions(scan.rows).groups[selected].length) set(selection, null)
    set(data, scan)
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

const categories = {
  secret: { icon: 'warning', label: '疑似機密' },
  dirty: { icon: 'edit', label: '未提交' },
  ahead: { icon: 'upload', label: '未推送（含無上游）' },
  running: { icon: 'activity', label: '還在跑' },
  clean: { icon: 'check', label: '已乾淨' }
} as const
type Category = keyof typeof categories
const selection = atom<Category | null>(null)

// These formats come from reasons() in git.ts.
const dirtyReason = /^(\d+) 個檔案未提交$/
const aheadReason = /^(\d+) 筆未推送$/

function category(reason: string): Category | null {
  if (reason.startsWith('疑似機密')) return 'secret'
  if (dirtyReason.test(reason)) return 'dirty'
  if (aheadReason.test(reason) || reason === '未推送數未知') return 'ahead'
  return null
}

function priority(reason: string) {
  const kind = category(reason)
  if (kind === 'secret') return 0
  if (reason === 'Git 狀態未知') return 1
  if (kind === 'dirty') return 2
  if (kind === 'ahead') return 3
  return 4
}

function rowsList(rows: Session[], running: boolean) {
  return <List>{rows.map(row => {
    const reasons = [...row.reasons].sort((a, b) => priority(a) - priority(b))
    if (row.agent === 'unknown') reasons.push('Agent 狀態未知')
    const main = reasons[0] ?? ''
    const kind = category(main)
    const activity = row.agent === 'waiting' ? 'Agent 等你' : row.agent === 'working' ? 'Agent 工作中' : null
    const secrets = row.secrets.map(path => path.slice(path.lastIndexOf('/') + 1))
    const value = running ? activity
      : kind === 'secret' ? secrets[0] ?? main
      : kind === 'dirty' ? dirtyReason.exec(main)![1] + ' 檔'
      : kind === 'ahead' && aheadReason.test(main) ? aheadReason.exec(main)![1] + ' 筆'
      : main === '未推送數未知' ? '無上游' : main
    const tone = running ? row.agent === 'waiting' ? 'warning' : undefined
      : kind === 'secret' || main === 'Git 狀態未知' ? 'danger' : undefined
    const remainingReasons = running || main === '未推送數未知' ? reasons : reasons.slice(1)
    const details = [...remainingReasons, ...secrets.slice(kind === 'secret' ? 1 : 0)]
    if (!running && activity) details.push(activity)
    return <ListItem key={row.workspaceId} title={row.title}
      icon={running ? 'activity' : kind ? categories[kind].icon : main ? 'info' : 'check'}
      description={details.join(' · ') || undefined} onPress={() => open(row.workspaceId)}>
      {value && <Text size="sm" tone={tone} muted={!tone}>{value}</Text>}
    </ListItem>
  })}</List>
}

function groupSessions(sessions: Session[]) {
  const groups: Record<Category, Session[]> = { secret: [], dirty: [], ahead: [], running: [], clean: [] }
  const needsAttention: Session[] = []
  for (const row of sessions) {
    const active = row.agent === 'waiting' || row.agent === 'working'
    const issues = new Set(row.reasons.map(category))
    if (active && !issues.has('secret')) groups.running.push(row)
    else if (row.reasons.length || row.agent === 'unknown') {
      needsAttention.push(row)
      for (const kind of issues) if (kind) groups[kind].push(row)
    } else groups.clean.push(row)
  }
  return { groups, needsAttention }
}

export default function CleanupTab() {
  const scan = read(data)
  const selected = read(selection)
  const { groups, needsAttention } = groupSessions(scan?.rows ?? [])
  const rows = selected ? groups[selected] : needsAttention
  return <Stack gap="md">
    {scan && <Grid columns={5} gap="xs">
      {(Object.keys(categories) as Category[]).map(kind => {
        const count = groups[kind].length
        return <Button key={kind} icon={categories[kind].icon} tooltip={categories[kind].label}
          variant={selected === kind ? 'solid' : 'outline'} size="sm" disabled={!count}
          tone={kind === 'secret' && count ? 'danger' : undefined}
          onPress={() => set(selection, selected === kind ? null : kind)}>{count}</Button>
      })}
    </Grid>}
    <Row justify="between" align="center">
      {scan ? <Text muted size="xs">{`${needsAttention.length} 個要處理 · `}<RelativeTime at={scan.at} /></Text>
        : <Text muted>{read(error) ? '收尾檢查' : '正在檢查工作樹…'}</Text>}
      <IconButton icon="refresh" label="重新檢查" variant="ghost" size="sm" disabled={read(busy)} onPress={refresh} />
    </Row>
    {read(error) && <Text tone="danger">{read(error)}</Text>}
    {scan && <Stack gap="sm">
      {scan.truncated && <Callout tone="warning" icon="warning">清單不完整</Callout>}
      {rows.length ? rowsList(rows, selected === 'running')
        : !scan.truncated && <EmptyState title={scan.rows.length ? '目前沒有待處理的工作區' : '目前沒有工作樹'} />}
      {!selected && scan.rows.length > 0 && <Text muted size="xs">
        {`還有 ${groups.running.length} 個還在跑、${groups.clean.length} 個已乾淨`}
      </Text>}
    </Stack>}
  </Stack>
}
