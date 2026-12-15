import { atom, Badge, Collapsible, Heading, plugin, read, Row, set, Stack, Text, type PanelContext, type ReadonlyAtom } from 'orca'
import type { Group, Machine, Snapshot, Usage } from './protocol'

const snapshot = atom<Snapshot | null>(null)
const failed = atom(false)

export function setupTab(ctx: PanelContext, selected?: ReadonlyAtom<string>) {
  let enabled = true
  let version = 0
  async function refresh() {
    if (!enabled || ctx.signal.aborted || !read(ctx.visible) || (selected && read(selected) !== 'resources')) return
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
  ctx.subscriptions.push(
    plugin.on('resources.changed', refresh),
    plugin.on('core.featuresChanged', features => {
      enabled = features.resources
      version++
      if (enabled) void refresh()
      else set(snapshot, null)
    })
  )
  void refresh()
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
    <Stack gap="xs">
      <Row justify="between" wrap>
        <Text weight="semibold" truncate>{m.name}</Text>
        {m.level === 'basic' ? <Badge>{m.total ? '遠端 · 基本' : '無法連線'}</Badge> :
          <Badge tone={m.pressure === 'critical' ? 'danger' : m.pressure === 'warning' ? 'warning' : 'neutral'}>
            記憶體壓力 {m.pressure ? pressure[m.pressure] : '—'}
          </Badge>}
      </Row>
      <Row justify="between" wrap>
        <Text>{m.level === 'basic' ? 'CPU（估算）' : 'CPU'}</Text>
        <Text>{percent(m.cpu)}</Text>
      </Row>
      <Text size="xs" muted>{compact(m.cpuTrend)}</Text>
      <Row justify="between" wrap>
        <Text>記憶體</Text>
        <Text>{bytes(m.used)} / {bytes(m.total)}</Text>
      </Row>
      <Text size="xs" muted>{compact(m.memoryTrend)}</Text>
      {m.level === 'local' && <Text size="sm" muted>Swap 已用 {bytes(m.swap ?? null)}</Text>}
    </Stack>
  )
}

export default function ResourcesTab() {
  const data = read(snapshot)
  if (read(failed)) return <Text muted>暫時無法讀取資源</Text>
  if (!data) return <Text muted>正在取樣…</Text>
  return (
    <Stack gap="md">
      <Heading level={2}>整機資源</Heading>
      <Text muted size="xs">近 30 分鐘，每格兩分鐘峰值，右側為最新</Text>
      {data.machines.map(m => <Host m={m} />)}
      {data.warnings.map(message => <Text tone="warning" size="sm">{message}</Text>)}
      <Heading level={2}>本機工作區</Heading>
      <Text muted size="xs">CPU（單核心 100%） · 記憶體</Text>
      {data.warming && <Text muted>正在計算程序 CPU…</Text>}
      {!data.loads.length && <Text muted>尚無工作區用量</Text>}
      {data.loads.map((load, index) => (
        <Collapsible title={load.name} description={usage(load, data.warming)} defaultOpen={index === 0}>
          <Stack gap="xs">
            {(Object.keys(names) as Group[]).map(key => {
              const value = load.groups[key]
              return value && (
                <Row justify="between" wrap>
                  <Text size="sm" muted>{names[key]}</Text>
                  <Text size="sm">{usage(value, data.warming && key !== 'docker')}</Text>
                </Row>
              )
            })}
            {!Object.keys(load.groups).length && <Text muted>未偵測到程序或容器</Text>}
          </Stack>
        </Collapsible>
      ))}
    </Stack>
  )
}
