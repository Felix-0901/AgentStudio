import { atom } from 'orca'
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
    for (const label of ['範例工作區', '120%', '主要是', '其他 2 個', '20%', '離線', '壓力偏高', '75%', 'Swap 已用']) assert.ok(tree.includes(label), label)
    assert.match(tree, /近 30 分鐘/)
    const texts = panel.findAll({ type: 'Text' })
    const trendAt = texts.findIndex(node => node.props.truncate)
    const swapAt = texts.findIndex(node => JSON.stringify(node).includes('Swap 已用'))
    assert.ok(trendAt > swapAt && swapAt >= 0, 'CPU 趨勢在 Swap 下方')
    // 遠端讀不到記憶體也保留空長條：每張卡都是 CPU、記憶體兩條。
    assert.deepEqual(panel.findAll({ type: 'Progress' }).map(node => node.props.value), [58, 75, 20, 0, 0, 0])
    assert.deepEqual(panel.findAll({ type: 'Box' }).map(node => node.props.border), ['warning', true, true])
    assert.equal(panel.findAll({ type: 'Callout' }).length, 1)
    assert.deepEqual(panel.findAll({ type: 'ListItem' }).map(row => row.props.icon),
      ['bot', 'package', 'globe', 'plug', 'folder'])
    await panel.toggle({ type: 'Collapsible', label: '其他 2 個' })
    assert.equal(panel.findAll({ type: 'ListItem' }).length, 7)
    await panel.setVisible(false)
    await panel.post('resources.changed', null)
    assert.equal(requests, 1)
    await panel.setVisible(true)
    await panel.post('resources.changed', null)
    assert.equal(requests, 2)
    await panel.press({ type: 'IconButton', label: '重新整理資源' })
    assert.equal(requests, 3)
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
    assert.equal(rows[0]?.props.title, '工具')
    assert.equal(rows[0]?.props.icon, 'plug')
    const tree = JSON.stringify(panel.tree())
    assert.match(tree, /工作區 · 記憶體（CPU 暖機中）/)
    assert.match(tree, /3.0 GiB/)
    assert.ok(!tree.includes('120%'))
  } finally { await panel.unmount() }
})


test('單張主機卡填滿一欄，壓力嚴重時使用 danger 框線', async () => {
  const sample = scenarios['resources-empty'].requests['resources.snapshot']
  const host = mockHost({ requests: {
    'resources.snapshot': { ...sample, machines: [{ ...sample.machines[0], pressure: 'critical' }] }
  } })
  const panel = await mount({ default: ResourcesTab, setup: setupTab }, { host })
  try {
    assert.equal(panel.find({ type: 'Grid' })?.props.columns, 1)
    assert.equal(panel.find({ type: 'Box' })?.props.border, 'danger')
    assert.equal(panel.find({ type: 'Text', text: '壓力嚴重' })?.props.tone, 'danger')
    assert.match(JSON.stringify(panel.tree()), /尚無工作區用量/)
  } finally { await panel.unmount() }
})


test('功能設定延遲回應時，按下重新整理後仍會初始化自動更新', async () => {
  const selected = atom('resources')
  const fixture = scenarios['resources-busy'].requests
  let resolveFeatures!: (value: typeof fixture['core.features']) => void
  const features = new Promise<typeof fixture['core.features']>(resolve => { resolveFeatures = resolve })
  let requests = 0
  let start!: () => void
  const host = mockHost({ requests: {
    'core.features': () => features,
    'resources.snapshot': () => {
      requests++
      if (requests === 1) resolveFeatures(fixture['core.features'])
      return fixture['resources.snapshot']
    }
  } })
  const panel = await mount({ default: ResourcesTab, setup: ctx => { start = () => setupTab(ctx, selected) } }, { host })
  try {
    start()
    assert.equal(requests, 0)
    await panel.press({ type: 'IconButton', label: '重新整理資源' })
    assert.equal(requests, 2)
    await panel.post('resources.changed', null)
    assert.equal(requests, 3)
  } finally {
    resolveFeatures(fixture['core.features'])
    await panel.unmount()
  }
})

test('遠端主機的記憶體總量為零時顯示離線', async () => {
  const sample = scenarios['resources-busy'].requests['resources.snapshot']
  const machine = { ...sample.machines[1], total: 0 }
  const host = mockHost({ requests: {
    'resources.snapshot': { ...sample, machines: [machine] }
  } })
  const panel = await mount({ default: ResourcesTab, setup: setupTab }, { host })
  try {
    assert.ok(panel.find({ type: 'Text', text: machine.name }))
    assert.ok(panel.find({ type: 'Text', text: '離線' }))
    // 離線仍保留同樣的版面：兩條空長條、Swap 與趨勢顯示「—」。
    assert.deepEqual(panel.findAll({ type: 'Progress' }).map(node => node.props.value), [0, 0])
    assert.ok(panel.find({ type: 'Text', text: 'Swap 已用 —' }))
  } finally { await panel.unmount() }
})
