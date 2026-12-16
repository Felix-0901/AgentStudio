import { ORCA_CLI } from '../../core/orca-cli'
import type { CliTree } from './model'
import { run } from './servers'

type Page = { truncated?: boolean; page?: { hasMore?: boolean; nextCursor?: string | null } }
type PsAgent = {
  orcaSessionId?: string | null
  paneKey?: string
  address?: string
  agentType?: string
  state: string
  stateStartedAt?: number
  parentPaneKey?: string | null
  activity?: { childOf?: string | null; foldedChild?: boolean; unread?: boolean }
  mainAgent?: { outcome?: string }
}
type PsTree = CliTree & { hostId: string | null; agents?: PsAgent[] }
type Worker = {
  hostId?: string | null
  dispatchId?: string
  dispatchStatus?: string
  workerState?: string
  terminalState?: string
  agentTerminalHandle?: string
  resource?: {
    worktreeId?: string; endpointIncarnation?: string; terminalHandle?: string
    releaseState?: string; ownershipState?: string; ownerDispatchId?: string
  }
  server?: unknown
  projection?: { host?: { id?: string }; workspace?: { id?: string }; outcome?: string; stage?: { dispatch?: string } }
}
type LineageTree = {
  hostId: string | null; id: string
  lineage?: { origin?: string; capture?: { confidence?: string }; taskId?: string }
}
type Dispatch = {
  task_id?: string; assignee_orca_session_id?: string | null; creator_orca_session_id?: string | null
  status?: string; termination_reason?: unknown; last_failure?: unknown
}
type Assignment = { assignee?: string; creator?: string; interrupted: boolean }
type Match = { worktreeId?: string; endpoint: string; interrupted: boolean; owner: boolean }
const terminalStates = ['active', 'retained', 'reclaimable']
export type CurrentAgent = {
  session?: string; pane?: string; address?: string; detail: string; state: string; stateStartedAt?: number
  unread?: boolean; dispatched: boolean; interrupted: boolean; parent?: CurrentAgent
  parentKey?: string; conflict: boolean
}
type Snapshot = {
  partial: boolean
  prs: { worktrees: CliTree[]; truncated: boolean } | null
  agents: Map<string, CurrentAgent[]>
}

export function local(host: string | null | undefined) {
  return host === null || host === 'local'
}

