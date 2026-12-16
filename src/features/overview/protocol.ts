// Adapted from Juanpe/orca-pit-wall @ 8609658bdecce832b95316d4756bf8a60584dd14 (MIT, licenses/pit-wall.txt)
import type { OverviewSummary } from '../../core/protocol'

export type Summary = OverviewSummary
export type State = 'waiting' | 'working' | 'unread' | 'idle'
export type Target = { workspaceId: string; terminalId?: string | null }
export type Entry = Target & { title: string; detail: string; state: State; stateStartedAt?: number }
// IDs only link rows in this snapshot. No session, pane or task identifiers leave the worker.
export type Agent = Omit<Entry, 'state'> & {
  id: number
  parentId?: number
  state: State | 'delegated'
  dispatched: boolean
  dispatchState?: 'working' | 'done' | 'interrupted'
  description?: string
}
export type Background = { workspaceId: string; title: string; state: 'background'; kind: '網站' | '監看' | '建置' | '測試' | '腳本' | '容器'; count: number; port?: number; startedAt: number }
export type Board = { background: Background[]; backgroundUnavailable?: boolean; agents: Agent[]; spaces: Entry[]; partial: boolean }
export type Pull = Target & { title: string; detail: string; failing: boolean }

export type PullList = { rows: Pull[]; truncated: boolean }

declare module 'orca' {
  interface PluginRequests {
    'overview.board': { output: Board }
    'overview.prs': { output: PullList | null }
    'overview.open': { input: Target; output: boolean }
  }
  interface PluginPanelEvents {
    'overview.changed': null
  }
}
