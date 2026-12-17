import type { PluginEvents } from 'orca/host'
import type { Lane, Timeline, TimelineRange } from './protocol'

export type Event = PluginEvents['agent.status.changed']
type Row = Lane & { key: string; last: number; sessionId?: string }
export type History = { lanes: Row[]; coverage: Timeline['coverage'] }
const week = 7 * 86400000
const size = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length

function close(row: Row, at: number) {
  const span = row.spans.at(-1)
  if (span?.end === null) {
    span.end = Math.max(at, span.start)
    if (span.end === span.start) row.spans.pop()
  }
  row.current = null
}

export const titleOf = (text: string) => Array.from(text).slice(0,120).join('')

export function validHistory(value: unknown): value is History {
  const data = value as History
  const state = (s: unknown) => s === 'working' || s === 'waiting'
  return Array.isArray(data?.coverage) && Array.isArray(data.lanes) &&
    data.coverage.every((c,i) => Number.isFinite(c?.start) && Number.isFinite(c.end) &&
      c.start <= c.end && (!i || data.coverage[i-1].end <= c.start)) &&
    data.lanes.every(r => typeof r?.key === 'string' && typeof r.workspaceId === 'string' &&
      (r.terminalId == null || typeof r.terminalId === 'string') &&
      (r.sessionId == null || typeof r.sessionId === 'string') &&
      Number.isFinite(r.last) && typeof r.title === 'string' && (r.current === null || state(r.current)) &&
      Array.isArray(r.spans) && Array.isArray(r.marks) &&
      r.spans.every(s => state(s?.state) && Number.isFinite(s.start) &&
        (s.end === null || Number.isFinite(s.end) && s.end >= s.start)) &&
      r.marks.every(m => Number.isFinite(m?.at) && (m.kind === 'done' || m.kind === 'interrupted')))
}

export function restore(data: History, now: number) {
  const end = Math.min(data.coverage.at(-1)?.end ?? now, now)
  data.coverage = data.coverage.filter(c => c.start < now)
  for (const c of data.coverage) c.end = Math.min(c.end, now)
  for (const row of data.lanes) {
    row.title = titleOf(row.title)
    row.last = Math.min(row.last, now)
    row.marks = row.marks.filter(m => m.at <= now)
    row.spans = row.spans.filter(s => s.start < now)
    for (const span of row.spans) if (span.end !== null) span.end = Math.min(span.end, now)
    close(row, end)
  }
  data.coverage.push({ start: now, end: now })
  trim(data, now)
}

export function trim(data: History, now: number) {
  const from = now - week
  data.coverage = data.coverage.filter(c => c.end >= from)
  for (const c of data.coverage) c.start = Math.max(from, c.start)
  for (const row of data.lanes) {
    row.spans = row.spans.filter(s => s.end === null || s.end > from)
    for (const s of row.spans) s.start = Math.max(s.start, from)
    row.marks = row.marks.filter(m => m.at >= from)
  }
  data.lanes = data.lanes.filter(r => r.spans.length || r.marks.length)
    .sort((a,b) => (b.current ? now : b.last) - (a.current ? now : a.last)).slice(0, 2000)
  // Evict individual old records even when one very busy lane fills the store.
  const limit = 512 * 1024
  if (size(data) <= limit) return
  const items = [
    ...data.coverage.slice(0,-1).map(c => ({ at: c.end, value: c })),
    ...data.lanes.flatMap(r => [
      ...r.spans.map(s => ({ at: s.end ?? Infinity, value: s })),
      ...r.marks.map(m => ({ at: m.at, value: m }))
    ])
  ].sort((a,b) => a.at - b.at)
  const remaining = new Map<object, Row>()
  const counts = new Map<Row, number>()
  for (const row of data.lanes) {
    counts.set(row, row.spans.length + row.marks.length)
    for (const item of [...row.spans, ...row.marks]) remaining.set(item, row)
  }
  let index = 0
  while (size(data) > limit && index < items.length) {
    const drop = new Set<object>()
    let excess = size(data) - limit
    while (excess > 0 && index < items.length) {
      const item = items[index++].value
      drop.add(item)
      excess -= size(item) + 1
      const owner = remaining.get(item)
      if (owner) {
        const left = counts.get(owner)! - 1
        counts.set(owner, left)
        if (!left) excess -= size({ ...owner, spans: [], marks: [] }) - 1
      }
    }
    data.coverage = data.coverage.filter(c => !drop.has(c))
    data.lanes = data.lanes.filter(r => {
      r.spans = r.spans.filter(s => !drop.has(s))
      r.marks = r.marks.filter(m => !drop.has(m))
      return r.spans.length || r.marks.length
    })
  }
}

