// Adapted from Juanpe/orca-pit-wall @ 8609658bdecce832b95316d4756bf8a60584dd14 (MIT, licenses/pit-wall.txt)
export type State = 'waiting' | 'working' | 'idle'
export type Target = { workspaceId: string; terminalId?: string | null }
export type Entry = Target & { title: string; detail: string; state: State }
export type Board = { agents: Entry[]; spaces: Entry[]; partial: boolean }
export type Pull = Target & { title: string; detail: string; failing: boolean }

declare module 'orca' {
  interface PluginRequests {
    'overview.board': { output: Board }
    'overview.prs': { output: Pull[] | null }
    'overview.open': { input: Target; output: boolean }
  }
  interface PluginPanelEvents {
    'overview.changed': null
  }
}
