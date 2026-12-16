import { atom, Badge, Card, Collapsible, EmptyState, Heading, plugin, Progress, read, Row, set, Stack, Text, type PanelContext, type ReadonlyAtom } from 'orca'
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
const percent = (value: number | null) => value === null ? '—' : value.toFixed(1) + '%'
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

function Host({ m }: { m: Machine }) {
  return (
    <Card>
      <Stack gap="sm">
        <Row justify="between" wrap>
          <Text weight="semibold" truncate>{m.name}</Text>
          {m.level === 'basic' ? <Badge>{m.total ? '遠端 · 基本' : '遠端 · 基本 · 無法連線'}</Badge> :
            <Badge tone={m.pressure === 'critical' ? 'danger' : m.pressure === 'warning' ? 'warning' : 'neutral'}>
              記憶體壓力 {m.pressure ? pressure[m.pressure] : '—'}
            </Badge>}
        </Row>
        <Row justify="between" wrap>
          <Text>{m.level === 'basic' ? 'CPU（估算）' : 'CPU'}</Text>
          <Text>{percent(m.cpu)}</Text>
        </Row>
        {m.cpu !== null && <Progress label={m.name + ' CPU ' + percent(m.cpu)} labelHidden value={m.cpu} />}
        {m.cpuTrend && <Text size="xs" muted>{compact(m.cpuTrend)}</Text>}
        <Row justify="between" wrap>
          <Text>記憶體</Text>
          <Text>{bytes(m.used)} / {bytes(m.total)}</Text>
        </Row>
        {m.used !== null && !!m.total && <Progress label={m.name + ' 記憶體'} labelHidden value={100 * m.used / m.total} />}
        {m.memoryTrend && <Text size="xs" muted>{compact(m.memoryTrend)}</Text>}
        {m.level === 'local' && <Text size="sm" muted>Swap 已用 {bytes(m.swap ?? null)}</Text>}
      </Stack>
    </Card>
  )
}

function Worktree({ load, warming, value, metric, expanded }: {
  load: Load; warming: boolean; value: number; metric: string; expanded: boolean
}) {
  return <Stack gap="xs">
    <Collapsible title={load.name} description={usage(load, warming)} defaultOpen={expanded}>
      <Stack gap="xs">
        {(Object.keys(names) as Group[]).map(key => {
          const group = load.groups[key]
          return group && <Row key={key} justify="between" wrap>
            <Text size="sm" muted>{names[key]}</Text>
            <Text size="sm">{usage(group, warming && key !== 'docker')}</Text>
          </Row>
        })}
        {!Object.keys(load.groups).length && <Text muted>未偵測到程序或容器</Text>}
      </Stack>
    </Collapsible>
    <Progress label={load.name + '相對' + metric + '用量'} labelHidden value={value} />
  </Stack>
}

export default function ResourcesTab() {
  const data = read(snapshot)
  if (read(failed)) return <Text muted>暫時無法讀取資源</Text>
  if (!data) return <Text muted>正在取樣…</Text>
  const sorted = [...data.loads].sort((a, b) => b.cpu - a.cpu || b.memory - a.memory)
  const metric = !data.warming && sorted[0]?.cpu > 0 ? 'cpu' : 'memory'
  const maximum = sorted.reduce((max, load) => Math.max(max, load[metric]), 0)
  const rows = sorted.map((load, index) => <Worktree key={load.name} load={load} warming={data.warming}
    metric={metric === 'cpu' ? 'CPU' : '記憶體'} value={maximum ? 100 * load[metric] / maximum : 0} expanded={index === 0} />)
  return (
    <Stack gap="md">
      <Heading level={2}>整機資源</Heading>
      <Text muted size="xs">近 30 分鐘，每格兩分鐘峰值，右側為最新</Text>
      {data.machines.map(m => <Host key={m.name} m={m} />)}
      {data.warnings.map(message => <Text tone="warning" size="sm">{message}</Text>)}
      <Heading level={2}>本機工作區</Heading>
      <Text muted size="xs">CPU（單核心 100%） · 記憶體</Text>
      {data.warming && <Text muted>正在計算程序 CPU…</Text>}
      {!rows.length ? <EmptyState title="尚無工作區用量" /> : <>
        <Text muted size="xs">進度條以用量最高的工作區為基準（{metric === 'cpu' ? 'CPU' : '記憶體'}）</Text>
        {rows.slice(0, 5)}
        {rows.length > 5 && <Collapsible title={`其他 ${rows.length - 5} 個`}>
          <Stack gap="sm">{rows.slice(5)}</Stack>
        </Collapsible>}
      </>}
    </Stack>
  )
}
