// Adapted from Juanpe/orca-pit-wall @ 8609658bdecce832b95316d4756bf8a60584dd14 (MIT, licenses/pit-wall.txt)
import { execFile } from 'node:child_process'
import { ORCA_CLI } from '../../core/orca-cli'
import type { OrcaWorkerApi } from 'orca/worker'
import type { WorkerFeature } from '../../contracts/feature'
import type { OverviewSummary } from '../../core/protocol'
import type { Board, Entry, PullList, State } from './protocol'
import { classify, cleanTaskTitle, compare, pulls, summarize } from './model'

async function collect(orca: OrcaWorkerApi, signal: AbortSignal): Promise<Board> {
  const list = await orca.host.call('workspace.list', { includeStatus: true })
  const board: Board = { agents: [], spaces: [], partial: list.truncated || !!list.statusTruncated }
  let cursor = 0
  async function lane() {
    while (!signal.aborted && cursor < list.workspaces.length) {
      const w = list.workspaces[cursor++]
      const title = [w.project, w.name].filter(Boolean).join(' / ').slice(0, 140)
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
          states.add(state)
          board.agents.push({
            workspaceId: w.id, terminalId: a.terminalId, state, title,
            detail: a.agent || 'Agent', stateStartedAt: a.stateStartedAt,
            taskTitle: cleanTaskTitle(a.task?.title || a.title || '')
          })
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
  board.agents.sort(compare)
  board.spaces.sort(compare)
  return board
}

// The host API has no linked PRs. Keep the CLI out of the agent event and summary paths.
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

export const overviewFeature: WorkerFeature = {
  id: 'overview',
  settingKey: 'features.overview',
  start(orca) {
    const controller = new AbortController()
    const { signal } = controller
    let current: Board | undefined
    let previous: OverviewSummary | undefined
    let pending: Promise<Board> | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    function refresh() {
      return pending ??= collect(orca, signal).then(board => {
        if (!signal.aborted) {
          current = board
          const summary = summarize(board.agents)
          if (summary.waiting !== previous?.waiting || summary.working !== previous?.working ||
              summary.unread !== previous?.unread) {
            previous = summary
            orca.panels.post('overview.summaryChanged', summary)
          }
        }
        return board
      }).finally(() => { pending = undefined })
    }
    function schedule() {
      if (timer || signal.aborted) return
      timer = setTimeout(async () => {
        timer = undefined
        if (pending) return schedule()
        try {
          await refresh()
          if (!signal.aborted) orca.panels.post('overview.changed', null)
        } catch {
          orca.log('總覽暫時無法更新')
        }
      }, 500)
    }
    const handles = [
      orca.panels.handle('overview.summary', async () => summarize((await refresh()).agents)),
      orca.panels.handle('overview.board', async () => current ?? refresh()),
      orca.panels.handle('overview.prs', async () => readPulls((current ?? await refresh()).spaces, signal)),
      orca.panels.handle('overview.open', async ({ workspaceId, terminalId }) => {
        if (terminalId) {
          const result = await orca.host.call('terminal.focus', { terminalId }).catch(() => null)
          if (result?.focused) return true
        }
        return (await orca.host.call('workspace.open', { workspaceId })).opened
      }),
      orca.events.on('agent.status.changed', schedule),
      orca.events.on('workspace.changed', schedule),
      orca.events.on('workspace.created', schedule),
      orca.events.on('workspace.removed', schedule)
    ]
    return { dispose() {
      controller.abort()
      clearTimeout(timer)
      for (const h of handles) h.dispose()
    } }
  }
}
