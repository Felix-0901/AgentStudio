import { atom, Box, Callout, Collapsible, EmptyState, Heading, List, ListItem, plugin, Progress, read, Row, set, Stack, Text, type PanelContext, type ReadonlyAtom } from 'orca'
import type { Group, Load, Machine, Snapshot, Usage } from './protocol'

const snapshot = atom<Snapshot | null>(null)
const failed = atom(false)

export function setupTab(ctx: PanelContext, selected?: ReadonlyAtom<string>) {
  let enabled = false
  let active = false
  let lastRequest = 0
  let version = 0
  const visible = () => enabled && !ctx.signal.aborted && read(ctx.visible) && (!selected || read(selected) === 'resources')
  async function refresh() {
    lastRequest = Date.now()
    const request = ++version
    try {
      const next = await plugin.request('resources.snapshot')
      if (request !== version || ctx.signal.aborted) return
      set(snapshot, next)
      set(failed, false)
    } catch {
      if (request === version && !ctx.signal.aborted) set(failed, true)
    }
  }
  function update(changed = false) {
    const next = visible()
    // Keep a visible tab active even when the sampling interval itself is 60 seconds.
    if (next && (!active || changed || Date.now() - lastRequest >= 30_000)) void refresh()
    active = next
  }
  const timer = setInterval(() => update(), 1000)
  ctx.subscriptions.push(
    { dispose: () => clearInterval(timer) },
    plugin.on('resources.changed', () => update(true)),
    plugin.on('core.featuresChanged', features => {
      enabled = features.resources
      if (!enabled) {
        version++
        set(snapshot, null)
      }
      update()
    })
  )
  // The shell resolves the active tab asynchronously from core.features. Check again
  // after that initial request, before waiting for the first visibility timer.
  function initialize(value: boolean) {
    if (ctx.signal.aborted || version !== 0) return
    enabled = value
    update()
  }
  if (selected) void plugin.request('core.features').then(features => initialize(features.resources), () => initialize(true))
  else initialize(true)
}

const names: Record<Group, string> = {
  agent: 'Agent', mcp: 'MCP', 'dev-server': '開發伺服器', docker: 'Docker', other: '其他程序'
}
const pressure = { normal: '正常', warning: '偏高', critical: '嚴重' }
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

function Meter({ label, value, display }: { label: string; value: number | null; display: string }) {
  return <Row align="center" gap="sm">
    <Text>{label}</Text>
    <Box grow>{value !== null && <Progress label={label} labelHidden value={value} />}</Box>
    <Text>{display}</Text>
  </Row>
}

function LocalHost({ m }: { m: Machine }) {
  const memory = m.used !== null && m.total ? 100 * m.used / m.total : null
  return <Stack gap="xs">
    <Row justify="between" wrap>
      <Text weight="semibold">{m.name}</Text>
      {(m.pressure === 'warning' || m.pressure === 'critical') &&
        <Text tone={m.pressure === 'critical' ? 'danger' : 'warning'}>{'記憶體壓力 ' + pressure[m.pressure]}</Text>}
    </Row>
    <Meter label="CPU" value={m.cpu} display={percent(m.cpu)} />
    <Meter label="記憶體" value={memory} display={bytes(m.used) + ' / ' + bytes(m.total)} />
    <Collapsible title="趨勢與 Swap" defaultOpen={false}>
      <Stack gap="xs">
        <Text muted size="xs">近 30 分鐘 · 每格為兩分鐘峰值 · 右側最新</Text>
        <Text size="sm">CPU {compact(m.cpuTrend) || '—'}</Text>
        <Text size="sm">記憶體 {compact(m.memoryTrend) || '—'}</Text>
        <Text size="sm">Swap 已用 {bytes(m.swap ?? null)}</Text>
      </Stack>
    </Collapsible>
  </Stack>
}

function Worktrees({ loads, warming }: { loads: Load[]; warming: boolean }) {
  return <List>{loads.map((load, index) => {
    const parts = (Object.keys(names) as Group[]).flatMap(key => {
      const group = load.groups[key]
      return group ? [names[key] + ' ' + usage(group, warming && key !== 'docker')] : []
    })
    return <ListItem key={index} title={load.name} icon={load.groups['dev-server'] ? 'globe' : 'folder'}
      description={parts.join(' · ') || '未偵測到程序或容器'}>
      <Text muted>{warming ? bytes(load.memory) : 'CPU ' + percent(load.cpu)}</Text>
    </ListItem>
  })}</List>
}

export default function ResourcesTab() {
  const data = read(snapshot)
  if (read(failed)) return <Text tone="danger">暫時無法讀取資源</Text>
  if (!data) return <Text muted>正在取樣…</Text>
  const sorted = [...data.loads].sort((a, b) => data.warming
    ? b.memory - a.memory
    : b.cpu - a.cpu || b.memory - a.memory)
  const remotes = data.machines.filter(m => m.level === 'basic')
  return <Stack gap="md">
    {data.machines.filter(m => m.level === 'local').map(m => <LocalHost key={m.name} m={m} />)}
    {remotes.length > 0 && <List>{remotes.map(m =>
      <ListItem key={m.name} title={m.name} icon="cloud">
        <Text muted>{m.cpu !== null ? 'CPU ' + percent(m.cpu) : m.total ? 'CPU —' : '無法連線'}</Text>
      </ListItem>
    )}</List>}
    {data.warnings.length > 0 && <Callout tone="warning" icon="warning">
      <Stack gap="xs">{data.warnings.map(message => <Text key={message}>{message}</Text>)}</Stack>
    </Callout>}
    <Heading level={2}>最吃資源的工作區</Heading>
    {data.warming && <Text muted size="xs">正在計算程序 CPU，暫依記憶體排序。</Text>}
    {!sorted.length ? <EmptyState title="尚無工作區用量" /> : <>
      <Worktrees loads={sorted.slice(0, 3)} warming={data.warming} />
      {sorted.length > 3 && <Collapsible title={`其他 ${sorted.length - 3} 個`} defaultOpen={false}>
        <Worktrees loads={sorted.slice(3)} warming={data.warming} />
      </Collapsible>}
    </>}
  </Stack>
}
