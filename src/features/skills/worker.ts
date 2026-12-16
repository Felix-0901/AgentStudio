import { homedir } from 'node:os'
import type { OrcaWorkerApi } from 'orca/worker'
import type { WorkerFeature } from '../../contracts/feature'
import { Scanner } from './history'

export function startSkills(orca: OrcaWorkerApi, home: string, scanner = new Scanner()) {
  let active: AbortController | undefined
  let previous = Promise.resolve()
  let disposed = false
  const snapshot = orca.panels.handle('skills.snapshot', (filter) => {
    const run = previous.then(async () => {
      if (disposed) throw Error('功能已關閉')
      active = new AbortController()
      const { signal } = active
      const list = await orca.host.call('workspace.list')
      signal.throwIfAborted()
      const paths = list.workspaces.filter((w) => !w.hostId || w.hostId === 'local').map((w) => w.path || '')
      const result = await scanner.snapshot(home, paths, filter, signal)
      result.partial ||= !!list.truncated
      return result
    })
    previous = run.then(
      () => {},
      () => {}
    )
    return run
  })
  const pause = orca.panels.handle('skills.pause', () => {
    active?.abort()
    return true
  })
  return {
    dispose() {
      disposed = true
      active?.abort()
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
