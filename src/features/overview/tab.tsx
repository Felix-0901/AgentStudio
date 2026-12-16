// Adapted from Juanpe/orca-pit-wall @ 8609658bdecce832b95316d4756bf8a60584dd14 (MIT, licenses/pit-wall.txt)
import { atom, Box, Button, Callout, Collapsible, EmptyState, IconButton, List, ListItem, plugin, read, RelativeTime, Row, set, settings, Stack, Text, type PanelContext, type ReadonlyAtom } from 'orca'
import type { Agent, Board, PullList, Background, Summary, Target } from './protocol'

export const summary = atom<Summary | null>(null)
const board = atom<Board | null>(null)
const prs = atom<PullList | null | undefined>(undefined)
const error = atom('')
export const labels = { waiting: '等你', working: 'Agent 工作中', unread: '完成未讀', background: '背景執行', idle: '閒置' } as const
export const icons = { waiting: 'bell', working: 'bot', unread: 'check', background: 'activity', idle: 'pause' } as const
export const summaryStates = ['waiting', 'unread', 'working', 'background'] as const
type Focus = typeof summaryStates[number]
export const focus = atom<Focus | null>(null)
const expanded = atom<Record<string, boolean>>({})
const headings = { ...labels, working: '工作中' }
const empty = { waiting: '目前沒有等你處理的 Agent', unread: '目前沒有完成未讀的 Agent',
  working: '目前沒有工作中的 Agent', background: '目前沒有背景程式' }

export function clearFocus() {
  set(focus, null)
}