export function recorder(data: History, titles: Map<string,string>) {
  const temporary = new WeakSet<Row>()
  const seen = new Set<string>()
  return function record(e: Event, seed?: string) {
    const workspaceId = e.workspaceListId || e.workspaceId
    if (!workspaceId || !Number.isFinite(e.receivedAt)) return false
    const key = e.terminalId ? 'terminal:' + e.terminalId : seed ?? 'pane:' + e.paneKey
    const at = e.receivedAt
    let row = data.lanes.find(r => r.workspaceId === workspaceId && r.key === key)
    let reconciled = false
    if (seed && !e.terminalId && e.sessionId) {
      const matches = data.lanes.filter(r => r.workspaceId === workspaceId && r.sessionId === e.sessionId)
      if (matches.length === 1) row = matches[0]
    }
    if (!seed) {
      const pending = data.lanes.filter(r => r.workspaceId === workspaceId && temporary.has(r))
      if (row) {
        // A stable pane/terminal can survive a restart even if its old snapshot lacked a session.
        for (const candidate of pending) {
          temporary.delete(candidate)
          if (candidate === row) continue
          if (e.sessionId && candidate.sessionId === e.sessionId) {
            data.lanes.splice(data.lanes.indexOf(candidate), 1)
          } else close(candidate, at)
          reconciled = true
        }
      } else {
        const matches = pending.filter(r => e.sessionId && r.sessionId === e.sessionId)
        if (matches.length === 1) row = matches[0]
        else if (pending.length === 1 && !seen.has(workspaceId) &&
            (!e.sessionId || !pending[0].sessionId)) row = pending[0]
        if (row) {
          temporary.delete(row)
          row.key = key
          row.terminalId = e.terminalId ?? null
          reconciled = true
        } else for (const candidate of pending) {
          close(candidate, at)
          temporary.delete(candidate)
        }
        seen.add(workspaceId)
      }
    }
    const title = titleOf(titles.get(workspaceId) || e.title || row?.title || 'Agent')
    if (!row) {
      row = { key, workspaceId, terminalId: e.terminalId ?? null, title, spans: [], marks: [], current: null, last: 0 }
      data.lanes.push(row)
      if (seed && !e.terminalId) temporary.add(row)
    } else if (seed && !e.terminalId && row.key.startsWith('seed:')) {
      // A previous run may have persisted the snapshot before its first pane event.
      temporary.add(row)
    }
    if (e.sessionId && (seed || at >= row.last)) row.sessionId = e.sessionId
    const state = e.state === 'done' ? null : e.state === 'working' ? 'working' : 'waiting'
    const tail = row.spans.at(-1)
    // A running snapshot can resume a previously closed span after a restart.
    if (seed && state && tail?.end != null && tail.state === state && at <= tail.end &&
        (row.marks.at(-1)?.at ?? -1) < tail.end) {
      tail.end = null
      row.current = state
      row.title = title
      return true
    }
    if (at < row.last || (tail?.end != null && at < tail.end)) return reconciled
    row.last = at
    const renamed = reconciled || row.title !== title
    row.title = title
    const lastMark = row.marks.at(-1)
    if (state && row.current === state) return renamed
    const interrupted = ['failure','cancellation','interruption'].includes(e.mainAgent?.outcome ?? '')
    if (!state && !row.current && lastMark && lastMark.at >= (tail?.end ?? 0)) {
      // A startup done snapshot has no outcome. A later event may supply it.
      if (!interrupted || lastMark.kind === 'interrupted') return renamed
      lastMark.kind = 'interrupted'
      return true
    }
    close(row, at)
    row.current = state
    if (state) row.spans.push({ state, start: at, end: null })
    else row.marks.push({ at, kind: interrupted ? 'interrupted' : 'done' })
    return true
  }
}

export function query(data: History, range: TimelineRange, to: number, memoryOnly: boolean): Timeline {
  const from = range === 'today' ? new Date(to).setHours(0,0,0,0) : to - (range === '30m' ? 30 : 120) * 60000
  const coverage = data.coverage.filter(c => c.end >= from && c.start <= to)
    .map(c => ({ start: Math.max(c.start, from), end: Math.min(c.end, to) }))
  const lanes: Lane[] = []
  for (const row of data.lanes) {
    const { title, workspaceId, terminalId, current } = row
    const spans = row.spans.filter(s => s.start <= to && (s.end === null || s.end > from))
      .map(s => ({ ...s, start: Math.max(from,s.start), end: s.end === null ? null : Math.min(to,s.end) }))
    const marks = row.marks.filter(m => m.at >= from && m.at <= to)
    if (spans.length || marks.length) lanes.push({ title, workspaceId, terminalId, current, spans, marks })
  }
  return { range, from, to, memoryOnly, coverage, lanes }
}
