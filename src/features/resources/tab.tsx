import { atom, Box, Callout, Collapsible, EmptyState, Grid, IconButton, List, ListItem, plugin, Progress, read, Row, set, Stack, Text, type IconName, type PanelContext, type ReadonlyAtom } from 'orca'
import type { Group, Load, Machine, Snapshot, Usage } from './protocol'

const snapshot = atom<Snapshot | null>(null)
const failed = atom(false)

let lastRequest = 0
let version = 0

async function refresh() {
  lastRequest = Date.now()
  const request = ++version
  try {
    const next = await plugin.request('resources.snapshot')
    if (request !== version) return
    set(snapshot, next)
    set(failed, false)
  } catch {
    if (request === version) set(failed, true)
  }
}

export function setupTab(ctx: PanelContext, selected?: ReadonlyAtom<string>) {
  let enabled = false
  let active = false
  let started = false
  const visible = () => enabled && !ctx.signal.aborted && read(ctx.visible) && (!selected || read(selected) === 'resources')
  function update(changed = false) {
    const next = visible()
    // Keep a visible tab active even when the sampling interval itself is 60 seconds.
    if (next && (!active || changed || Date.now() - lastRequest >= 30_000)) void refresh()
    active = next
  }
  function applyFeatures(value: boolean) {
    started = true
    enabled = value
    if (!enabled) {
      version++
      set(snapshot, null)
    }
    update()
  }
  const timer = setInterval(() => update(), 1000)
  ctx.subscriptions.push(
    { dispose() { clearInterval(timer); version++ } },
    plugin.on('resources.changed', () => update(true)),
    plugin.on('core.featuresChanged', features => applyFeatures(features.resources))
  )
  // The shell resolves the active tab asynchronously from core.features. Check again
  // after that initial request, before waiting for the first visibility timer.
  function initialize(value: boolean) {
    if (ctx.signal.aborted || started) return
    applyFeatures(value)
  }
  if (selected) void plugin.request('core.features').then(features => initialize(features.resources), () => initialize(true))
  else initialize(true)
}

const names: Record<Group, string> = {
  agent: 'Agent', mcp: 'MCP', 'dev-server': '開發伺服器', docker: 'Docker', other: '其他程序'
}
const icons: Record<Group, IconName> = {
  agent: 'bot', mcp: 'plug', 'dev-server': 'globe', docker: 'package', other: 'folder'
}
const percent = (value: number | null) => value === null ? '—' : String(Math.round(value * 10) / 10) + '%'
function bytes(n: number | null) {
  if (n === null) return '—'
  return n >= 2 ** 30 ? (n / 2 ** 30).toFixed(1) + ' GiB' : Math.round(n / 2 ** 20) + ' MiB'
}
function usage(u: Usage, warming: boolean) {
  return (warming ? '—' : percent(u.cpu)) + ' · ' + bytes(u.memory)
}

// Two minutes per cell to fit a narrow sidebar.
function compact(graph: string) {
  return graph.replace(/../gu, pair => pair[0] > pair[1] ? pair[0] : pair[1])
}

function Meter({ label, value }: { label: string; value: number | null }) {
  return <Stack gap="xs">
    <Row justify="between" align="center" wrap>
      <Text muted size="xs">{label}</Text>
      <Text size="md" weight="semibold">{percent(value)}</Text>
    </Row>
    {value !== null && <Progress label={label} labelHidden value={value} />}
  </Stack>
}

function MachineCard({ machine }: { machine: Machine }) {
  const local = machine.level === 'local'
  const offline = !local && (machine.total === 0 || (machine.cpu === null && machine.total === null))
  const memory = local && machine.used !== null && machine.total ? 100 * machine.used / machine.total : null
  const tone = machine.pressure === 'critical' ? 'danger' : machine.pressure === 'warning' ? 'warning' : undefined
  const trend = compact(machine.cpuTrend)
  const memoryTrend = local ? compact(machine.memoryTrend) : ''
  return <Box border={tone ?? true} background="card" radius="md" padding="sm" gap="xs">
    <Row justify="between" wrap>
      <Text size="sm" weight="semibold">{machine.name}</Text>
      {tone && <Text size="xs" tone={tone}>{tone === 'danger' ? '壓力嚴重' : '壓力偏高'}</Text>}
    </Row>
    {offline ? <Text muted>離線</Text> : <>
      <Meter label="CPU" value={machine.cpu} />
      <Meter label="記憶體" value={memory} />
      {local && <Text muted size="xs">Swap 已用 {bytes(machine.swap ?? null)}</Text>}
      {(trend || memoryTrend) && <Text muted size="xs">
        {[trend && 'CPU ' + trend, memoryTrend && '記憶體 ' + memoryTrend].filter(Boolean).join(' · ')}
      </Text>}
    </>}
  </Box>
}

function Worktrees({ loads, warming }: { loads: Load[]; warming: boolean }) {
  return <List>{loads.map((load, index) => {
    const groups = (Object.keys(names) as Group[]).flatMap(key => {
      const group = load.groups[key]
      return group ? [{ key, ...group }] : []
    }).sort((a, b) => warming ? b.memory - a.memory : b.cpu - a.cpu || b.memory - a.memory)
    const parts = groups.map(group => names[group.key] + ' ' + usage(group, warming && group.key !== 'docker'))
    return <ListItem key={index} title={load.name} icon={groups[0] ? icons[groups[0].key] : 'folder'}
      description={parts.join(' · ') || '未偵測到程序或容器'}>
      <Text muted size="sm">{warming ? bytes(load.memory) : percent(load.cpu)}</Text>
    </ListItem>
  })}</List>
}

export default function ResourcesTab() {
  const data = read(snapshot)
  const error = read(failed)
  const sorted = data ? [...data.loads].sort((a, b) => data.warming
    ? b.memory - a.memory
    : b.cpu - a.cpu || b.memory - a.memory) : []
  return <Stack gap="md">
    {!error && data && <>
      <Grid columns={data.machines.length > 1 ? 2 : 1} gap="sm">
        {data.machines.map(m => <MachineCard key={m.name} machine={m} />)}
      </Grid>
      {data.machines.some(m => m.cpuTrend || (m.level === 'local' && m.memoryTrend)) &&
        <Text muted size="xs">近 30 分鐘</Text>}
    </>}
    {!error && !!data?.warnings.length && <Callout tone="warning" icon="warning">
      <Stack gap="xs">{data.warnings.map(message => <Text key={message}>{message}</Text>)}</Stack>
    </Callout>}
    <Row justify="between" align="center">
      <Text muted size="xs">{data?.warming && !error ? '工作區 · 記憶體（CPU 暖機中）' : '工作區 · CPU'}</Text>
      <IconButton icon="refresh" label="重新整理資源" variant="ghost" size="sm" onPress={refresh} />
    </Row>
    {error ? <Text tone="danger">暫時無法讀取資源</Text>
      : !data ? <Text muted>正在取樣…</Text>
      : !sorted.length ? <EmptyState title="尚無工作區用量" /> : <>
        <Worktrees loads={sorted.slice(0, 5)} warming={data.warming} />
        {sorted.length > 5 && <Collapsible title={`其他 ${sorted.length - 5} 個`} defaultOpen={false}>
          <Worktrees loads={sorted.slice(5)} warming={data.warming} />
        </Collapsible>}
      </>}
  </Stack>
}