export function focusState(state: Focus) {
  set(focus, read(focus) === state ? null : state)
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

function item(row: Agent | Background, hasBackground: boolean, detail = false) {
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
  const interrupted = row.dispatchState === 'interrupted'
  const long = (row.state === 'working' || row.dispatchState === 'working') &&
    row.stateStartedAt != null && Date.now() - row.stateStartedAt > 7_200_000
  const warning = long ? '回合超過 2 小時沒結束' + (hasBackground ? '，工作區還有背景程式' : '') : ''
  const description = [detail ? row.detail : row.description ?? (waiting ? row.detail : ''), warning].filter(Boolean).join(' · ')
  const icon = interrupted ? 'error' : row.dispatchState === 'done' ? 'check'
    : row.dispatchState === 'working' || row.state === 'delegated' ? 'hammer' : icons[row.state]
  return <ListItem key={'agent-' + row.id} icon={icon} title={row.title}
    description={description || undefined} onPress={() => open(row)}>
    {interrupted ? <Text tone="danger" size="sm">中斷</Text>
      : <Text muted={!waiting && !long} tone={waiting || long ? 'warning' : 'neutral'} size="sm">
        {row.stateStartedAt != null ? <RelativeTime at={row.stateStartedAt} format="duration" /> : '—'}
      </Text>}
  </ListItem>
}

function page<T>(section: string, rows: T[]) {
  const more = rows.length > 5 && !read(expanded)[section]
  return {
    rows: more ? rows.slice(0, 5) : rows,
    button: more && <Button variant="ghost" size="xs"
      onPress={() => set(expanded, { ...read(expanded), [section]: true })}>
      {'顯示其餘 ' + (rows.length - 5) + ' 個'}
    </Button>
  }
}

function dispatchGroups(agents: Agent[], dispatched: Agent[], background: Set<string>) {
  const parents = new Map(agents.map(row => [row.id, row.title]))
  const groups = new Map<number | undefined, Agent[]>()
  for (const row of dispatched) {
    const group = groups.get(row.parentId) ?? []
    group.push(row)
    groups.set(row.parentId, group)
  }
  return [...groups].map(([id, rows]) => <Stack key={'group-' + id} gap="xs">
    <Text size="xs" muted>{id != null && parents.has(id) ? parents.get(id) + ' 派出' : '派工'}</Text>
    <List>{rows.map(row => item(row, background.has(row.workspaceId), true))}</List>
  </Stack>)
}

function secondary(data: Board, links: PullList | null | undefined, background: Set<string>, dispatched: Agent[]) {
  const failures = links?.rows.filter(row => row.failing).length
  const count = (state: Agent['dispatchState']) => dispatched.filter(row => row.dispatchState === state).length
  // 只列出有數量的狀態，避免「0 中斷」這類沒有資訊的字。
  const description = ([['working', ' 工作中'], ['done', ' 完成'], ['interrupted', ' 中斷']] as const)
    .filter(([state]) => count(state) > 0).map(([state, label]) => count(state) + label).join(' · ')
  const tasks = page('dispatch', dispatched)
  const idle = data.agents.filter(row => row.state === 'idle')
  const paused = page('idle', idle)
  const prsPage = page('prs', links?.rows ?? [])
  const spaces = page('spaces', data.spaces)
  return <Stack gap="sm">
    {!!dispatched.length && <Collapsible title={'派工 ' + dispatched.length} defaultOpen={false} description={description}>
      {dispatchGroups(data.agents, tasks.rows, background)}
      {tasks.button}
    </Collapsible>}
    {!!idle.length && <Collapsible title={'閒置 ' + idle.length} defaultOpen={false}>
      <List>{paused.rows.map(row => item(row, false))}</List>
      {paused.button}
    </Collapsible>}
    {links === undefined ? !read(error) && <Text muted>PR 讀取中…</Text>
      : links === null ? <Text muted>無法取得 PR 狀態</Text>
      : !links.rows.length ? <Text muted>{links.truncated ? 'PR 清單不完整' : '沒有待處理的 PR'}</Text>
      : <Collapsible title={'PR ' + links.rows.length} defaultOpen={false}
        description={failures ? failures + ' 個檢查失敗' : undefined}>
        <List>{prsPage.rows.map(row => (
          <ListItem key={row.workspaceId} title={row.title} description={row.detail}
            icon={row.failing ? 'error' : 'branch'} onPress={() => open(row)} />
        ))}</List>
        {prsPage.button}
      </Collapsible>}
    {links?.truncated && !!links.rows.length && <Text muted>PR 清單不完整</Text>}
    <Collapsible title={'工作區 ' + data.spaces.length} defaultOpen={false}>
      <List>{spaces.rows.map(row => <ListItem key={row.workspaceId} icon="folder" title={row.title}
        onPress={() => open(row)} />)}</List>
      {spaces.button}
    </Collapsible>
  </Stack>
}

export default function OverviewTab() {
  const data = read(board)
  const selected = read(focus)
  const agents = data?.agents ?? []
  const background = new Set(data?.background.map(row => row.workspaceId))
  const dispatched = agents.filter(row => row.dispatchState)
  const interrupted = dispatched.filter(row => row.dispatchState === 'interrupted').length
  const render = (row: Agent | Background) => item(row, background.has(row.workspaceId))
  const sections = summaryStates.flatMap(state => {
    if (selected && selected !== state) return []
    const rows: (Agent | Background)[] = state === 'background' ? data?.background ?? [] : agents.filter(row => row.state === state)
    if (!rows.length) return []
    const shown = page(state, rows)
    const waiting = state === 'waiting'
    return [<Box key={state} gap="xs" border={waiting ? 'warning' : false} radius="md" padding={waiting ? 'xs' : 'none'}>
      {!selected && <Row justify="between">
        <Text muted={!waiting} tone={waiting ? 'warning' : 'neutral'} size="xs" weight="semibold">{headings[state]}</Text>
        <Text muted={!waiting} tone={waiting ? 'warning' : 'neutral'} size="xs">{rows.length}</Text>
      </Row>}
      {selected === 'working' ? shown.rows.map(row => {
        if (row.state === 'background') return null
        const children = page('children-' + row.id, dispatched.filter(child =>
          child.parentId === row.id && child.dispatchState === 'working'))
        return <Stack key={'parent-' + row.id} gap="xs">
          <List>{render(row)}</List>
          {!!children.rows.length && <Box paddingX="md">
            <List>{children.rows.map(child => item(child, background.has(child.workspaceId), true))}</List>
            {children.button}
          </Box>}
        </Stack>
      }) : <List>{shown.rows.map(render)}</List>}
      {shown.button}
    </Box>]
  })
  return <Stack gap="sm">
    {selected ? <Row justify="between">
      <Text muted size="xs">{'只看：' + headings[selected]}</Text>
      <Button variant="ghost" size="xs" icon="close" onPress={clearFocus}>回到總覽</Button>
    </Row> : <Row justify="end">
      <IconButton icon="refresh" variant="ghost" size="sm" label="重新整理總覽" onPress={() => refresh(true)} />
    </Row>}
    {!selected && !!interrupted && <Callout tone="danger" icon="error">{interrupted + ' 個派工中斷了'}</Callout>}
    {read(error) && <Text muted>{read(error)}</Text>}
    {data?.partial && <Text muted>部分狀態未取得，計數可能不完整。</Text>}
    {data?.backgroundUnavailable && (!selected || selected === 'background') && <Text muted>無法讀取背景程式</Text>}
    {!data ? !read(error) && <Text muted>讀取中…</Text> : sections.length ? sections
      : selected ? !(selected === 'background' && data.backgroundUnavailable) && <EmptyState title={empty[selected]} />
      : agents.length ? <EmptyState title="目前沒有需要查看的動態" />
      : !data.partial && !data.backgroundUnavailable && <EmptyState title="目前沒有 Agent 或背景程式" />}
    {!selected && data && secondary(data, read(prs), background, dispatched)}
  </Stack>
}
