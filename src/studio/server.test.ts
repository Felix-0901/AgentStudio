// Agent Team 第一版不載入，manifest 已移除它的指令；測試以 mountWorker 的 commands 選項補上宣告。
import { get } from 'node:http'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { listen } from './server'
import { createSnapshotFilter } from './snapshot'
import { startStudio } from './worker'
import type { OrcaWorkerApi } from 'orca/worker'

function request(port: number, path: string, host = '127.0.0.1:' + port) {
  // fetch normalizes /../ before sending it. Test the raw request target.
  return new Promise<number>((resolve, reject) => {
    get({ hostname: '127.0.0.1', port, path, headers: { host } }, res => {
      res.resume()
      resolve(res.statusCode)
    }).on('error', reject)
  })
}

async function stream(url: string) {
  const response = await fetch(url + '/api/events', { signal: AbortSignal.timeout(5000) })
  assert.equal(response.headers.get('content-type'), 'text/event-stream')
  const reader = response.body!.getReader()
  return {
    async read() {
      const result = await reader.read()
      return new TextDecoder().decode(result.value)
    },
    close: () => reader.cancel()
  }
}

test('Loopback viewer, Host, method, static and CSP boundaries, SSE updates, and port conflict', async () => {
  const filter = createSnapshotFilter()
  const initial = filter([], [])
  const server = await listen(0, initial, () => assert.fail('server error'))
  const { address, port } = server.address
  const url = 'http://127.0.0.1:' + port
  try {
    assert.equal(address, '127.0.0.1')
    const index = await fetch(url + '/?demo=1')
    assert.equal(index.status, 200)
    assert.match(await index.text(), /<html/i)
    assert.equal(index.headers.get('cache-control'), 'no-store')
    assert.match(index.headers.get('content-security-policy')!, /default-src 'self'/)
    assert.equal(index.headers.has('access-control-allow-origin'), false)
    assert.equal((await fetch(url + '/', { method: 'POST' })).status, 405)
    assert.equal(await request(port, '/', 'localhost:' + port), 200)
    assert.equal(await request(port, '/', 'attacker.invalid:' + port), 403)
    assert.equal(await request(port, '/', 'localhost:1'), 403)
    for (const path of ['/../orca-plugin.json', '/%2e%2e/orca-plugin.json', '/..%5corca-plugin.json', '/bad.exe', '/%xx']) {
      assert.equal(await request(port, path), 404)
    }
    await assert.rejects(listen(port, initial, () => {}), /port busy/)
    const sse = await stream(url)
    try {
      assert.equal(await sse.read(), 'event: snapshot\ndata: ' + JSON.stringify(initial) + '\n\n')
      const next = filter([{ terminalId: 'private', state: 'working' }], [])
      server.publish(next)
      assert.equal(await sse.read(), 'event: snapshot\ndata: ' + JSON.stringify(next) + '\n\n')
    } finally {
      await sse.close()
    }
  } finally {
    await server.close()
  }
})

const privateFields = {
  title: 'SECRET_TITLE_9f3', path: '/Users/x/ClientAcme/', prompt: 'PROMPT_LEAK_77',
  branch: 'feat/acme', project: 'AcmeCorp', hostId: 'secret-host.local',
  lastAssistantMessage: 'SECRET_REPLY_42', sessionId: 'hidden-session', terminalId: 'hidden-terminal'
}

