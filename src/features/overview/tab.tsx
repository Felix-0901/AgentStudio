// Adapted from Juanpe/orca-pit-wall @ 8609658bdecce832b95316d4756bf8a60584dd14 (MIT, licenses/pit-wall.txt)
import { atom, Badge, Heading, IconButton, List, ListItem, plugin, read, Row, set, settings, Stack, Text, type PanelContext, type ReadonlyAtom } from 'orca'
import type { Board, Entry, PullList, Target } from './protocol'

const board = atom<Board | null>(null)
const prs = atom<PullList | null | undefined>(undefined)
const error = atom('')
const labels = { waiting: '等你', working: '工作中', idle: '閒置' } as const

async function refresh(full: boolean) {
  try {
    if (full) await plugin.request('overview.summary')
    set(board, await plugin.request('overview.board'))
    set(error, '')
    if (full) set(prs, await plugin.request('overview.prs').catch(() => null))
  } catch {
    set(error, '無法更新總覽，請重試。')
  }
}

export function setupTab(ctx: PanelContext, selected?: ReadonlyAtom<string>) {
  let enabled = false
  let active = false
  const visible = () => enabled && read(ctx.visible) && (!selected || read(selected) === 'overview')
  function update() {
    const next = visible()
    if (next && !active) void refresh(true)
    active = next
  }
  // Panel atoms have no change subscription. Check visibility locally, without calling the worker.
  const timer = setInterval(update, 1000)
  ctx.subscriptions.push(
    { dispose: () => clearInterval(timer) },
    plugin.on('overview.changed', () => { if (visible()) void refresh(false) }),
    plugin.on('core.featuresChanged', features => {
      enabled = features.overview
      update()
    })
  )
  void settings.get('features.overview').then(value => {
    if (ctx.signal.aborted) return
    enabled = value !== false
    update()
  })
}

async function open({ workspaceId, terminalId }: Target) {
  const ok = await plugin.request('overview.open', { workspaceId, terminalId: terminalId ?? null }).catch(() => false)
  set(error, ok ? '' : '無法開啟工作區。')
}

function entries(rows: Entry[]) {
  return <List>{rows.map((row, i) => (
    <ListItem key={String(i)} title={row.title} description={row.detail} onPress={() => open(row)}>
      <Badge tone={row.state === 'waiting' ? 'warning' : row.state === 'working' ? 'accent' : 'neutral'}>
        {labels[row.state]}
      </Badge>
    </ListItem>
  ))}</List>
}

export default function OverviewTab() {
  const data = read(board)
  const links = read(prs)
  return <Stack gap="sm">
    <Row justify="between">
      <Heading level={2}>Agent 動態</Heading>
      <IconButton icon="refresh" label="重新整理總覽" onPress={() => refresh(true)} />
    </Row>
    {read(error) && <Text tone="warning">{read(error)}</Text>}
    {data?.partial && <Text tone="warning">部分狀態未取得，計數可能不完整。</Text>}
    {!data ? <Text muted>讀取中…</Text> : data.agents.length ? entries(data.agents) : <Text muted>目前沒有 Agent</Text>}
    <Heading level={2}>待處理 PR</Heading>
    {links?.truncated && <Text tone="warning">PR 清單不完整</Text>}
    {links === undefined ? <Text muted>讀取中…</Text> : links === null ? <Text muted>無法取得 PR 狀態</Text>
      : links.rows.length ? <List>{links.rows.map(row => (
        <ListItem key={row.workspaceId} title={row.title} description={row.detail} onPress={() => open(row)}>
          {row.failing && <Badge tone="danger">需處理</Badge>}
        </ListItem>
      ))}</List> : !links.truncated && <Text muted>沒有待處理的 PR</Text>}
    <Heading level={2}>工作區</Heading>
    {data && (data.spaces.length ? entries(data.spaces) : <Text muted>目前沒有工作區</Text>)}
  </Stack>
}
