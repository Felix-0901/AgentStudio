import { ORCA_CLI } from '../../core/orca-cli'
import { isDispatched } from './model'
import { run } from './servers'

type Candidate = { state: string; dispatched: boolean }
type Groups = Map<string, Candidate[]>
type Workspace = { path: string; hostId: string | null }

function key(path: string, agent: string) {
  return JSON.stringify([path, agent.toLowerCase()])
}

function parseGroups(stdout: string): Groups {
  const { ok, result } = JSON.parse(stdout)
  const groups: Groups = new Map()
  if (!ok || result?.truncated || !Array.isArray(result?.agents)) return groups
  for (const row of result.agents) {
    if (row.hostId != null && row.hostId !== 'local') continue
    if (typeof row.worktreeId !== 'string' || typeof row.agent !== 'string') continue
    const separator = row.worktreeId.indexOf('::')
    if (separator < 1) continue
    const path = row.worktreeId.slice(separator + 2)
    if (!path.startsWith('/')) continue
    const id = key(path, row.agent)
    const group = groups.get(id) ?? []
    group.push({ state: row.state, dispatched: typeof row.title === 'string' && isDispatched(row.title) })
    groups.set(id, group)
  }
  return groups
}

export function matchesDispatch(groups: Groups, workspace: Workspace, agent: string | null, state: string) {
  if (!agent || (workspace.hostId != null && workspace.hostId !== 'local')) return false
  const group = groups.get(key(workspace.path, agent))
  if (!group?.length) return false
  if (group.every(row => row.dispatched === group[0].dispatched)) return group[0].dispatched
  // Use the raw host state before the UI merges blocked and waiting.
  const matching = group.filter(row => row.state === state)
  return matching.length > 0 && matching.every(row => row.dispatched)
}

export function dispatchSampler(signal: AbortSignal, execute = run, now = Date.now) {
  let expires = 0
  let sample: Promise<Groups> | undefined
  async function scan() {
    const stdout = await execute(ORCA_CLI, ['agent', 'list', '--json'], signal, 5000)
    return parseGroups(stdout)
  }
  return () => {
    if (signal.aborted) return Promise.resolve<Groups>(new Map())
    if (!sample || now() >= expires) {
      expires = now() + 12_000
      sample = scan().catch(() => new Map())
    }
    return sample
  }
}