test('Raw host, CLI and error data never reach snapshot, SSE, command response or logs', async () => {
  const empty = createSnapshotFilter()([], [])
  const reservation = await listen(0, empty, () => {})
  const port = reservation.address.port
  const url = 'http://127.0.0.1:' + port
  const host = mockHost({
    capabilities: ['workspace:read', 'agent:read', 'settings:own'],
    settings: { 'studio.port': port },
    results: {
      'workspace.list': { workspaces: [{ ...privateFields, id: 'hidden-workspace', kind: 'worktree', name: privateFields.project }], truncated: false },
      'agents.list': { agents: [{ ...privateFields, stateStartedAt: Date.now(), state: 'blocked', agent: privateFields.prompt }] },
      'statusBar.update': { ok: true }
    }
  })
  let instance: ReturnType<typeof startStudio>
  let api: OrcaWorkerApi
  const calls: string[][] = []
  await reservation.close()
  const worker = await mountWorker({
    async default(orca) {
      api = orca
      instance = startStudio(orca, async args => {
        calls.push(args)
        if (args[0] === 'tab') throw Error(JSON.stringify(privateFields))
        return JSON.stringify({ ok: true, result: {
          runs: [{ id: 'hidden-run', ...privateFields }],
          tasks: [{ id: 'hidden-task', ...privateFields }],
          workers: [{ terminal: privateFields.terminalId, taskId: 'hidden-task', ...privateFields }]
        } })
      })
      await instance.ready
    },
    deactivate: () => instance.dispose()
  }, { host, commands: ['agentStudio.openTeamView'], events: ['agent.status.changed', 'workspace.changed', 'workspace.created', 'workspace.removed'] })
  try {
    const response = await fetch(url + '/api/snapshot')
    const body = await response.text()
    assert.equal(response.headers.get('cache-control'), 'no-store')
    assert.equal(response.headers.has('access-control-allow-origin'), false)
    const data = JSON.parse(body)
    assert.equal(data.agents.length, 1)
    assert.equal(data.agents[0].vendor, 'other')
    assert.equal(data.agents[0].role, 'worker')
    assert.equal(data.agents[0].state, 'waiting')
    assert.equal(data.teams[0].leadKnown, false)
    assert.ok(host.callsOf('statusBar.update').some(c => JSON.stringify(c).includes('warning')))
    const sse = await stream(url)
    const event = await sse.read()
    assert.equal(event, 'event: snapshot\ndata: ' + body + '\n\n')
    const result = await worker.command('agentStudio.openTeamView')
    assert.ok(String(result).includes(url))
    assert.deepEqual(calls.at(-1), ['tab', 'create', '--url', url + '/', '--worktree', 'active', '--focus', '--json'])
    const now = Date.now()
    host.respond('agents.list', { agents: [{ ...privateFields, stateStartedAt: now, state: 'done', agent: 'gemini' }] })
    await worker.emit('agent.status.changed', {
      workspaceId: null, paneKey: 'tab-1:pane-1', receivedAt: now, state: 'done',
      terminalId: privateFields.terminalId, title: privateFields.title,
      mainAgent: { state: 'done', outcome: 'failure', stateStartedAt: now }
    })
    const change = await sse.read()
    assert.match(change, /"state":"failed"/)
    assert.match(change, /"vendor":"gemini"/)

    // Force a real listen error, then restart on a free port. The old SSE must close.
    const busy = await listen(0, empty, () => {})
    try {
      await api!.settings.set('studio.port', busy.address.port)
      await worker.command('agentStudio.openTeamView')
      assert.ok(worker.logs.some(log => log.includes('占用')))
      assert.equal(await sse.read(), '')
      await api!.settings.set('studio.port', port)
      await worker.command('agentStudio.openTeamView')
      assert.equal(await request(port, '/api/snapshot'), 200)
    } finally {
      await busy.close()
    }
    const outputs = JSON.stringify([body, event, change, result, worker.logs])
    for (const secret of [...Object.values(privateFields), 'hidden-workspace', 'hidden-run', 'hidden-task']) {
      assert.ok(!outputs.includes(secret))
    }
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
  }
  await assert.rejects(request(port, '/'))
})

test('CLI read errors are logged without raw error content', async () => {
  const reservation = await listen(0, createSnapshotFilter()([], []), () => {})
  const host = mockHost({
    capabilities: ['settings:own', 'workspace:read'],
    settings: { 'studio.port': reservation.address.port },
    results: { 'workspace.list': { workspaces: [], truncated: false }, 'statusBar.update': { ok: true } }
  })
  let instance: ReturnType<typeof startStudio>
  await reservation.close()
  const worker = await mountWorker({
    async default(orca) {
      instance = startStudio(orca, async () => { throw Error(JSON.stringify(privateFields)) })
      await instance.ready
    },
    deactivate: () => instance.dispose()
  }, { host, commands: ['agentStudio.openTeamView'], events: ['agent.status.changed', 'workspace.changed', 'workspace.created', 'workspace.removed'] })
  try {
    assert.deepEqual(worker.logs, ['[studio] 無法讀取派工關係'])
  } finally {
    await worker.deactivate()
  }
})
