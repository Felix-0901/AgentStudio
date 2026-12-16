// Adapted from Juanpe/orca-pit-wall @ 8609658bdecce832b95316d4756bf8a60584dd14 (MIT, licenses/pit-wall.txt)
import { atom, Box, Button, Checkbox, Collapsible, EmptyState, Grid, IconButton, List, ListItem, plugin, read, RelativeTime, Row, set, settings, Stack, Text, type PanelContext, type ReadonlyAtom } from 'orca'
import { compare } from './model'
import type { Board, Entry, PullList, Background, State, Summary, Target } from './protocol'

export const summary = atom<Summary | null>(null)
const board = atom<Board | null>(null)
const prs = atom<PullList | null | undefined>(undefined)
const error = atom('')
export const labels = { waiting: '等你', working: 'Agent 工作中', unread: '完成未讀', background: '背景執行', idle: '閒置' } as const
export const icons = { waiting: 'bell', working: 'bot', unread: 'check', background: 'activity', idle: 'pause' } as const
export const summaryStates = ['waiting', 'unread', 'working', 'background'] as const
const states = [...summaryStates, 'idle'] as const
const expanded = atom(false)
const showDispatched = atom('overview.showDispatched', true, { persist: 'plugin' })
const defaults = { waiting: true, working: true, unread: true, background: true, idle: false }
const filters = atom<Record<State, boolean> & { site?: boolean; background?: boolean }>('overview.filters',
  defaults, { persist: 'plugin' })

/** 回到預設篩選（標頭按鈕只看單一類別之後，用來一鍵恢復）。 */
export function resetFilters() {
  set(filters, { ...defaults })
  set(showDispatched, true)
}

export function focusState(state: typeof summaryStates[number]) {
  set(filters, { waiting: false, unread: false, working: false, background: false, idle: false, [state]: true })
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

function item(row: Entry | Background, i: number, hasBackground: boolean) {
  if (row.state === 'background') {
    const icon = row.kind === '網站' ? 'globe' : row.kind === '容器' ? 'package' : 'terminal'
    const name = row.port ? ':' + row.port : row.kind
    const count = row.kind === '網站' && row.count > 1 ? ' +' + (row.count - 1)
      : row.kind === '容器' || row.count > 1 ? ' ' + row.count : ''
    return <ListItem key={'background-' + row.workspaceId + '-' + row.kind} icon={icon} title={row.title}
      onPress={() => open(row)}>
      <Row gap="xs">
        <Text muted size="sm">{name + count}</Text>
        <Text muted size="sm">· <RelativeTime at={row.startedAt} format="duration" /></Text>
      </Row>
    </ListItem>
  }
  const waiting = row.state === 'waiting'
  const long = row.state === 'working' && row.stateStartedAt != null && Date.now() - row.stateStartedAt > 7_200_000
  const description = waiting ? [row.detail, row.taskTitle].filter(Boolean).join(' · ')
    : long ? '回合超過 2 小時沒結束' + (hasBackground ? '，工作區還有背景程式' : '') : undefined
  const icon = row.state === 'working' && row.dispatched ? 'hammer' : icons[row.state]
  return <ListItem key={row.terminalId ?? row.workspaceId + '-' + i} icon={icon} title={row.title}
    description={description} onPress={() => open(row)}>
    <Text muted={!waiting && !long} tone={waiting || long ? 'warning' : 'neutral'} size="sm">
      {row.stateStartedAt != null ? <RelativeTime at={row.stateStartedAt} format="duration" /> : '—'}
    </Text>
  </ListItem>
}

export default function OverviewTab() {
  const data = read(board)
  const links = read(prs)
  const { site, background, ...agentFilters } = read(filters)
  const selected = { ...agentFilters, background: background ?? site ?? true }
  const includeDispatched = read(showDispatched)
  const agents = data?.agents ?? []
  const included = includeDispatched ? agents : agents.filter(row => !row.dispatched)
  const hiddenDispatched = agents.length - included.length
  const rows = data ? [...included, ...data.background].sort(compare) : []
  const visible = rows.filter(row => selected[row.state])
  const backgroundIds = new Set(data?.background.map(row => row.workspaceId))
  const spaces = data?.spaces.filter(row => selected[row.state] || (selected.background && backgroundIds.has(row.workspaceId)))
  const failures = links?.rows.filter(row => row.failing).length
  const hidden = states.flatMap(state => {
    if (selected[state]) return []
    const count = rows.filter(row => row.state === state).length
    return count ? [count + ' 個' + (/^[A-Za-z]/.test(labels[state]) ? ' ' : '') + labels[state]] : []
  })

  if (hiddenDispatched) hidden.push(hiddenDispatched + ' 個主管派的')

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
        onChange={checked => set(filters, { ...selected, [state]: checked })} />)}
      <Checkbox label="主管派的 Agent" checked={includeDispatched} onChange={checked => set(showDispatched, checked)} />
    </Grid>}
    {read(error) && <Text tone="danger">{read(error)}</Text>}
    {data?.partial && <Text muted>部分狀態未取得，計數可能不完整。</Text>}
    {data?.backgroundUnavailable && <Text muted>無法讀取背景程式</Text>}
    {!data ? !read(error) && <Text muted>讀取中…</Text> : visible.length ? <List>{visible.map((row, i) => item(row, i, backgroundIds.has(row.workspaceId)))}</List>
      : rows.length || hiddenDispatched ? <EmptyState title="目前篩選沒有符合的項目" description="請調整篩選條件或恢復預設項目。">
        <Button variant="outline" size="sm" icon="filter" onPress={resetFilters}>顯示預設項目</Button>
      </EmptyState>
      : !data.partial && !data.backgroundUnavailable && <EmptyState title="目前沒有 Agent 或背景程式" />}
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
