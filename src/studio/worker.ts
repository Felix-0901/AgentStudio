import type { Disposable, OrcaWorkerApi } from 'orca/worker'
import type { WorkerFeature } from '../contracts/feature'
import { listen } from './server'
import { createSnapshotFilter } from './snapshot'
import { execute, listAgents, runReader, type Agent, type Cli, type Run } from './source'

const defaultPort = 47321

export function startStudio(orca: OrcaWorkerApi, cli: Cli = execute) {
  const controller = new AbortController()
  const { signal } = controller
  const readRuns = runReader(cli, signal)
  const filter = createSnapshotFilter()
  const subscriptions: Disposable[] = []
  const failures = new Map<string, number>()
  let runs: Run[] | null = null
  let agents: Agent[] = []
  let snapshot = filter([], null)
  let signature = ''
  let server: Awaited<ReturnType<typeof listen>> | undefined
  let port = defaultPort
  let problem = ''
  let configuring = Promise.resolve()
  let timer: ReturnType<typeof setTimeout> | undefined
  let sampling = false
  let pending = false
  let reading = false

  function status() {
    if (signal.aborted) return
    const { waiting, working } = snapshot.counts
    void orca.host.call('statusBar.update', {
      id: 'team', visible: true, text: 'Agent Team · ' + (problem || working + waiting),
      tone: problem || waiting ? 'warning' : 'neutral',
      tooltip: problem || '開啟 Agent Team 畫面'
    }).catch(() => orca.log('[studio] 無法更新狀態列'))
  }

  function publish() {
    if (signal.aborted) return
    const next = filter(agents, runs)
    const content = JSON.stringify([next.teams, next.agents])
    if (content === signature) return
    signature = content
    snapshot = next
    server?.publish(snapshot)
    status()
  }

  async function sample() {
    if (sampling) {
      pending = true
      return
    }
    sampling = true
    try {
      agents = await listAgents(orca, signal)
      for (const a of agents) {
        const key = a.terminalId || a.sessionId
        if (!key || !failures.has(key)) continue
        if (a.state === 'done' && a.stateStartedAt === failures.get(key)) a.state = 'failed'
        else if (a.stateStartedAt && a.stateStartedAt > failures.get(key)!) failures.delete(key)
      }
      publish()
    } catch {
      if (!signal.aborted) orca.log('[studio] 無法讀取 Agent 狀態')
    } finally {
      sampling = false
      if (pending && !signal.aborted) schedule()
    }
  }

  function schedule() {
    pending = false
    if (timer || signal.aborted) return
    timer = setTimeout(() => {
      timer = undefined
      void sample()
    }, 150)
  }

  async function updateRuns() {
    if (reading || signal.aborted) return
    reading = true
    try {
      runs = await readRuns()
    } catch {
      runs = null
      if (!signal.aborted) orca.log('[studio] 無法讀取派工關係')
    } finally {
      reading = false
      publish()
    }
  }

  function configure() {
    configuring = configuring.then(async () => {
      if (signal.aborted) return
      const setting = await orca.settings.get('studio.port')
      const next = typeof setting === 'number' && Number.isInteger(setting) && setting >= 1024 && setting <= 65535
        ? setting : defaultPort
      if (signal.aborted || (server && next === port)) return
      port = next
      await server?.close()
      server = undefined
      if (signal.aborted) return
      server = await listen(port, snapshot, () => {
        problem = '伺服器異常'
        orca.log('[studio] 伺服器異常')
        status()
      })
      // An initial host/CLI read may have completed while listen() was pending.
      server.publish(snapshot)
      problem = ''
      status()
    }).catch(error => {
      problem = error instanceof Error && error.message === 'port busy' ? '連接埠已占用' : '啟動失敗'
      orca.log('[studio] ' + problem)
      status()
    })
    return configuring
  }

  async function open() {
    await configuring
    const url = 'http://127.0.0.1:' + port + '/'
    if (problem || !server || signal.aborted) return 'Agent Team 尚未啟動，請檢查本機連接埠設定。'
    try {
      await cli(['tab', 'create', '--url', url, '--worktree', 'active', '--focus', '--json'], signal)
    } catch {
      return '無法開啟 Orca 分頁，請用瀏覽器開啟 ' + url
    }
  }

  try {
    subscriptions.push(orca.commands.register('agentStudio.openTeamView', open))
    subscriptions.push(orca.settings.onDidChange(({ key }) => {
      if (key === 'studio.port') void configure()
    }))
    subscriptions.push(orca.events.on('agent.status.changed', event => {
      const key = event.terminalId || event.sessionId
      if (key && event.mainAgent?.outcome === 'failure') failures.set(key, event.mainAgent.stateStartedAt)
      else if (key && event.state !== 'done') failures.delete(key)
      schedule()
    }))
    for (const event of ['workspace.changed', 'workspace.created', 'workspace.removed'] as const) {
      subscriptions.push(orca.events.on(event, schedule))
    }
  } catch {
    for (const sub of subscriptions) sub.dispose()
    throw Error('Agent Team 註冊失敗')
  }
  const hostTimer = setInterval(schedule, 10_000)
  const runTimer = setInterval(() => void updateRuns(), 10_000)
  const ready = Promise.all([configure(), sample(), updateRuns()])
  return {
    ready,
    async dispose() {
      controller.abort()
      clearTimeout(timer)
      clearInterval(hostTimer)
      clearInterval(runTimer)
      for (const sub of subscriptions) sub.dispose()
      await configuring
      await server?.close()
      await orca.host.call('statusBar.update', { id: 'team', visible: false }).catch(() => {})
    }
  }
}

export const studioFeature: WorkerFeature = {
  id: 'studio',
  settingKey: 'features.studio',
  start: orca => startStudio(orca)
}
