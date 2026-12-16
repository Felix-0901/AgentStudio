export type Kind = 'skill' | 'mcp' | 'agent' | 'plugin'
export type AI = 'Claude' | 'Codex' | 'Gemini' | '共用'
export interface Item {
  ai: AI
  kind: Kind
  name: string
  project: string
  tokens: number | null
}
export interface Usage extends Item {
  count: number
  last: number
  projects: string[]
}
export interface Snapshot {
  rows: Usage[]
  projects: string[]
  pending: boolean
  partial: boolean
}
export interface Filter {
  days: number
  project: string
}
declare module 'orca' {
  interface PluginRequests {
    'skills.snapshot': { input: Filter; output: Snapshot }
    'skills.pause': { output: boolean }
  }
}
