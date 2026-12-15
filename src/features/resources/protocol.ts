import type { PressureLevel } from './memory'

export type Usage = { cpu: number; memory: number }
export type Group = 'agent' | 'mcp' | 'dev-server' | 'docker' | 'other'
export type Load = Usage & { name: string; groups: Partial<Record<Group, Usage>> }
export type Reading = {
  name: string
  level: 'local' | 'basic'
  cpu: number | null
  used: number | null
  total: number | null
  swap?: number | null
  pressure?: PressureLevel | null
}
export type Machine = Reading & { cpuTrend: string; memoryTrend: string }
export type Snapshot = {
  machines: Machine[]
  loads: Load[]
  warnings: string[]
  warming: boolean
}

declare module 'orca' {
  interface PluginRequests {
    'resources.snapshot': { output: Snapshot | null }
  }
  interface PluginPanelEvents {
    'resources.changed': null
  }
}
