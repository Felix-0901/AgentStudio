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
    for (const label of ['範例工作區', '估算', 'MCP', '開發伺服器', 'Docker', 'Agent']) assert.ok(tree.includes(label))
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
