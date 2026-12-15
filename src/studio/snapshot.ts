import {
  PUBLIC_SNAPSHOT_VERSION, type AgentRole, type AgentState, type AgentVendor,
  type PublicAgent, type PublicSnapshot, type PublicTeam
} from '../contracts/public-snapshot'
import type { Agent, Run, Task, Worker } from './source'

function vendor(kind?: string | null): AgentVendor {
  // The compact CLI worker row can report the agent kind followed by /model.
  switch (typeof kind === 'string' ? kind.split('/', 1)[0] : '') {
    case 'claude': return 'claude'
    case 'codex': return 'codex'
    case 'gemini':
    case 'antigravity': return 'gemini'
    default: return 'other'
  }
}

function finished(state: AgentState) {
  return state === 'done' || state === 'failed' || state === 'released'
}

function stateOf(agent?: Agent, worker?: Worker, task?: Task): AgentState | undefined {
  if (worker?.terminalState === 'released' || worker?.state === 'released' || agent?.state === 'released') return 'released'
  const states = [worker?.outcome, worker?.state, task?.status]
  if (states.includes('failed') || states.includes('failure') || agent?.state === 'failed') return 'failed'
  if (states.some(s => s === 'completed' || s === 'succeeded' || s === 'done')) return 'done'
  if (!agent && worker?.liveness === 'exited') return
  if (states.includes('blocked') || states.includes('waiting')) return 'waiting'
  switch (agent?.state) {
    case 'blocked':
    case 'waiting': return 'waiting'
    case 'working': return 'working'
    case 'done': return 'done'
    case 'idle': return 'idle'
  }
  if (states.includes('working') || states.includes('in_progress')) return 'working'
  if (states.includes('idle')) return 'idle'
  // PublicSnapshot v1 has no unknown state. Do not invent activity.
}

function matchTask(tasks: Task[], w: Worker) {
  const matches = tasks.filter(t =>
    (w.taskId && w.taskId === t.id) || (w.dispatchId && w.dispatchId === t.dispatchId))
  if (matches.length !== 1) return
  const [task] = matches
  if (w.taskId && task.id && w.taskId !== task.id) return
  if (w.dispatchId && task.dispatchId && w.dispatchId !== task.dispatchId) return
  return task
}

type Evidence = { run: Run; worker?: Worker; task?: Task }
function relationships(runs: Run[], agents: Agent[]) {
  const links = new Map<string, Evidence[]>()
  const add = (key: string, evidence: Evidence) => {
    const entries = links.get(key) ?? []
    entries.push(evidence)
    links.set(key, entries)
  }
  for (const run of runs) {
    if (run.coordinator_handle) {
      const matches = agents.filter(a => a.terminalId === run.coordinator_handle || a.sessionId === run.coordinator_handle)
      if (matches.length === 1) add(matches[0].terminalId || matches[0].sessionId!, { run })
    }
    for (const worker of run.workers) {
      const key = worker.terminal || worker.dispatchId || worker.taskId
      if (key) add(key, { run, worker, task: matchTask(run.tasks, worker) })
    }
  }
  return links
}

// The only boundary from raw Orca data to PublicSnapshot. Never serialize a source row,
// copy through a label, or accept timestamps/IDs from a CLI object as public identifiers.
export function createSnapshotFilter() {
  const aliases = new Map<string, string>()
  const labels = new Map<string, number>()
  type Observation = Omit<PublicAgent, 'tags' | 'parentId'>
  const history = new Map<string, Observation>()
  const used = new Set<string>()
  function alias(key: string, prefix: 'a' | 't') {
    const lookup = prefix + key
    let value = aliases.get(lookup)
    if (!value) {
      do {
        value = prefix + crypto.getRandomValues(new Uint32Array(1))[0]
      } while (used.has(value))
      aliases.set(lookup, value)
      used.add(value)
    }
    return value
  }

  return function toPublicSnapshot(agents: Agent[], runs: Run[] | null, now = Date.now()): PublicSnapshot {
    const links = relationships(runs ?? [], agents)
    const current = new Map<string, Agent>()
    for (const agent of agents) {
      const key = agent.terminalId || agent.sessionId || agent.anonymousSlot
      if (key) current.set(key, agent)
    }
    const visible = new Map<string, Observation>()
    const expired = (agent: Observation) => finished(agent.state) && now - agent.stateSince >= 60_000
    for (const key of new Set([...current.keys(), ...links.keys()])) {
      const agent = current.get(key)
      const entries = links.get(key) ?? []
      const active = entries.filter(e => e.worker?.terminalState !== 'released')
      const candidates = active.length ? active : entries
      const link = candidates.length === 1 ? candidates[0] : undefined
      const { run, worker, task } = link ?? {}
      const state = stateOf(agent, worker, task)
      if (!state) continue
      const old = history.get(key)
      // Never replay an entire archive of closed dispatches on startup.
      if (!agent && !old && finished(state)) continue
      let role: AgentRole = 'unknown'
      if (run) {
        if (!worker) role = 'lead'
        else if (task) role = 'worker'
      } else if (runs && !entries.length && !agent?.hasTask && !agent?.anonymousSlot) role = 'solo'
      const started = agent?.stateStartedAt
      const observed = typeof started === 'number' && Number.isSafeInteger(started) && started > 0 &&
        started <= now && state === stateOf(agent) ? started : now
      const stateSince = old?.state === state ? old.stateSince : observed
      const teamId = run ? alias(run.id, 't') : null
      if (teamId && !labels.has(teamId)) labels.set(teamId, labels.size + 1)
      const row: Observation = {
        id: alias(key, 'a'),
        vendor: vendor(agent?.agent ?? worker?.agent ?? old?.vendor),
        role,
        state,
        stateSince,
        firstSeenAt: old?.firstSeenAt ?? now,
        teamId
      }
      history.set(key, row)
      if (!expired(row)) visible.set(key, row)
    }
    for (const [key, old] of history) {
      if (!visible.has(key) && finished(old.state) && !expired(old)) visible.set(key, old)
    }

    const teams = new Map<string, PublicTeam>()
    const leads = new Map<string, string>()
    const counts = { working: 0, waiting: 0, idle: 0, done: 0, failed: 0 }
    for (const row of visible.values()) {
      if (row.state !== 'released') counts[row.state]++
      if (!row.teamId) continue
      if (row.role === 'lead') leads.set(row.teamId, row.id)
      teams.set(row.teamId, { id: row.teamId, label: 'Team ' + labels.get(row.teamId), leadKnown: false })
    }
    for (const team of teams.values()) team.leadKnown = leads.has(team.id)
    return {
      version: PUBLIC_SNAPSHOT_VERSION,
      generatedAt: now,
      teams: Array.from(teams.values()),
      agents: Array.from(visible.values(), row => ({
        id: row.id,
        vendor: row.vendor,
        role: row.role,
        state: row.state,
        stateSince: row.stateSince,
        firstSeenAt: row.firstSeenAt,
        teamId: row.teamId,
        parentId: row.role === 'worker' && row.teamId ? leads.get(row.teamId) ?? null : null,
        tags: []
      })),
      counts
    }
  }
}
