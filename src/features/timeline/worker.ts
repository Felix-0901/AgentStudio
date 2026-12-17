import type { WorkerFeature } from '../../contracts/feature'
import { workspaceTitle } from '../overview/servers'
import { query, recorder, restore, trim, titleOf, validHistory, type Event, type History } from './history'

const key = 'timeline.v1'
export const timelineFeature = createTimeline()

export function createTimeline(now = Date.now, heartbeatMs = 60000, saveMs = 5000, timeoutMs = 3000): WorkerFeature {
  return {
    id: 'timeline',
    settingKey: 'features.timeline',
    async start(orca) {
      const started = now()
      const titles = new Map<string,string>()
      let pending: Event[] | undefined = []
      let memoryOnly = false
      let stopped = false
      let saveTimer: ReturnType<typeof setTimeout> | undefined
      let notifyTimer: ReturnType<typeof setTimeout> | undefined
      let writing = Promise.resolve()
      let data: History = { lanes: [], coverage: [{ start: started, end: started }] }
      const request = orca.panels.handle('timeline.get', ({ range }) => {
        const time = now()
        data.coverage.at(-1)!.end = time
        return query(data, range, time, memoryOnly)
      })

      const subscription = orca.events.on('agent.status.changed', e => {
        if (pending) pending.push(e)
        else if (record(e)) changed()
      })
      let saved: unknown
      try {
        saved = await orca.storage.get(key)
      } catch {
        memoryOnly = true
      }
      if (validHistory(saved)) {
        data = saved
        restore(data, started)
      } else if (saved != null) {
        orca.log('[timeline] 儲存格式錯誤，重新開始記錄')
      }
      const record = recorder(data, titles)
      function notify() {
        if (!stopped) notifyTimer ??= setTimeout(() => {
          notifyTimer = undefined
          orca.panels.post('timeline.changed', null)
        }, 1000)
      }
      function save() {
        clearTimeout(saveTimer)
        saveTimer = undefined
        const time = now()
        data.coverage.at(-1)!.end = time
        trim(data, time)
        if (memoryOnly) return writing
        const snapshot = structuredClone(data)
        writing = writing.then(async () => {
          if (!memoryOnly) await orca.storage.set(key, snapshot)
        }).catch(() => { memoryOnly = true; notify() })
        return writing
      }
      function changed() {
        notify()
        clearTimeout(saveTimer)
        saveTimer = setTimeout(save, saveMs)
      }
      const heartbeat = setInterval(save, heartbeatMs)
      async function bounded<T>(call: (signal: AbortSignal) => Promise<T>): Promise<T> {
        const controller = new AbortController()
        let timer: ReturnType<typeof setTimeout> | undefined
        try {
          return await Promise.race([call(controller.signal), new Promise<never>((_,reject) => {
            timer = setTimeout(() => {
              controller.abort()
              reject(new Error('Timeline snapshot timeout'))
            }, timeoutMs)
          })])
        } finally { clearTimeout(timer) }
      }
      let revision = 0
      async function workspaces() {
        const token = ++revision
        const list = await bounded(signal => orca.host.call('workspace.list', undefined, { signal }))
        if (!stopped && token === revision) {
          for (const w of list.workspaces) titles.set(w.id, titleOf(workspaceTitle(w)))
          for (const row of data.lanes) {
            const title = titles.get(row.workspaceId)
            if (title && title !== row.title) {
              row.title = title
              changed()
            }
          }
        }
        return list.workspaces
      }
      const refresh = async () => { await workspaces().catch(() => undefined) }
      const created = orca.events.on('workspace.created', refresh)
      const updated = orca.events.on('workspace.changed', refresh)
      try {
        const spaces = await workspaces()
        let cursor = 0
        async function collect() {
          while (cursor < spaces.length) {
            const w = spaces[cursor++]
            try {
              const { agents } = await bounded(signal => orca.host.call('agents.list', { workspaceId: w.id }, { signal }))
              agents.forEach((a,i) => record({
                workspaceId: w.id, terminalId: a.terminalId ?? undefined, paneKey: '',
                title: a.title ?? undefined, state: a.state, receivedAt: a.stateStartedAt,
                sessionId: a.sessionId ?? undefined
              }, 'seed:' + started + ':' + i))
            } catch { /* One workspace may have disappeared. */ }
          }
        }
        await Promise.all(Array.from({ length: 6 }, collect))
      } catch { /* Live events remain available. */ }
      for (const e of pending) record(e)
      pending = undefined
      trim(data, now())
      changed()
      return { async dispose() {
        stopped = true
        subscription.dispose()
        created.dispose()
        updated.dispose()
        request.dispose()
        clearInterval(heartbeat)
        clearTimeout(notifyTimer)
        await save()
      } }
    }
  }
}
