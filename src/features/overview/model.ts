// Adapted from Juanpe/orca-pit-wall @ 8609658bdecce832b95316d4756bf8a60584dd14 (MIT, licenses/pit-wall.txt)
import type { Entry, Pull, PullList, Background, State } from './protocol'
import type { OverviewSummary } from '../../core/protocol'

export function classify(state?: string, unread = false): State {
  if (state === 'waiting' || state === 'blocked' || state === 'permission') return 'waiting'
  if (state === 'done' && unread) return 'unread'
  return state === 'working' ? 'working' : 'idle'
}

const rank = { waiting: 0, unread: 1, working: 2, background: 3, idle: 4 }
function started(row: Entry | Background) {
  return (row.state === 'background' ? row.startedAt : row.stateStartedAt) ?? 0
}

export function compare(a: Entry | Background, b: Entry | Background) {
  return rank[a.state] - rank[b.state] || started(b) - started(a) || a.title.localeCompare(b.title)
}

export function isDispatched(title: string): boolean {
  const raw = title.trimStart()
  return raw.startsWith('【子代理】') || raw.startsWith('你是執行者') || /You are a dispatched worker/i.test(raw)
}

export function cleanTaskTitle(title: string): string {
  const cleaned = title.trim()
    .replace(/^(?:【[^】]*】\s*)+/u, '')
    .replace(/^你是執行者[：:][^。！？\n]*(?:[。！？]|\n|$)/u, '')
    .trim().replace(/\s+/gu, ' ')
  const characters = Array.from(cleaned)
  return characters.length > 40 ? characters.slice(0, 39).join('') + '…' : cleaned
}

export function summarize(entries: Entry[], background: Background[]): OverviewSummary {
  const counts = { waiting: 0, working: 0, unread: 0, background: background.length }
  for (const { state } of entries) if (state !== 'idle') counts[state]++
  return counts
}

type CliTree = {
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
