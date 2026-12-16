// Adapted from brodesigns/orca-session-check @ bb2f77a243cbace5cd3ef120475c281a67b925ae (MIT, licenses/session-check.txt)
import type { OrcaWorkerApi } from 'orca/worker'
import type { WorkerFeature } from '../../contracts/feature'
import type { Session, Scan } from './protocol'
import { scan } from './runner'

async function collect(orca: OrcaWorkerApi, signal: AbortSignal): Promise<Scan> {
  const list = await orca.host.call('workspace.list', { includeStatus: true })
  const trees = list.workspaces.filter(w => w.kind === 'worktree')
  const rows: Session[] = []
  let cursor = 0
  async function lane() {
    while (!signal.aborted && cursor < trees.length) {
      const w = trees[cursor++]
      const title = [w.project, w.name, w.branch !== w.name ? w.branch : null].filter(Boolean).join(' / ').slice(0, 140)
      const row: Session = { workspaceId: w.id, title, agent: null, reasons: [], secrets: [] }
      rows.push(row)
      if (w.hostId !== 'local') row.reasons.push('非本機或主機未知，未檢查 Git')
      else {
        try {
          Object.assign(row, await scan(w.path, signal))
        } catch {
          row.reasons.push('Git 狀態未知')
        }
      }
      if (signal.aborted) return
      const status = w.status?.state
      try {
        const { agents } = await orca.host.call('agents.list', { workspaceId: w.id })
        if (agents.some(a => a.state === 'waiting' || a.state === 'blocked') || status === 'permission')
          row.agent = 'waiting'
        else if (agents.some(a => a.state === 'working') || status === 'working')
          row.agent = 'working'
      } catch {
        row.agent = status === 'permission' ? 'waiting' : status === 'working' ? 'working' : 'unknown'
      }
    }
  }
  await Promise.all(Array.from({ length: 4 }, lane))
  rows.sort((a, b) => b.secrets.length - a.secrets.length || b.reasons.length - a.reasons.length)
  return { rows, at: Date.now(), truncated: list.truncated }
}

export const cleanupFeature: WorkerFeature = {
  id: 'cleanup',
  settingKey: 'features.cleanup',
  start(orca) {
    const controller = new AbortController()
    let pending: Promise<Scan> | undefined
    const handlers = [
      orca.panels.handle('cleanup.scan', () =>
        pending ??= collect(orca, controller.signal).finally(() => { pending = undefined })),
      orca.panels.handle('cleanup.open', async ({ workspaceId }) =>
        (await orca.host.call('workspace.open', { workspaceId })).opened)
    ]
    return { dispose() {
      controller.abort()
      for (const h of handlers) h.dispose()
    } }
  }
}
