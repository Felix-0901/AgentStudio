// Adapted from Juanpe/orca-pit-wall @ 8609658bdecce832b95316d4756bf8a60584dd14 (MIT, licenses/pit-wall.txt)
import { atom, Badge, Card, Checkbox, Collapsible, EmptyState, Grid, Heading, IconButton, List, ListItem, plugin, read, RelativeTime, Row, set, settings, Stack, Text, type PanelContext, type ReadonlyAtom } from 'orca'
import { summarize } from './model'
import type { Board, Entry, PullList, State, Target } from './protocol'

const board = atom<Board | null>(null)
const prs = atom<PullList | null | undefined>(undefined)
const error = atom('')
const labels = { waiting: '等你', working: '工作中', unread: '完成未讀', idle: '閒置' } as const
const tones = { waiting: 'warning', working: 'accent', unread: 'success', idle: 'neutral' } as const
const states = ['waiting', 'working', 'unread', 'idle'] as const
const summaryStates = ['waiting', 'working', 'unread'] as const
const filters = atom<Record<State, boolean>>('overview.filters',
  { waiting: true, working: true, unread: true, idle: false }, { persist: 'plugin' })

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

function entries(rows: Entry[], agentRows = false) {
  if (!rows.length) return <EmptyState title="目前沒有項目" description="可勾選其他狀態查看。" />
  return <List>{rows.map((row, i) => (
    <ListItem key={row.terminalId ?? (agentRows ? `${row.workspaceId}-${i}` : row.workspaceId)}
      title={row.title} description={agentRows ? undefined : row.detail} onPress={() => open(row)}>
      <Stack gap="xs">
        {agentRows && <Text muted size="sm">
          {row.detail}
          {row.stateStartedAt != null && <> · <RelativeTime at={row.stateStartedAt} format="duration" /></>}
          {row.taskTitle && ` · ${row.taskTitle}`}
        </Text>}
        <Row><Badge tone={tones[row.state]}>{labels[row.state]}</Badge></Row>
      </Stack>
    </ListItem>
  ))}</List>
}

export default function OverviewTab() {
  const data = read(board)
  const links = read(prs)
  const selected = read(filters)
  const counts = data && summarize(data.agents)
  const visible = (rows: Entry[]) => rows.filter(row => selected[row.state])
  const hidden = data && states.flatMap(state => {
    if (selected[state]) return []
    const count = [...data.agents, ...data.spaces].filter(row => row.state === state).length
    return count ? [`${count} 個${labels[state]}`] : []
  })

  return <Stack gap="md">
    {counts && <Grid columns={3} gap="xs">
      {summaryStates.map(state => <Card key={state}>
        <Stack gap="xs">
          <Heading level={2}><Text tone={counts[state] ? tones[state] : 'neutral'} muted={!counts[state]}>{counts[state]}</Text></Heading>
          <Text size="xs" muted={!counts[state]}>{labels[state]}</Text>
        </Stack>
      </Card>)}
    </Grid>}
    <Row justify="between">
      <Heading level={2}>顯示狀態</Heading>
      <IconButton icon="refresh" label="重新整理總覽" onPress={() => refresh(true)} />
    </Row>
    <Grid columns={2} gap="xs">
      {states.map(state => <Checkbox key={state} label={labels[state]} checked={selected[state]}
        onChange={checked => set(filters, { ...read(filters), [state]: checked })} />)}
    </Grid>
    {!!hidden?.length && <Text muted size="xs">已隱藏 {hidden.join('、')}</Text>}
    {read(error) && <Text tone="warning">{read(error)}</Text>}
    {data?.partial && <Text tone="warning">部分狀態未取得，計數可能不完整。</Text>}
    <Collapsible title="Agent 動態" defaultOpen>
      {data ? entries(visible(data.agents), true) : <Text muted>讀取中…</Text>}
    </Collapsible>
    <Collapsible key={links?.rows.length ? 'prs-with-rows' : 'prs-empty'}
      title="待處理 PR" description={links === undefined ? '讀取中…' : links === null ? '無法取得 PR 狀態'
        : links.truncated ? 'PR 清單不完整' : !links.rows.length ? '沒有待處理的 PR' : undefined}
      defaultOpen={!!links?.rows.length}>
      {!!links?.rows.length && <List>{links.rows.map(row => (
        <ListItem key={row.workspaceId} title={row.title} description={row.detail} onPress={() => open(row)}>
          {row.failing && <Badge tone="danger">需處理</Badge>}
        </ListItem>
      ))}</List>}
    </Collapsible>
    <Collapsible title="工作區" defaultOpen={false}>
      {data && entries(visible(data.spaces))}
    </Collapsible>
  </Stack>
}
