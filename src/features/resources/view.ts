import type { Machine, Group, Usage, Snapshot } from './protocol'
import { bar, icon, esc, note, message, meter, title, type UI } from '../../panel/ui'
const bytes = (n?: number | null) =>
  n == null ? '—' : n >= 2 ** 30 ? (n / 2 ** 30).toFixed(1) + ' GiB' : Math.round(n / 2 ** 20) + ' MiB'
const percent = (n: number | null) => (n == null ? '—' : Math.round(n * 10) / 10 + '%')
function card(m: Machine) {
  const offline = m.level === 'basic' && (m.total === 0 || (m.cpu === null && m.total === null))
  const pressure = offline
    ? ''
    : m.pressure === 'critical'
      ? '壓力嚴重'
      : m.pressure === 'warning'
        ? '壓力偏高'
        : ''
  function line(label: string, n: number | null) {
    const value = offline ? null : n,
      warn = label === '記憶體' && (value ?? 0) >= 75
    return (
      '<div class="meter"><span class="k">' +
      label +
      '</span>' +
      meter(value ?? 0, 'bar', warn ? 'wt' : 'wk') +
      '<span class="v ' +
      (warn ? 'c-wait' : '') +
      '">' +
      percent(value) +
      '</span></div>'
    )
  }
  const trend = offline ? '' : m.cpuTrend
  return (
    '<div class="card ' +
    (pressure ? m.pressure : '') +
    '"><div class="ch"><b title="' +
    esc(m.name) +
    '">' +
    esc(m.name) +
    '</b><span class="meta">' +
    (offline ? '離線 · ' : '') +
    'Swap ' +
    bytes(offline ? null : m.swap) +
    '</span></div>' +
    (pressure ? note(pressure, m.pressure === 'critical' ? 'c-fail' : 'c-wait') : '') +
    line('CPU', m.cpu) +
    line('記憶體', m.total && m.used != null ? (100 * m.used) / m.total : null) +
    '<div class="spark" title="近 30 分鐘 CPU">' +
    (trend
      ? [...trend.padStart(30, '·')]
          .map((c) => '<i style="height:' + 12.5 * ('▁▂▃▄▅▆▇█'.indexOf(c) + 1) + '%"></i>')
          .join('')
      : '—') +
    '</div><div class="spark-l"><span>30 分前</span><span>CPU</span><span>現在</span></div></div>'
  )
}
const groups = {
  agent: ['bot', 'Agent'],
  mcp: ['plug', 'MCP'],
  'dev-server': ['globe', '開發伺服器'],
  docker: ['pkg', 'Docker'],
  other: ['folder', '其他程序'],
}
export function resources(ui: UI, s: Snapshot | null, seconds?: number) {
  if (!s) return bar('', '') + message('正在取樣…')
  const value = (r: Usage) => (s.warming ? r.memory : r.cpu)
  const compare = (a: Usage, b: Usage) => value(b) - value(a) || b.memory - a.memory
  const sorted = [...s.loads].sort(compare)
  const rows = sorted.map((r) => {
    const list = (Object.keys(r.groups) as Group[])
      .filter((k) => r.groups[k])
      .sort((a, b) => compare(r.groups[a]!, r.groups[b]!))
    const top = groups[list[0]],
      description = top
        ? '主要是' + top[1] + (list.length > 1 ? '，另 ' + (list.length - 1) + ' 類' : '')
        : '未偵測到程序或容器'
    return (
      '<div class="mrow ' +
      (s.warming ? 'memory' : '') +
      '" title="' +
      description +
      '">' +
      icon(top?.[0] ?? 'folder', 'c-mu') +
      title(r.name) +
      '<span class="v">' +
      (s.warming ? bytes(r.memory) : percent(r.cpu)) +
      '</span>' +
      meter((100 * value(r)) / Math.max(1, value(sorted[0]))) +
      '</div>'
    )
  })
  return (
    bar('', s.machines.length + ' 台主機' + (seconds ? ' · 每 ' + seconds + ' 秒取樣' : '')) +
    s.machines.map(card).join('') +
    s.warnings.map((w) => note(w, 'wait')).join('') +
    '<div class="sh"><span></span><span>工作區 · ' +
    (s.warming ? '記憶體（CPU 暖機中）' : 'CPU') +
    '</span><span>' +
    rows.length +
    '</span></div>' +
    (rows.slice(0, 5).join('') || message('尚無工作區用量')) +
    (rows.length > 5 ? ui.fold('other', '其他', rows.length - 5, () => rows.slice(5).join('')) : '')
  )
}