function id(value: unknown) {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

function interrupted(outcome?: string) {
  return !!outcome && /^(failure|failed|stopped|interruption|interrupted|error|cancelled|canceled|aborted|terminated|timed_out|timeout)$/i.test(outcome)
}

function incomplete(result: Page) {
  return !!(result.truncated || result.page?.hasMore || result.page?.nextCursor)
}

function projectWorker(w: Worker): Match[] {
  const r = w.resource
  if (r?.ownershipState !== 'owned' || w.server || !local(w.hostId ?? null) || !local(w.projection?.host?.id ?? null)) return []
  if (!terminalStates.includes(w.terminalState ?? '') ||
      (r.releaseState && !['not_requested', 'retained', 'reclaimable'].includes(r.releaseState))) return []
  if (r.ownerDispatchId && w.dispatchId !== r.ownerDispatchId) return []
  const workspace = id(w.projection?.workspace?.id)
  if (workspace && r.worktreeId && workspace !== r.worktreeId) return []
  let endpoint = id(r.endpointIncarnation)
  if (!endpoint?.startsWith('structured:')) {
    const handle = id(w.agentTerminalHandle) ?? id(r.terminalHandle)
    if (!handle?.startsWith('term_') || (r.terminalHandle && r.terminalHandle !== handle)) return []
    endpoint = handle
  }
  const failed = w.dispatchStatus === 'failed' || w.projection?.stage?.dispatch === 'failed' ||
    w.workerState === 'failed' || w.workerState === 'stopped' ||
    w.projection?.outcome === 'failed' || w.projection?.outcome === 'stopped'
  return [{ endpoint, worktreeId: id(r.worktreeId) ?? workspace, interrupted: failed, owner: !!r.ownerDispatchId }]
}

function uniqueIndex(agents: CurrentAgent[], field: 'session' | 'pane' | 'address') {
  const index = new Map<string, CurrentAgent | undefined>()
  for (const a of agents) {
    const key = a[field]
    if (key) index.set(key, index.has(key) ? undefined : a)
  }
  return index
}

// Remove every edge in a cycle together, so the result cannot depend on enumeration order.
function removeCycles(agents: CurrentAgent[]) {
  const visited = new Set<CurrentAgent>()
  let conflict = false
  for (const start of agents) {
    const path = new Set<CurrentAgent>()
    let node: CurrentAgent | undefined = start
    while (node && !visited.has(node)) {
      visited.add(node)
      path.add(node)
      node = node.parent
    }
    while (node && path.has(node)) {
      conflict = true
      const next: CurrentAgent | undefined = node.parent
      node.parent = undefined
      node = next
    }
  }
  return conflict
}

/** All CLI data stays in the worker. Cache only the minimal identity and result fields. */
export function dispatchSampler(signal: AbortSignal, execute = run, now = Date.now) {
  let generation = 0
  let primary: { expires: number; value: Awaited<ReturnType<typeof readPs>> } | undefined
  let cache: { expires: number; keys: Set<string>; value: Awaited<ReturnType<typeof supplemental>> } | undefined
  const assignments = new Map<string, Promise<Assignment | null>>()

  async function query<T>(args: string[]): Promise<T> {
    signal.throwIfAborted()
    const response = JSON.parse(await execute(ORCA_CLI, args, signal, 8000))
    if (!response.ok || !response.result) throw new Error('CLI unavailable')
    return response.result
  }

  async function workers(token: number) {
    const matches = new Map<string, Match[]>()
    for (const state of terminalStates) {
      const cursors = new Set<string>()
      let cursor: string | undefined
      do {
        const args = ['orchestration', 'worker-list', '--terminal-state', state, '--json', '--full', '--limit', '100']
        if (cursor) args.push('--cursor', cursor)
        const page = await query<Page & { workers: Worker[]; scope?: { source?: string } }>(args)
        if (generation !== token || (page.scope?.source && page.scope.source !== 'all')) return null
        for (const match of page.workers.flatMap(projectWorker)) {
          const group = matches.get(match.endpoint) ?? []
          group.push(match)
          matches.set(match.endpoint, group)
        }
        cursor = id(page.page?.nextCursor)
        if (!cursor && incomplete(page)) return null
        if (cursor) {
          if (cursors.has(cursor)) return null
          cursors.add(cursor)
        }
      } while (cursor)
    }
    return matches
  }

  async function lineages() {
    const list = await query<Page & { worktrees: LineageTree[] }>(['worktree', 'list', '--json'])
    if (incomplete(list)) return null
    const tasks = new Map<string, string>()
    for (const { hostId, id: tree, lineage } of list.worktrees) {
      if (local(hostId) && lineage?.origin === 'orchestration' && lineage.capture?.confidence === 'explicit' &&
          typeof lineage.taskId === 'string' && lineage.taskId) tasks.set(tree, lineage.taskId)
    }
    return tasks
  }

  function supplemental() {
    return Promise.all([workers(generation).catch(() => null), lineages().catch(() => null)] as const)
  }

  function assignment(task: string) {
    const existing = assignments.get(task)
    if (existing) return existing
    const pending = query<Page & { dispatch: Dispatch }>(['orchestration', 'dispatch-show', '--task', task, '--json', '--full'])
      .then(result => {
        const { task_id, assignee_orca_session_id, creator_orca_session_id, status, termination_reason, last_failure } = result.dispatch
        if (incomplete(result) || (task_id && task_id !== task) || assignee_orca_session_id === undefined) {
          throw new Error('Incomplete dispatch')
        }
        if (status !== 'completed' && status !== 'failed') assignments.delete(task)
        return { assignee: id(assignee_orca_session_id), creator: id(creator_orca_session_id),
          interrupted: status === 'failed' || !!termination_reason || !!last_failure }
      }).catch(() => { assignments.delete(task); return null })
    assignments.set(task, pending)
    return pending
  }

  // Cache a projection, never raw ps data or mutable links from a previous refresh.
  async function readPs() {
    const ps = await query<Page & { worktrees: PsTree[] }>(['worktree', 'ps', '--json']).catch(() => null)
    const trees = new Map<string, { alias?: string; rows: CurrentAgent[] }>()
    if (!Array.isArray(ps?.worktrees)) return { partial: true, prs: null, trees }
    const prs: NonNullable<Snapshot['prs']> = { truncated: incomplete(ps), worktrees: [] }
    let partial = prs.truncated
    for (const tree of ps.worktrees) {
      if (!tree || tree.hostId === undefined || !id(tree.worktreeId)) {
        partial = true
        continue
      }
      if (!local(tree.hostId)) continue
      const { worktreeId, identity, linkedPR } = tree
      prs.worktrees.push({ worktreeId, identity: { key: identity?.key }, linkedPR: linkedPR && {
        number: linkedPR.number, title: id(linkedPR.title), state: id(linkedPR.state), checksStatus: id(linkedPR.checksStatus)
      } })
      if (!Array.isArray(tree.agents) || tree.agents.some(a => !id(a?.state))) {
        partial = true
        continue
      }
      const rows = tree.agents.map((a): CurrentAgent => {
        const parent = id(a.parentPaneKey)
        const childOf = id(a.activity?.childOf)
        const parentKey = parent ?? childOf
        const conflict = !!(parent && childOf && parent !== childOf) || !!parentKey && parentKey === a.paneKey
        const unread = typeof a.activity?.unread === 'boolean' ? a.activity.unread : undefined
        if (conflict || unread == null || (!id(a.orcaSessionId) && !id(a.paneKey))) partial = true
        return {
          session: id(a.orcaSessionId), pane: id(a.paneKey), address: id(a.address),
          detail: id(a.agentType) || 'Agent', state: a.state, unread,
          stateStartedAt: Number.isFinite(a.stateStartedAt) ? a.stateStartedAt : undefined,
          parentKey, conflict,
          dispatched: a.activity?.foldedChild === true || (!conflict && !!parentKey),
          interrupted: interrupted(a.mainAgent?.outcome)
        }
      })
      trees.set(worktreeId, { alias: identity?.key && 'identity:' + identity.key, rows })
    }
    return { partial, prs, trees }
  }

  async function read(token: number): Promise<Snapshot> {
    const ps = primary && now() < primary.expires ? primary.value : await readPs()
    if (token === generation && primary?.value !== ps) primary = { expires: now() + 4_000, value: ps }
    const snapshot: Snapshot = { partial: ps.partial, prs: ps.prs, agents: new Map() }
    const byTree = new Map<string, CurrentAgent[]>()
    const keys = new Set<string>()
    for (const [tree, { alias, rows }] of ps.trees) {
      const current = rows.map(row => ({ ...row }))
      byTree.set(tree, current)
      snapshot.agents.set(tree, current)
      if (alias) snapshot.agents.set(alias, current)
      for (const a of current) {
        // Include ordinary agents too, so a negative lookup is cached for this endpoint.
        keys.add(JSON.stringify([tree, a.session ?? a.pane, a.address]))
      }
    }
    const agents = [...byTree.values()].flat()
    if (!agents.length) return snapshot
    if (ps.prs?.truncated) {
      for (const a of agents) a.dispatched = false
      return snapshot
    }

    const panes = uniqueIndex(agents, 'pane')
    const sessions = uniqueIndex(agents, 'session')
    const addresses = uniqueIndex(agents, 'address')
    const eligible = new Set<CurrentAgent>()
    for (const a of agents) {
      if (a.unread == null || (!a.session && !a.pane) || (a.session && sessions.get(a.session) !== a) ||
          (a.pane && panes.get(a.pane) !== a)) {
        snapshot.partial = true
        a.dispatched = false
        continue
      }
      if (!a.conflict && a.parentKey) a.parent = panes.get(a.parentKey)
      eligible.add(a)
    }
    if (removeCycles(agents)) snapshot.partial = true
    // An event during enrichment must not discard ps-only state or per-agent unread.
    if (generation !== token) return snapshot
    const known = cache?.keys
    if (!cache || now() >= cache.expires || [...keys].some(key => !known?.has(key))) {
      const value = await supplemental()
      if (generation !== token) return snapshot
      cache = { expires: now() + 60_000, keys, value }
    }
    const [matches, tasks] = cache.value
    if (!matches || !tasks) {
      snapshot.partial = true
      return snapshot
    }
    const updates = new Map<CurrentAgent, { interrupted: boolean; parent?: CurrentAgent }>()
    const gaps: Array<() => Promise<void>> = []
    for (const [tree, rows] of byTree) {
      const task = tasks.get(tree)
      const candidates: CurrentAgent[] = []
      for (const a of rows) {
        if (!eligible.has(a)) continue
        const terminal = a.address?.startsWith('term_')
        const endpoint = terminal ? a.address && addresses.get(a.address) === a && a.address : a.session && 'structured:' + a.session
        const records = endpoint ? matches.get(endpoint)?.filter(m => !m.worktreeId || m.worktreeId === tree) : undefined
        // Non-owner dispatches were removed in projectWorker. Prefer the current owner to unversioned records.
        const match = records?.find(m => m.owner) ?? (records?.length === 1 ? records[0] : undefined)
        if (match) updates.set(a, { interrupted: match.interrupted })
        else if (task && !a.dispatched && !a.conflict && a.session) candidates.push(a)
      }
      if (task && candidates.length) gaps.push(async () => {
        const dispatch = await assignment(task)
        if (!dispatch) { snapshot.partial = true; return }
        const agent = candidates.find(a => a.session === dispatch.assignee)
        if (agent) updates.set(agent, {
          interrupted: dispatch.interrupted,
          parent: dispatch.creator ? sessions.get(dispatch.creator) : undefined
        })
      })
    }
    let cursor = 0
    async function lane() {
      while (!signal.aborted && generation === token && cursor < gaps.length) await gaps[cursor++]()
    }
    await Promise.all(Array.from({ length: Math.min(3, gaps.length) }, lane))
    if (generation !== token) return snapshot
    for (const [agent, update] of updates) {
      agent.dispatched = true
      agent.interrupted ||= update.interrupted
      agent.parent ??= update.parent
    }
    if (removeCycles(agents)) snapshot.partial = true
    return snapshot
  }

  function sample() {
    const token = generation
    return Object.assign(read(token), { isCurrent: () => token === generation })
  }
  return Object.assign(sample, { invalidate() { generation++ } })
}
