import { execFile } from 'node:child_process'
import type { OrcaWorkerApi } from 'orca/worker'

export interface Agent {
  terminalId?: string | null
  sessionId?: string | null
  agent?: string | null
  state: string
  stateStartedAt?: number
  hasTask?: boolean
  anonymousSlot?: string
}
export interface Task {
  id: string
  dispatchId?: string | null
  status?: string
}
export interface Worker {
  terminal?: string | null
  taskId?: string | null
  dispatchId?: string | null
  agent?: string | null
  state?: string
  outcome?: string | null
  terminalState?: string | null
  liveness?: string
}
export interface Run {
  id: string
  coordinator_handle?: string | null
  tasks: Task[]
  workers: Worker[]
}

export type Cli = (args: string[], signal: AbortSignal) => Promise<string>

export const execute: Cli = (args, signal) => new Promise((resolve, reject) => {
  function invoke(binary: string) {
    execFile(binary, args, { signal, encoding: 'utf8', timeout: 5000, maxBuffer: 8 * 1024 * 1024 },
      (error, stdout) => {
        if (error?.code === 'ENOENT' && binary === 'orca') invoke('/opt/homebrew/bin/orca')
        else if (error) reject(Error('Orca CLI failed'))
        else resolve(stdout)
      })
  }
  invoke('orca')
})

export async function listAgents(orca: OrcaWorkerApi, signal: AbortSignal) {
  const { workspaces } = await orca.host.call('workspace.list', { includeStatus: true })
  const result: Agent[] = []
  // Bound host traffic even when many worktrees are open.
  for (let i = 0; i < workspaces.length && !signal.aborted; i += 4) {
    const batch = await Promise.allSettled(workspaces.slice(i, i + 4).map(async ({ id }) => {
      const { agents } = await orca.host.call('agents.list', { workspaceId: id })
      return agents.map(({ terminalId, sessionId, agent, state, stateStartedAt, task }, index) => ({
        terminalId, sessionId, agent, state, stateStartedAt, hasTask: !!task,
        // With no identity we can only track an observation, never attach it to a team.
        anonymousSlot: terminalId || sessionId ? undefined : JSON.stringify([id, stateStartedAt, index])
      }))
    }))
    for (const read of batch) {
      if (read.status === 'fulfilled') result.push(...read.value)
      else if (!signal.aborted) orca.log('[studio] 無法讀取部分工作區')
    }
  }
  return result
}

function rows<T>(data: unknown): T[] {
  if (!Array.isArray(data) || !data.every(row => row && typeof row === 'object')) throw Error('Bad list')
  return data
}

export function runReader(cli: Cli, signal: AbortSignal) {
  // Completed runs remain in run-list. Avoid starting two subprocesses per historical run per tick.
  let archive = new Map<string, string>()
  async function list<T>(command: string, key: string, args: string[]) {
    const output: T[] = []
    const cursors = new Set<string>()
    let cursor: string | undefined
    do {
      const page = cursor ? ['--cursor', cursor] : []
      const response = JSON.parse(await cli(['orchestration', command, ...args, ...page, '--json'], signal))
      if (!response?.ok) throw Error('List unavailable')
      const result = response.result
      output.push(...rows<T>(result[key]))
      cursor = result.nextCursor
      if (cursor) {
        if (typeof cursor !== 'string' || cursors.has(cursor)) throw Error('Bad cursor')
        cursors.add(cursor)
      }
    } while (cursor)
    return output
  }
  return async () => {
    const runs = await list<Pick<Run, 'id' | 'coordinator_handle'> & { updated_at?: string }>('run-list', 'runs', ['--full'])
    const next = new Map<string, string>()
    const result: Run[] = []
    for (const run of runs) {
      if (signal.aborted) throw Error('Stopped')
      if (typeof run.id !== 'string' || !run.id) throw Error('Bad run')
      if (run.updated_at && archive.get(run.id) === run.updated_at) {
        next.set(run.id, run.updated_at)
        continue
      }
      const args = ['--run', run.id]
      const [tasks, workers] = await Promise.all([
        list<Task>('task-list', 'tasks', args), list<Worker>('worker-list', 'workers', args)
      ])
      // Keep the joins in memory, discard titles, objectives and other CLI fields.
      result.push({
        id: run.id, coordinator_handle: run.coordinator_handle,
        tasks: tasks.map(({ id, dispatchId, status }) => ({ id, dispatchId, status })),
        workers: workers.map(({ terminal, taskId, dispatchId, agent, state, outcome, terminalState, liveness }) =>
          ({ terminal, taskId, dispatchId, agent, state, outcome, terminalState, liveness }))
      })
      if (run.updated_at && workers.length && workers.every(w => w.terminalState === 'released') &&
          tasks.every(t => t.status === 'completed' || t.status === 'failed')) {
        next.set(run.id, run.updated_at)
      }
    }
    archive = next
    return result
  }
}
