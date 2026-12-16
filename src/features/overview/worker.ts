// Adapted from Juanpe/orca-pit-wall @ 8609658bdecce832b95316d4756bf8a60584dd14 (MIT, licenses/pit-wall.txt)
import { execFile } from 'node:child_process'
import { ORCA_CLI } from '../../core/orca-cli'
import type { OrcaWorkerApi } from 'orca/worker'
import type { WorkerFeature } from '../../contracts/feature'
import type { Board, Entry, PullList, State, Summary } from './protocol'
import { classify, cleanTaskTitle, compare, isDispatched, pulls, summarize } from './model'
import { dispatchSampler, hostCounts, matchesDispatch } from './dispatched'
import { matchBackground, backgroundSampler, workspaceTitle } from './servers'

function summaryOf(board: Board): Summary {
  const counts = summarize(board.agents, board.background)
  return board.backgroundUnavailable ? { ...counts, backgroundUnavailable: true } : counts
}

async function collect(orca: OrcaWorkerApi, signal: AbortSignal,
  sample: ReturnType<typeof backgroundSampler>, sampleDispatch: ReturnType<typeof dispatchSampler>): Promise<Board> {
  const list = await orca.host.call('workspace.list', { includeStatus: true })
  const background = sample()
  const dispatch = list.workspaces.some(w => w.hostId == null || w.hostId === 'local') ? sampleDispatch() : undefined
  const board: Board = { background: [], agents: [], spaces: [], partial: list.truncated || !!list.statusTruncated }
  const host = hostCounts()
  const candidates: { entry: Entry; workspace: typeof list.workspaces[number]; agent: string | null; state: string }[] = []
  let cursor = 0
  async function lane() {
    while (!signal.aborted && cursor < list.workspaces.length) {
      const w = list.workspaces[cursor++]
      const title = workspaceTitle(w)
      const space: Entry = {
        workspaceId: w.id, title, detail: (w.branch || '').slice(0, 100),
        state: classify(w.status?.state, w.status?.unread),
        stateStartedAt: w.status?.lastActivityAt ?? undefined
      }
      board.spaces.push(space)
      try {
        const { agents } = await orca.host.call('agents.list', { workspaceId: w.id })
        const states = new Set<State>()
        for (const a of agents) {
          const state = classify(a.state, w.status?.unread)
          const rawTitle = a.task?.title || a.title || ''
          states.add(state)
          const entry: Entry = {
            workspaceId: w.id, terminalId: a.terminalId, state, title,
            detail: a.agent || 'Agent', stateStartedAt: a.stateStartedAt,
            taskTitle: cleanTaskTitle(rawTitle),
            dispatched: isDispatched(rawTitle)
          }
          board.agents.push(entry)
          host.add(w, a.agent, a.state)
          candidates.push({ entry, workspace: w, agent: a.agent, state: a.state })
        }
        if (states.has('waiting')) space.state = 'waiting'
        else if (space.state === 'idle') {
          if (states.has('unread')) space.state = 'unread'
          else if (states.has('working')) space.state = 'working'
        }
      } catch {
        board.partial = true
      }
    }
  }
  await Promise.all(Array.from({ length: 6 }, lane))
  const [result, groups] = await Promise.all([background, dispatch])
  // An event during host enumeration can invalidate even a completed CLI read.
  if (groups && dispatch && sampleDispatch.isCurrent(dispatch)) {
    for (const { entry, workspace, agent, state } of candidates) {
      entry.dispatched ||= matchesDispatch(groups, host.counts, workspace, agent, state)
    }
  }
  if (result) board.background = matchBackground(list.workspaces, result)
  else board.backgroundUnavailable = true
  board.agents.sort(compare)
  board.spaces.sort(compare)
  return board
}

// The host API has no linked PRs. Keep the PR lookup out of the agent event and summary paths.
function readPulls(spaces: Entry[], signal: AbortSignal): Promise<PullList | null> {
  if (!spaces.length) return Promise.resolve({ rows: [], truncated: false })
  return new Promise(resolve => {
    execFile(ORCA_CLI, ['worktree', 'ps', '--json'],
      { signal, timeout: 8000, maxBuffer: 32 * 1024 * 1024 }, (error, stdout) => {
        if (error) return resolve(null)
        try {
          const response = JSON.parse(stdout)
          resolve(response.ok && Array.isArray(response.result?.worktrees) ? pulls(spaces, response.result) : null)
        } catch {
          resolve(null)
        }
      })
  })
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
      let current: Board | undefined
      let previous: Summary | undefined
      let pending: Promise<Board> | undefined
      let timer: ReturnType<typeof setTimeout> | undefined
      function refresh() {
        return pending ??= collect(orca, signal, sample, sampleDispatch).then(board => {
          if (!signal.aborted) {
            current = board
            const summary = summaryOf(board)
            if (summary.waiting !== previous?.waiting || summary.working !== previous?.working ||
                summary.unread !== previous?.unread || summary.background !== previous?.background ||
                board.backgroundUnavailable !== previous?.backgroundUnavailable) {
              previous = summary
              orca.panels.post('overview.summaryChanged', summary)
            }
          }
          return board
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
        orca.panels.handle('overview.summary', async () => summaryOf(await refresh())),
        orca.panels.handle('overview.board', async () => current ?? refresh()),
        orca.panels.handle('overview.prs', async () => readPulls((current ?? await refresh()).spaces, signal)),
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
