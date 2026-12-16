// Adapted from Juanpe/orca-pit-wall @ 8609658bdecce832b95316d4756bf8a60584dd14 (MIT, licenses/pit-wall.txt)
import type { OrcaWorkerApi } from 'orca/worker'
import type { WorkerFeature } from '../../contracts/feature'
import type { Board, Entry, PullList, Summary } from './protocol'
import { classify, classifyAgents, compare, pulls, summarize, type Observation } from './model'
import { dispatchSampler, local, type CurrentAgent } from './dispatched'
import { matchBackground, backgroundSampler, workspaceTitle } from './servers'

function summaryOf(board: Board): Summary {
  const counts = summarize(board.agents, board.background)
  return board.backgroundUnavailable ? { ...counts, backgroundUnavailable: true } : counts
}

type Refresh = { board: Board; prs: PullList | null; stale: boolean }

/** A workspace flag is one hint. Never turn a known read row back into unread. */
function fallbackUnread(rows: Observation[], unread: boolean) {
  let latest: Observation | undefined
  for (const row of rows) {
    if (row.state !== 'done' || row.dispatched || !(row.unread ?? unread)) continue
    if (!latest || (row.stateStartedAt ?? 0) > (latest.stateStartedAt ?? 0)) latest = row
  }
  for (const row of rows) row.unread = row === latest
}

export async function collect(orca: OrcaWorkerApi, signal: AbortSignal,
  sample: ReturnType<typeof backgroundSampler>, sampleDispatch: ReturnType<typeof dispatchSampler>): Promise<Refresh> {
  const list = await orca.host.call('workspace.list', { includeStatus: true })
  const background = sample()
  let dispatch = list.workspaces.some(w => local(w.hostId)) ? sampleDispatch() : undefined
  const board: Board = { background: [], agents: [], spaces: [], partial: list.truncated || !!list.statusTruncated }
  type HostAgent = { terminalId: string | null; agent: string | null; state: string; stateStartedAt: number }
  const host = new Map<string, HostAgent[]>()
  let cursor = 0
  async function lane() {
    while (!signal.aborted && cursor < list.workspaces.length) {
      const workspaceId = list.workspaces[cursor++].id
      try {
        const { agents } = await orca.host.call('agents.list', { workspaceId })
        host.set(workspaceId, agents)
      } catch {
        board.partial = true
      }
    }
  }
  await Promise.all(Array.from({ length: 6 }, lane))
  const [result, initial] = await Promise.all([background, dispatch])
  let snapshot = initial
  if (dispatch && !dispatch.isCurrent() && !signal.aborted) {
    dispatch = sampleDispatch()
    snapshot = await dispatch
  }
  const stale = !!dispatch && !dispatch.isCurrent()
  board.partial ||= !!snapshot?.partial || stale
  const observations: Observation[] = []
  const linked = new Map<CurrentAgent, Observation>()
  for (const w of list.workspaces) {
    const title = workspaceTitle(w)
    const space: Entry = {
      workspaceId: w.id, title, detail: (w.branch || '').slice(0, 100),
      state: classify(w.status?.state, w.status?.unread)
    }
    if (w.status?.lastActivityAt != null) space.stateStartedAt = w.status.lastActivityAt
    board.spaces.push(space)
    const fallback = host.get(w.id) ?? []
    const rows = local(w.hostId) ? snapshot?.agents.get(w.id) : undefined
    // Host sessionId is provider-specific. Never pair two lists by model, title or position.
    const start = observations.length
    if (rows && rows.length >= fallback.length) {
      for (const row of rows) {
        const terminal = row.address?.startsWith('term_') && fallback.find(a => a.terminalId === row.address)
        const observation: Observation = {
          workspaceId: w.id, title, terminalId: terminal ? terminal.terminalId : null,
          detail: row.detail, state: row.state, stateStartedAt: row.stateStartedAt,
          unread: row.unread, dispatched: row.dispatched, interrupted: row.interrupted
        }
        linked.set(row, observation)
        observations.push(observation)
      }
    } else {
      if (fallback.length && local(w.hostId)) board.partial = true
      for (const a of fallback) observations.push({
        workspaceId: w.id, title, terminalId: a.terminalId, detail: a.agent || 'Agent',
        state: a.state, stateStartedAt: a.stateStartedAt
      })
    }
    const workspaceRows = observations.slice(start)
    if (snapshot?.prs?.truncated || workspaceRows.some(a => a.unread == null)) {
      fallbackUnread(workspaceRows, !!w.status?.unread)
    }
    const states = new Set(workspaceRows.map(a => classify(a.state, a.unread)))
    if (states.has('waiting')) space.state = 'waiting'
    else if (space.state === 'idle') {
      if (states.has('unread')) space.state = 'unread'
      else if (states.has('working')) space.state = 'working'
    }
  }
  for (const [row, observation] of linked) {
    if (row.parent) observation.parent = linked.get(row.parent)
  }
  board.agents = classifyAgents(observations)
  if (result) board.background = matchBackground(list.workspaces, result).sort(compare)
  else board.backgroundUnavailable = true
  board.spaces.sort(compare)
  const prs = snapshot?.prs ? pulls(board.spaces, snapshot.prs) : list.workspaces.length ? null : { rows: [], truncated: false }
  return { board, prs, stale }
}

