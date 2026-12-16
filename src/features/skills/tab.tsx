import {
  atom,
  Callout,
  Button,
  Checkbox,
  Collapsible,
  EmptyState,
  Grid,
  IconButton,
  List,
  ListItem,
  plugin,
  read,
  RelativeTime,
  Row,
  Select,
  set,
  Stack,
  Text,
  type IconName,
  type PanelContext,
  type ReadonlyAtom
} from 'orca'
import { inventoryOnly, type Kind, type Snapshot, type Usage } from './protocol'

const data = atom<Snapshot | null>(null)
const days = atom('30')
const project = atom('')
const kind = atom<Kind | null>(null)
const unused = atom(false)
const failed = atom(false)
const filterOpen = atom(false)
const detail = atom<string | null>(null)
const pageSize = 25
const initialLimits = { used: pageSize, unused: pageSize, inventory: pageSize }
const limits = atom(initialLimits)
const revision = atom(0)
const icons: Record<Kind, IconName> = { skill: 'puzzle', agent: 'bot', mcp: 'plug', plugin: 'blocks' }
const types = { skill: '技能', mcp: 'MCP', agent: '子代理', plugin: '外掛' }

export function setupTab(ctx: PanelContext, selected: ReadonlyAtom<string>) {
  let enabled = false
  let visible = false
  let requestId = ''
  const pause = () => {
    if (requestId) void plugin.request('skills.pause', { requestId }).catch(() => {})
  }
  let due = 0
  let version = -1
  const showing = () => enabled && !ctx.signal.aborted && read(ctx.visible) && read(selected) === 'skills'
  async function update() {
    if (!showing()) {
      if (visible) pause()
      visible = false
      return
    }
    if (requestId || (visible && version === read(revision) && due > Date.now())) return
    visible = true
    requestId = Date.now().toString(36) + '/' + Math.random().toString(36).slice(2)
    version = read(revision)
    try {
      const result = await plugin.request('skills.snapshot', {
        requestId,
        days: Number(read(days)),
        project: read(project)
      })
      if (showing() && version === read(revision)) {
        const selectedKind = read(kind)
        if (!result.pending && selectedKind && !result.rows.some(row => row.kind === selectedKind)) {
          set(kind, null)
          resetList()
        }
        set(data, result)
        set(failed, false)
        due = Date.now() + (result.pending ? 100 : 60000)
      }
    } catch {
      if (showing() && version === read(revision)) set(failed, true)
      due = Date.now() + 10000
    } finally {
      requestId = ''
    }
  }
  const timer = setInterval(update, 300)
  ctx.subscriptions.push(
    {
      dispose() {
        clearInterval(timer)
        pause()
      }
    },
    plugin.on('core.featuresChanged', (next) => {
      enabled = next.skills
      if (!enabled) set(data, null)
      void update()
    })
  )
  void plugin.request('core.features').then(
    (next) => {
      enabled = next.skills
      void update()
    },
    () => {}
  )
}

function resetList() {
  set(limits, initialLimits)
  set(detail, null)
}

function reload() {
  resetList()
  set(data, { rows: [], projects: read(data)?.projects ?? [], pending: true, partial: false })
  set(failed, false)
  set(revision, read(revision) + 1)
}

function Filters() {
  const selectedProject = read(project)
  const options = new Set([...(read(data)?.projects ?? []), selectedProject])
  return <Stack gap="sm">
    <Select label="期間" value={read(days)}
      options={['7', '30', '90'].map(value => ({ value, label: '近 ' + value + ' 天' }))}
      onChange={value => { set(days, value); reload() }} />
    <Select label="專案" value={'p' + selectedProject}
      options={[
        { value: 'p', label: '全部專案' },
        ...[...options].filter(Boolean).map(value => ({ value: 'p' + value, label: value }))
      ]}
      onChange={value => { set(project, value.slice(1)); reload() }} />
    <Checkbox label="只看沒用過" checked={read(unused)}
      onChange={value => { set(unused, value); resetList() }} />
    <Text muted size="xs">詞元為每次對話估算。</Text>
  </Stack>
}

function UsageList({ rows }: { rows: Usage[] }) {
  return <List>{rows.map(row => {
    const id = JSON.stringify([row.ai, row.kind, row.name, row.project])
    const expanded = read(detail) === id
    return <ListItem key={id} title={row.name} icon={icons[row.kind]} current={expanded}
      onPress={() => set(detail, expanded ? null : id)}>
      <Stack gap="xs">
        {!inventoryOnly(row) && <Text muted>{row.count} 次</Text>}
        {expanded && <>
          <Text muted size="sm">{row.ai} · {types[row.kind]} · {row.project || '全域'}</Text>
          <Text muted size="sm">{row.tokens === null ? '詞元未知' : '約 ' + row.tokens + ' 詞元'}</Text>
          {row.last ? <Text muted size="sm">最後使用 <RelativeTime at={row.last} /></Text>
            : <Text muted size="sm">{inventoryOnly(row) ? '無法辨識使用次數' : '沒有使用紀錄'}</Text>}
          {row.projects.length > 0 && <Text muted size="sm">{'使用專案 ' + row.projects.join('、')}</Text>}
        </>}
      </Stack>
    </ListItem>
  })}</List>
}

