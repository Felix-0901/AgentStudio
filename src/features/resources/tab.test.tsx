import { assert, mockHost, mount, test } from 'orca/testing'
import { scenarios } from './fixtures'
import ResourcesTab, { setupTab } from './tab'

test('renders host and worktree measurements and skips refresh while hidden', async () => {
  let requests = 0
  const host = mockHost({ requests: {
    'resources.snapshot': () => {
      requests++
      return scenarios['resources-busy'].requests['resources.snapshot']
    }
  } })
  const panel = await mount({ default: ResourcesTab, setup: setupTab }, { host })
  try {
    const tree = JSON.stringify(panel.tree())
    for (const label of ['範例工作區', '估算', 'MCP', '開發伺服器', 'Docker', 'Agent', '其他 2 個', '遠端 · 基本']) assert.ok(tree.includes(label))
    await panel.setVisible(false)
    await panel.post('resources.changed', null)
    assert.equal(requests, 1)
    await panel.setVisible(true)
    await panel.post('resources.changed', null)
    assert.equal(requests, 2)
    assert.deepEqual(panel.errors, [])
    assert.deepEqual(panel.warnings, [])
  } finally {
    await panel.unmount()
  }
})

test('showing a previously hidden tab refreshes without a worker event', async () => {
  let requests = 0
  const host = mockHost({ requests: {
    'resources.snapshot': () => {
      requests++
      return scenarios['resources-busy'].requests['resources.snapshot']
    }
  } })
  const panel = await mount({ default: ResourcesTab, setup: setupTab }, { host, visible: false })
  try {
    assert.equal(requests, 0)
    await panel.setVisible(true)
    await new Promise(resolve => setTimeout(resolve, 1150))
    await panel.settled()
    assert.equal(requests, 1)
    assert.ok(JSON.stringify(panel.tree()).includes('範例工作區'))
  } finally {
    await panel.unmount()
  }
})
