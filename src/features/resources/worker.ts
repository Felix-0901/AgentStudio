import type { WorkerFeature } from '../../contracts/feature'
import { History } from './history'
import type { Machine, Snapshot } from './protocol'
import { RemoteReader } from './remote'
import { ORCA_CLI } from '../../core/orca-cli'
import { run, Sampler } from './sampler'

const intervalKey = 'resources.sampleSeconds'

const idleMs = 60_000

export function schedule(
  tick: (seconds: number, resumed: boolean) => void,
  clock = { setInterval, clearInterval, now: Date.now }
) {
  let timer: ReturnType<typeof setInterval> | undefined
  let seconds = 5
  let requestedAt = 0
  let disposed = false

  function pause() {
    if (timer !== undefined) clock.clearInterval(timer)
    timer = undefined
  }

  function start(resumed: boolean) {
    pause()
    timer = clock.setInterval(() => {
      if (clock.now() - requestedAt >= idleMs) pause()
      else tick(seconds, false)
    }, seconds * 1000)
    tick(seconds, resumed)
  }

  return {
    request() {
      if (disposed) return
      const now = clock.now()
      const resume = timer === undefined || now - requestedAt >= idleMs
      requestedAt = now
      if (resume) start(true)
    },
    change(value: unknown) {
      if (disposed) return
      seconds = typeof value === 'number' && Number.isInteger(value) ? Math.min(60, Math.max(2, value)) : 5
      if (timer === undefined) return
      if (clock.now() - requestedAt >= idleMs) pause()
      else start(false)
    },
    dispose() {
      disposed = true
      pause()
    }
  }
}

export const resourcesFeature: WorkerFeature = {
  id: 'resources',
  settingKey: 'features.resources',
  async start(orca) {
    const initial = await orca.settings.get(intervalKey)
    const controller = new AbortController()
    const { signal } = controller
    let sampler: Sampler
    const remote = new RemoteReader(args => run(signal, ORCA_CLI, args))
    const history = new History()
    let local: Snapshot | null = null
    let paired: Machine[] = []
    let unavailable = false
    let sampling = false
    let polling = false
    async function sample(seconds: number) {
      let truncated = false
      const { machine, ...result } = await sampler.sample(seconds, async () => {
        const answer = await orca.host.call('workspace.list')
        truncated = answer.truncated
        return answer.workspaces.filter(w => w.kind === 'worktree' && w.path && (!w.hostId || w.hostId === 'local'))
          .map(w => ({ ...w, project: w.project ?? null }))
      })
      if (signal.aborted) return
      if (truncated) result.warnings.push('工作區清單不完整')
      local = { ...result, machines: [history.update('local', machine)] }
    }

    async function poll() {
      const rows = await remote.read(signal)
      if (signal.aborted) return
      unavailable = false
      paired = [...rows].map(([id, reading]) => history.update('remote:' + id, reading))
      history.retain(new Set(['local', ...[...rows.keys()].map(id => 'remote:' + id)]))
    }

    const notify = () => { if (!signal.aborted) orca.panels.post('resources.changed', null) }
    const loop = schedule((seconds, resumed) => {
      // Discard old CPU counters and cached PIDs across an idle gap.
      if (resumed) sampler = new Sampler(signal)
      if (!sampling) {
        sampling = true
        void sample(seconds).catch(() => {
          local = { machines: [], loads: [], warnings: ['無法讀取本機資源'], warming: false }
        }).finally(() => { sampling = false; notify() })
      }
      if (!polling) {
        polling = true
        void poll().catch(() => { unavailable = true; paired = [] })
          .finally(() => { polling = false; if (paired.length || unavailable) notify() })
      }
    })
    const handle = orca.panels.handle('resources.snapshot', () => {
      loop.request()
      return local && {
        ...local, machines: [...local.machines, ...paired],
        warnings: unavailable ? [...local.warnings, '無法讀取配對主機清單'] : local.warnings
      }
    })
    let revision = 0
    const subscription = orca.settings.onDidChange(({ key }) => {
      if (key !== intervalKey) return
      const current = ++revision
      void orca.settings.get(key).then(value => {
        if (current === revision) loop.change(value)
      }).catch(() => orca.log('[resources] 無法讀取取樣間隔'))
    })
    loop.change(initial)
    return {
      dispose() {
        controller.abort()
        loop.dispose()
        subscription.dispose()
        handle.dispose()
      }
    }
  }
}
