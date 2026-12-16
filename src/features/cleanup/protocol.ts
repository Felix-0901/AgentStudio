// Adapted from brodesigns/orca-session-check @ bb2f77a243cbace5cd3ef120475c281a67b925ae (MIT, licenses/session-check.txt)
export interface Session {
  workspaceId: string
  title: string
  agent: 'waiting' | 'working' | 'unknown' | null
  reasons: string[]
  secrets: string[]
}
export type Scan = { rows: Session[]; truncated: boolean; at: number }

declare module 'orca' {
  interface PluginRequests {
    'cleanup.scan': { output: Scan }
    'cleanup.open': { input: { workspaceId: string }; output: boolean }
  }
}
