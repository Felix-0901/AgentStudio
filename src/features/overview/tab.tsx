// Adapted from Juanpe/orca-pit-wall @ 8609658bdecce832b95316d4756bf8a60584dd14 (MIT, licenses/pit-wall.txt)
import { atom, Box, Checkbox, Collapsible, EmptyState, Grid, IconButton, List, ListItem, plugin, read, RelativeTime, Row, set, settings, Stack, Text, type PanelContext, type ReadonlyAtom } from 'orca'
import { compare } from './model'
import type { Board, Entry, PullList, Site, State, Summary, Target } from './protocol'

export const summary = atom<Summary | null>(null)
const board = atom<Board | null>(null)
const prs = atom<PullList | null | undefined>(undefined)
const error = atom('')
export const labels = { waiting: '等你', working: 'Agent 工作中', unread: '完成未讀', site: '網站運行中', idle: '閒置' } as const
export const icons = { waiting: 'bell', working: 'activity', unread: 'check', site: 'globe', idle: 'pause' } as const
export const summaryStates = ['waiting', 'unread', 'working', 'site'] as const
const states = [...summaryStates, 'idle'] as const
const expanded = atom(false)
const filters = atom<Record<State, boolean> & { site?: boolean }>('overview.filters',
  { waiting: true, working: true, unread: true, site: true, idle: false }, { persist: 'plugin' })

export function focusState(state: typeof summaryStates[number]) {
  set(filters, { waiting: false, unread: false, working: false, site: false, idle: false, [state]: true })
}

async function refresh(full: boolean, showBoard = true) {
  try {
    set(summary, await plugin.request('overview.summary'))
    if (!showBoard) return
    set(board, await plugin.request('overview.board'))
    set(error, '')
    if (full) set(prs, await plugin.request('overview.prs').catch(() => null))
  } catch {
    set(summary, null)
    set(error, '無法更新總覽，請重試。')
  }
}

export function setupTab(ctx: PanelContext, selected?: ReadonlyAtom<string>, now = Date.now) {
  let enabled = false
  let active = false
  let due = 0
  function update(changed = false) {
    if (!enabled || !read(ctx.visible)) {
      active = false
      due = 0
      return
    }
    const showBoard = !selected || read(selected) === 'overview'
    const entering = showBoard && !active
    if (entering || changed || now() >= due) {
      if (entering || now() >= due) due = now() + 15_000
      void refresh(entering, showBoard)
    }
    active = showBoard
  }
  // Check visibility locally. Other tabs still display the header, but need no board or PRs.
  const timer = setInterval(() => update(), 1000)
  ctx.subscriptions.push(
    { dispose: () => clearInterval(timer) },
    plugin.on('overview.changed', () => update(true)),
    plugin.on('core.featuresChanged', features => {
      enabled = features.overview
      if (!enabled) set(summary, null)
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

function item(row: Entry | Site, i: number) {
  const waiting = row.state === 'waiting'
  const key = row.state === 'site' ? 'site-' + row.workspaceId : row.terminalId ?? row.workspaceId + '-' + i
  return <ListItem key={key} icon={icons[row.state]} title={row.title}
    description={waiting ? [row.detail, row.taskTitle].filter(Boolean).join(' · ') : undefined}
    onPress={() => open(row)}>
    <Text muted={!waiting} tone={waiting ? 'warning' : 'neutral'} size="sm">{row.state === 'site' ? ':' + row.port
      : row.stateStartedAt != null ? <RelativeTime at={row.stateStartedAt} format="duration" /> : '—'}</Text>
  </ListItem>
}

export default function OverviewTab() {
  const data = read(board)
  const links = read(prs)
  const selected = { site: true, ...read(filters) }
  const rows = data ? [...data.agents, ...data.sites].sort(compare) : []
  const visible = rows.filter(row => selected[row.state])
  const siteIds = new Set(data?.sites.map(row => row.workspaceId))
  const spaces = data?.spaces.filter(row => selected[row.state] || (selected.site && siteIds.has(row.workspaceId)))
  const failures = links?.rows.filter(row => row.failing).length
  const hidden = states.flatMap(state => {
    if (selected[state]) return []
    const count = rows.filter(row => row.state === state).length
    return count ? [count + ' 個' + labels[state]] : []
  })

  return <Stack gap="md">
    <Row justify="between">
      <Text muted size="xs">{hidden.length ? '隱藏 ' + hidden.join('、') : ''}</Text>
      <Row gap="xs">
        <IconButton icon="filter" label="篩選狀態" onPress={() => set(expanded, !read(expanded))} />
        <IconButton icon="refresh" label="重新整理總覽" onPress={() => refresh(true)} />
      </Row>
    </Row>
    {read(expanded) && <Grid columns={2} gap="xs">
      {states.map(state => <Checkbox key={state} label={labels[state]} checked={selected[state]}
        onChange={checked => set(filters, { ...read(filters), [state]: checked })} />)}
    </Grid>}
    {read(error) && <Text tone="danger">{read(error)}</Text>}
    {data?.partial && <Text muted>部分狀態未取得，計數可能不完整。</Text>}
    {data?.sitesUnavailable && <Text muted>無法取得網站運行狀態。</Text>}
    {!data ? !read(error) && <Text muted>讀取中…</Text> : visible.length ? <List>{visible.map(item)}</List>
      : rows.length ? <EmptyState title="目前篩選沒有符合的項目" description="可勾選其他狀態查看。" />
      : !data.partial && !data.sitesUnavailable && <EmptyState title="目前沒有 Agent 或網站" />}
    {links === undefined ? !read(error) && <Text muted>PR 讀取中…</Text>
      : links === null ? <Text tone="danger">無法取得 PR 狀態</Text>
      : !links.rows.length ? <Text muted>{links.truncated ? 'PR 清單不完整' : '沒有待處理的 PR'}</Text>
      : <Box background={failures ? 'danger' : 'none'}>
        <Collapsible title={'PR ' + links.rows.length} defaultOpen={false}
          description={failures ? failures + ' 個檢查失敗' : undefined}>
          <List>{links.rows.map(row => (
            <ListItem key={row.workspaceId} title={row.title} description={row.detail}
              icon={row.failing ? 'error' : 'branch'} onPress={() => open(row)} />
          ))}</List>
        </Collapsible>
      </Box>}
    {links?.truncated && !!links.rows.length && <Text muted>PR 清單不完整</Text>}
    {spaces && <Collapsible title={'工作區 ' + spaces.length} defaultOpen={false}>
      <List>{spaces.map(row => <ListItem key={row.workspaceId} icon="folder" title={row.title}
        onPress={() => open(row)} />)}</List>
    </Collapsible>}
  </Stack>
}
