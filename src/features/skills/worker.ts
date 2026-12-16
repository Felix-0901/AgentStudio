import { homedir } from 'node:os'
import type { OrcaWorkerApi } from 'orca/worker'
import type { WorkerFeature } from '../../contracts/feature'
import { Scanner } from './history'

export function startSkills(orca: OrcaWorkerApi, home: string, scanner = new Scanner()) {
  const pending = new Map<AbortController, string>()
  let previous = Promise.resolve()
  let disposed = false
  const snapshot = orca.panels.handle('skills.snapshot', (filter, context) => {
    const controller = new AbortController()
    pending.set(controller, filter.requestId)
    const cancel = () => controller.abort()
    if (context.signal.aborted) cancel()
    else context.signal.addEventListener('abort', cancel, { once: true })
    const run = previous.then(async () => {
      if (disposed) throw Error('功能已關閉')
      const { signal } = controller
      signal.throwIfAborted()
      const list = await orca.host.call('workspace.list')
      signal.throwIfAborted()
      const paths = list.workspaces.filter((w) => !w.hostId || w.hostId === 'local').map((w) => w.path || '')
      const result = await scanner.snapshot(home, paths, filter, signal)
      result.partial ||= !!list.truncated
      return result
    })
    const result = run.finally(() => {
      pending.delete(controller)
      context.signal.removeEventListener('abort', cancel)
    })
    previous = result.then(
      () => {},
      () => {}
    )
    return result
  })
  const pause = orca.panels.handle('skills.pause', ({ requestId }) => {
    for (const [controller, id] of pending) if (id === requestId) controller.abort()
    return true
  })
  return {
    dispose() {
      disposed = true
      for (const controller of pending.keys()) controller.abort()
      snapshot.dispose()
      pause.dispose()
    }
  }
}

export const skillsFeature: WorkerFeature = {
  id: 'skills',
  settingKey: 'features.skills',
  start: (orca) => startSkills(orca, homedir())
}
