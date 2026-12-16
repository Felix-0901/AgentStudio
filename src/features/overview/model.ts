// Adapted from Juanpe/orca-pit-wall @ 8609658bdecce832b95316d4756bf8a60584dd14 (MIT, licenses/pit-wall.txt)
import type { Agent, Entry, Pull, PullList, Background, State } from './protocol'
import type { OverviewSummary } from '../../core/protocol'

export function classify(state?: string, unread = false): State {
  if (state === 'waiting' || state === 'blocked' || state === 'permission') return 'waiting'
  if (state === 'done' && unread) return 'unread'
  return state === 'working' ? 'working' : 'idle'
}

const rank = { waiting: 0, unread: 1, working: 2, background: 3, idle: 4, delegated: 5 }
function started(row: Entry | Agent | Background) {
  return (row.state === 'background' ? row.startedAt : row.stateStartedAt) ?? 0
}

export function compare(a: Entry | Agent | Background, b: Entry | Agent | Background) {
  return rank[a.state] - rank[b.state] || started(b) - started(a) || a.title.localeCompare(b.title)
}

export type Observation = {
  workspaceId: string
  terminalId?: string | null
  title: string
  detail: string
  state: string
  stateStartedAt?: number
  unread?: boolean
  dispatched?: boolean
  interrupted?: boolean
  parent?: Observation
}

/** Assign the main section once. A delegated row remains available in the dispatch details. */
export function classifyAgents(input: Observation[]): Agent[] {
  const ids = new Map(input.map((row, i) => [row, i]))
  const rows = input.map((a, id): Agent => {
    const { workspaceId, terminalId, title, detail, stateStartedAt } = a
    const state = classify(a.state, a.unread)
    const parentId = a.parent && ids.get(a.parent)
    const row: Agent = { workspaceId, terminalId: terminalId ?? null, title, detail, id, state, dispatched: !!a.dispatched }
    if (stateStartedAt != null) row.stateStartedAt = stateStartedAt
    if (parentId != null) row.parentId = parentId
    if (!a.dispatched) return row
    if (state === 'waiting') {
      row.description = ['派工', a.parent?.title || a.parent?.detail].filter(Boolean).join(' · ')
    } else if (a.interrupted) {
      row.state = 'delegated'
      row.dispatchState = 'interrupted'
    } else if (a.state === 'working') {
      row.dispatchState = 'working'
      if (parentId != null) row.state = 'delegated'
      else row.description = '派工'
    } else if (a.state === 'done') {
      row.state = 'delegated'
      row.dispatchState = 'done'
    }
    return row
  })

  const children = new Map<number, Agent[]>()
  for (const child of rows) {
    if (child.parentId == null) continue
    const group = children.get(child.parentId) ?? []
    group.push(child)
    children.set(child.parentId, group)
  }
  // Process descendants first, including a worker that delegated further.
  function aggregate(row: Agent) {
    const group = children.get(row.id)
    if (!group) return
    children.delete(row.id)
    group.forEach(aggregate)
    if (row.dispatchState === 'interrupted') return
    const working = group.filter(child => child.dispatchState === 'working')
    const done = group.filter(child => child.dispatchState === 'done').length
    if (working.length) {
      row.description = '派工 ' + working.length + ' 個工作中'
      const earliest = working.reduce((time, child) => Math.min(time, child.stateStartedAt ?? Infinity), Infinity)
      if (Number.isFinite(earliest)) row.stateStartedAt = earliest
      else if (row.state !== 'waiting' && input[row.id].state !== 'working') delete row.stateStartedAt
      if (row.state === 'waiting') return
      if (row.dispatched) row.dispatchState = 'working'
      row.state = row.parentId == null ? 'working' : 'delegated'
    } else if (row.state === 'unread' && done) {
      row.description = '含 ' + done + ' 個派工完成'
    }
  }
  rows.forEach(aggregate)
  return rows.sort(compare)
}

export function summarize(entries: (Entry | Agent)[], background: Background[]): OverviewSummary {
  const counts = { waiting: 0, working: 0, unread: 0, background: background.length }
  for (const { state } of entries) if (state !== 'idle' && state !== 'delegated') counts[state]++
  return counts
}

export type CliTree = {
  worktreeId: string
  identity?: { key?: string }
  linkedPR?: { number: number; state?: string; title?: string; checksStatus?: string }
}

export function pulls(spaces: Entry[], result: { worktrees: CliTree[]; truncated?: boolean }): PullList {
  const rows: Pull[] = []
  for (const { workspaceId, title } of spaces) {
    const pr = result.worktrees.find(t => t.worktreeId === workspaceId ||
      (t.identity?.key && 'identity:' + t.identity.key === workspaceId))?.linkedPR
    const state = pr?.state?.toLowerCase()
    if (!pr || state === 'merged' || state === 'closed') continue
    const failing = pr.checksStatus === 'failure'
    const checks = failing ? '檢查失敗' : pr.checksStatus === 'pending' ? '檢查中'
      : pr.checksStatus === 'success' ? '檢查通過' : '檢查未知'
    const detail = [title, state === 'draft' ? '草稿' : '', checks].filter(Boolean).join(' · ')
    rows.push({ workspaceId, failing, detail, title: ('#' + pr.number + ' ' + (pr.title || '')).slice(0, 180) })
  }
  rows.sort((a, b) => Number(b.failing) - Number(a.failing))
  return { rows, truncated: result.truncated === true }
}