export const overviewFeature = createOverviewFeature()

export function createOverviewFeature(makeSampler = backgroundSampler, makeDispatchSampler = dispatchSampler): WorkerFeature {
  return {
    id: 'overview',
    settingKey: 'features.overview',
    start(orca) {
      const controller = new AbortController()
      const { signal } = controller
      const sample = makeSampler(signal)
      const sampleDispatch = makeDispatchSampler(signal)
      let current: Refresh | undefined
      let previous: Summary | undefined
      let pending: Promise<Refresh> | undefined
      let timer: ReturnType<typeof setTimeout> | undefined
      function refresh() {
        return pending ??= collect(orca, signal, sample, sampleDispatch).then(result => {
          if (!signal.aborted) {
            // A second concurrent change defers publication until the next visible refresh.
            // On first load there is no previous board; show available ps rows as partial.
            if (result.stale) return current ??= result
            current = result
            const { board } = result
            const summary = summaryOf(board)
            if (summary.waiting !== previous?.waiting || summary.working !== previous?.working ||
                summary.unread !== previous?.unread || summary.background !== previous?.background ||
                board.backgroundUnavailable !== previous?.backgroundUnavailable) {
              previous = summary
              orca.panels.post('overview.summaryChanged', summary)
            }
          }
          return result
        }).finally(() => { pending = undefined })
      }
      function invalidate() {
        sampleDispatch.invalidate()
        schedule()
      }
      function schedule() {
        if (timer || signal.aborted) return
        // Only a visible panel requests a fresh summary and triggers ps/lsof.
        timer = setTimeout(() => {
          timer = undefined
          if (pending) return schedule()
          if (!signal.aborted) orca.panels.post('overview.changed', null)
        }, 500)
      }
      const handles = [
        orca.panels.handle('overview.summary', async () => summaryOf((await refresh()).board)),
        orca.panels.handle('overview.board', async () => (current ?? await refresh()).board),
        orca.panels.handle('overview.prs', async () => (current ?? await refresh()).prs),
        orca.panels.handle('overview.open', async ({ workspaceId, terminalId }) => {
          if (terminalId) {
            const result = await orca.host.call('terminal.focus', { terminalId }).catch(() => null)
            if (result?.focused) return true
          }
          return (await orca.host.call('workspace.open', { workspaceId })).opened
        }),
        orca.events.on('agent.status.changed', invalidate),
        orca.events.on('workspace.changed', invalidate),
        orca.events.on('workspace.created', invalidate),
        orca.events.on('workspace.removed', invalidate)
      ]
      return { dispose() {
        controller.abort()
        clearTimeout(timer)
        for (const h of handles) h.dispose()
      } }
    }
  }
}
