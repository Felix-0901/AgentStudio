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
    for (const label of ['範例工作區', 'CPU 120%', 'MCP', '開發伺服器', 'Docker', 'Agent', '其他 4 個', 'CPU 20%', '無法連線', '記憶體壓力 偏高']) assert.ok(tree.includes(label), label)
    assert.equal(panel.findAll({ type: 'Progress' }).length, 2)
    assert.equal(panel.findAll({ type: 'Callout' }).length, 1)
    assert.deepEqual(panel.findAll({ type: 'ListItem' }).map(row => row.props.icon),
      ['cloud', 'cloud', 'globe', 'folder', 'folder'])
    await panel.toggle({ type: 'Collapsible', label: '趨勢與 Swap' })
    assert.match(JSON.stringify(panel.tree()), /Swap 已用/)
    await panel.toggle({ type: 'Collapsible', label: '其他 4 個' })
    assert.equal(panel.findAll({ type: 'ListItem' }).length, 9)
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


test('程序 CPU 暖機時，按照記憶體排名', async () => {
  const host = mockHost({ requests: scenarios['resources-warming'].requests })
  const panel = await mount({ default: ResourcesTab, setup: setupTab }, { host })
  try {
    const rows = panel.findAll({ type: 'ListItem' })
    assert.equal(rows[2]?.props.title, '工具')
    const tree = JSON.stringify(panel.tree())
    assert.match(tree, /暫依記憶體排序/)
    assert.match(tree, /3.0 GiB/)
    assert.ok(!tree.includes('CPU 120%'))
  } finally { await panel.unmount() }
})