function UsageGroup({ group, title, rows }: { group: keyof typeof initialLimits; title: string; rows: Usage[] }) {
  const limit = read(limits)[group]
  return <Stack gap="xs">
    <Text muted size="xs">{title}</Text>
    <UsageList rows={rows.slice(0, limit)} />
    {rows.length > limit && <Button icon="more" variant="ghost" size="sm"
      onPress={() => set(limits, { ...read(limits), [group]: limit + pageSize })}>顯示更多</Button>}
  </Stack>
}

function clearFilters() {
  const refresh = !!read(project) || read(days) !== '30'
  set(kind, null)
  set(unused, false)
  set(project, '')
  set(days, '30')
  if (refresh) reload()
  else resetList()
}

export default function SkillsTab() {
  const snapshot = read(data)
  const ready = snapshot && !snapshot.pending && !read(failed)
  const selectedKind = read(kind)
  const onlyUnused = read(unused)
  const all = ready ? snapshot.rows : []
  const rows = all.filter(row => !selectedKind || row.kind === selectedKind)
  const tracked = rows.filter(row => !inventoryOnly(row))
  const used = tracked.filter(row => row.count > 0)
    .sort((a, b) => b.count - a.count || (b.tokens ?? 0) - (a.tokens ?? 0))
  const missing = tracked.filter(row => !row.count)
  const inventory = rows.filter(inventoryOnly)
  const filtered = !!selectedKind || !!read(project) || onlyUnused || read(days) !== '30'
  const empty = onlyUnused ? !missing.length : !rows.length
  const top = onlyUnused ? [] : used.slice(0, 5)
  const other = onlyUnused ? [] : used.slice(5)
  const inventoryRows = onlyUnused ? [] : inventory
  const moreTitle = `其他用過 ${other.length} · 沒用過 ${missing.length}`
    + (inventoryRows.length ? ` · 只能盤點 ${inventoryRows.length}` : '')
  return <Stack gap="md">
    {ready && <Grid columns={4} gap="xs">
      {(Object.keys(types) as Kind[]).map(value => {
        const items = all.filter(row => row.kind === value)
        const count = items.filter(row => !inventoryOnly(row) && row.count > 0).length
        return <Button key={value} icon={icons[value]} size="sm"
          tooltip={`${types[value]}：用過 ${count} 個，共 ${items.length} 個`}
          variant={selectedKind === value ? 'solid' : 'outline'} disabled={!items.length}
          onPress={() => { set(kind, selectedKind === value ? null : value); resetList() }}>
          {`${count}/${items.length}`}
        </Button>
      })}
    </Grid>}
    <Row justify="between" align="center">
      <Text>{`近 ${read(days)} 天` + (ready ? ` · ${used.reduce((sum, row) => sum + row.count, 0)} 次` : '')}</Text>
      <Row gap="xs">
        <IconButton icon="filter" label="篩選" variant={read(filterOpen) ? 'outline' : 'ghost'} size="sm"
          onPress={() => set(filterOpen, !read(filterOpen))} />
        <IconButton icon="refresh" label="重新整理" variant="ghost" size="sm" onPress={reload} />
      </Row>
    </Row>
    {read(filterOpen) && <Filters />}
    {read(failed) ? <Text tone="danger">讀取失敗，請重新整理。</Text>
      : !ready ? <Text muted>正在整理本機紀錄…</Text> : <>
        {snapshot.partial && <Callout tone="warning" icon="warning">部分資料未能讀取，沒用過的項目可能偏多。</Callout>}
        {empty ? filtered ? <EmptyState title="沒有符合條件的項目">
          <Button icon="close" variant="outline" size="sm" onPress={clearFilters}>取消篩選</Button>
        </EmptyState> : <EmptyState title="尚無 Skill 項目" /> : <>
          {!!top.length && <UsageList rows={top} />}
          {!!(other.length || missing.length || inventoryRows.length) &&
            <Collapsible key={String(onlyUnused)} title={moreTitle}
              defaultOpen={onlyUnused}>
              <Stack gap="sm">
                {!!other.length && <UsageGroup group="used" title="其他用過" rows={other} />}
                {!!missing.length && <UsageGroup group="unused" title="沒用過" rows={missing} />}
                {!!inventoryRows.length && <>
                  <UsageGroup group="inventory" title="只能盤點、無法計次" rows={inventoryRows} />
                  <Text muted size="xs">Gemini 與 Codex 外掛僅盤點。</Text>
                </>}
              </Stack>
            </Collapsible>}
        </>}
      </>}
  </Stack>
}
