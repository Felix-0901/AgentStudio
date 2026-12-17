import type { Timeline, Lane } from './protocol'
import type { Target, Board } from '../overview/protocol'
import { bar, icon, title, note, message, segment, time, duration, type UI } from '../../panel/ui'
export const key = (t: Target) => JSON.stringify([t.workspaceId, t.terminalId ?? null])
export function track(t: Timeline, l: Lane, mini = false) {
  const pos = (n: number) => Math.min(100, Math.max(0, (100 * (n - t.from)) / Math.max(1, t.to - t.from)))
  const block = (a: number, b: number, c: string) =>
    `<i class="${c}" style="left:${pos(a)}%;width:${pos(b) - pos(a)}%"></i>`
  return (
    '<div class="' +
    (mini ? 'strip' : 'track') +
    '">' +
    t.coverage.map((c) => block(c.start, c.end, 'gap')).join('') +
    l.spans.map((s) => block(s.start, s.end ?? t.to, s.state === 'working' ? 'wk' : 'wt')).join('') +
    l.marks
      .map(
        (m) =>
          `<span class="pt ${m.kind === 'done' ? 'dn' : 'bad'}" style="left:clamp(4px,${pos(m.at)}%,100% - 4px)"></span>`,
      )
      .join('') +
    '</div>'
  )
}
export const timelineBar = (ui: UI, meta = '') =>
  bar(segment('timeline', { '30m': '30 分', '2h': '2 小時', today: '今天' }, ui.timeline), meta)
export function timeline(ui: UI, t: Timeline, board?: Board | null) {
  const agents = new Map(board?.agents.map((a) => [key(a), a]))
  const lanes = new Map<number, Lane>()
  for (const l of t.lanes) {
    const a = agents.get(key(l))
    if (a) lanes.set(a.id, l)
  }
  const children = new Map<Lane, Lane[]>()
  const roots = t.lanes.filter((l) => {
    const id = agents.get(key(l))?.parentId,
      parent = id == null ? null : lanes.get(id)
    if (!parent || parent === l) return true
    children.set(parent, [...(children.get(parent) ?? []), l])
    return false
  })
  const seen = new Set<Lane>()
  function row(l: Lane, child = false): string {
    if (seen.has(l)) return ''
    seen.add(l)
    const status = l.current ?? l.marks.at(-1)?.kind ?? 'unknown'
    const [name, color, label] = {
      working: ['bot', 'work', '工作中'],
      waiting: ['clock', 'wait', '等你'],
      done: ['check', 'done', '完成'],
      interrupted: ['x', 'fail', '中斷'],
      unknown: ['clock', 'mu', '—'],
    }[status]
    const started = agents.get(key(l))?.stateStartedAt
    const elapsed = status === 'waiting' && started != null ? ' ' + duration(started) : ''
    return (
      '<div class="lane ' +
      (child ? 'child' : '') +
      '"><div class="hd">' +
      icon(child ? 'send' : name, child ? 's12 c-dim' : 'c-' + color) +
      title(l.title) +
      '<span class="v c-' +
      color +
      '">' +
      label +
      elapsed +
      '</span></div>' +
      track(t, l) +
      '</div>' +
      (children.get(l) ?? []).map((c) => row(c, true)).join('')
    )
  }
  return (
    timelineBar(ui, t.lanes.length + ' 個 Agent') +
    note(t.memoryOnly ? '紀錄只保存在這次開啟期間' : '') +
    note(board === null || board?.partial ? '部分派工關係未取得' : '') +
    (t.lanes.length
      ? '<div class="axis">' +
        [0, 1, 2].map((i) => '<span>' + time(t.from + ((t.to - t.from) * i) / 3) + '</span>').join('') +
        '<span>現在</span></div>' +
        [...roots, ...t.lanes].map((l) => row(l)).join('')
      : message('這段時間沒有 Agent 紀錄')) +
    '<div class="legend">' +
    Object.entries({ wk: '工作', wt: '等你', dn: '完成', bad: '中斷', hatch: '無紀錄' })
      .map(([c, s]) => '<span><i class="sw ' + c + '"></i>' + s + '</span>')
      .join('') +
    '</div>'
  )
}
