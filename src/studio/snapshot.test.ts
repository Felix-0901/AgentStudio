import { assert, test } from 'orca/testing'
import { createSnapshotFilter } from './snapshot'
import type { Agent, Run } from './source'

const agents: Agent[] = [
  { terminalId: 'private-lead', sessionId: 'session-id', agent: 'claude', state: 'working' },
  { terminalId: 'private-worker', agent: 'codex', state: 'blocked' },
  { terminalId: 'private-solo', agent: 'antigravity', state: 'waiting' }
]
const run: Run = {
  id: 'private-run',
  coordinator_handle: 'private-lead',
  tasks: [{ id: 'private-task', dispatchId: 'dispatch' }],
  workers: [{ terminal: 'private-worker', taskId: 'private-task' }]
}

test('Only exact, unambiguous links establish a lead, worker or parent', () => {
  const filter = createSnapshotFilter()
  const known = filter(agents, [run])
  assert.deepEqual(known.agents.map(a => a.role), ['lead', 'worker', 'solo'])
  assert.equal(known.agents[1].parentId, known.agents[0].id)
  assert.equal(known.agents[2].teamId, null)
  assert.equal(known.teams[0].leadKnown, true)
  assert.equal(known.teams[0].label, 'Team 1')
  for (const coordinator_handle of [null, '', 'missing']) {
    const unknown = filter(agents, [{ ...run, coordinator_handle }])
    assert.equal(unknown.teams[0].leadKnown, false)
    assert.equal(unknown.agents[1].parentId, null)
    assert.equal(unknown.agents[1].role, 'worker')
  }
  const byDispatch = filter(agents, [{ ...run, workers: [{ terminal: 'private-worker', dispatchId: 'dispatch' }] }])
  assert.equal(byDispatch.agents[1].role, 'worker')
  const conflict = filter(agents, [{ ...run, workers: [{ terminal: 'private-worker', taskId: 'unrelated', dispatchId: 'dispatch' }] }])
  assert.equal(conflict.agents[1].role, 'unknown')
  assert.equal(conflict.agents[1].parentId, null)
  assert.equal(filter(agents, null).agents[1].role, 'unknown')
})

test('Anonymous IDs survive state and ordering changes but have no deterministic cross-instance value', () => {
  const filter = createSnapshotFilter()
  const a = filter(agents, [run], 1000)
  const b = filter(agents.slice().reverse(), [run], 2000)
  const c = createSnapshotFilter()(agents, [run], 1000)
  assert.equal(a.agents[0].id, b.agents[2].id)
  assert.equal(a.agents[0].firstSeenAt, b.agents[2].firstSeenAt)
  assert.equal(a.teams[0].id, b.teams[0].id)
  assert.match(a.teams[0].id, /^t\d+$/)
  for (const agent of a.agents) assert.match(agent.id, /^a\d+$/)
  assert.notDeepEqual(a.agents.map(agent => agent.id), c.agents.map(agent => agent.id))
  assert.ok(!JSON.stringify(a).includes('private-'))
})

test('Waiting, terminal states and vendors are assigned from evidence, then terminal rows expire', () => {
  const filter = createSnapshotFilter()
  const initial = filter(agents, [run], 1000)
  assert.deepEqual(initial.agents.map(a => a.vendor), ['claude', 'codex', 'gemini'])
  assert.deepEqual(initial.counts, { working: 1, waiting: 2, idle: 0, done: 0, failed: 0 })
  const closed = [
    { terminalId: 'private-lead', state: 'done' },
    { terminalId: 'private-worker', state: 'working' },
    { terminalId: 'private-solo', state: 'failed' }
  ]
  const released = { ...run, workers: [{ ...run.workers[0], terminalState: 'released', state: 'succeeded' }] }
  const end = filter(closed, [released], 5000)
  assert.deepEqual(end.agents.map(a => a.state), ['done', 'released', 'failed'])
  assert.equal(end.agents[1].stateSince, 5000)
  assert.deepEqual(end.counts, { working: 0, waiting: 0, idle: 0, done: 1, failed: 1 })
  assert.equal(filter([], [], 64999).agents.length, 3)
  assert.equal(filter(closed, [released], 65000).agents.length, 0)
  assert.equal(filter([], [], 66000).teams.length, 0)
  assert.equal(filter(agents, [run], 67000).agents[1].id, initial.agents[1].id)
  for (const [status, state] of [['completed', 'done'], ['failed', 'failed'], ['blocked', 'waiting']]) {
    const next = filter(agents, [{ ...run, tasks: [{ id: 'private-task', status }] }], 68000)
    assert.equal(next.agents[1].state, state)
  }
  const other = filter([{ terminalId: 'new', agent: 'project-codex', state: 'idle' }], [], 70000)
  assert.equal(other.agents[0].vendor, 'other')
  assert.equal(other.agents[0].state, 'idle')
})
