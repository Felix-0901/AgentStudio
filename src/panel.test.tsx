// 側邊欄外殼：被選中的分頁在設定中關掉時，改用第一個開著的分頁，且該分頁會載入資料。
import { assert, mockHost, mount, test } from 'orca/testing'
import { scenarios as cleanup } from './features/cleanup/fixtures'
import { scenarios as resources } from './features/resources/fixtures'
import { scenarios as overview } from './features/overview/fixtures'
import * as panelModule from './panel'

test('falls back to the first open tab when the selected tab is turned off', async () => {
  let resourceRequests = 0
  const host = mockHost({
    requests: {
      'core.features': { overview: false, resources: true, cleanup: true, skills: false, studio: false },
      'resources.snapshot': () => {
        resourceRequests++
        return resources['resources-busy'].requests['resources.snapshot']
      },
      'cleanup.scan': cleanup['cleanup-dirty'].requests['cleanup.scan']
    }
  })
  const panel = await mount(panelModule, { host })
  try {
    await new Promise((resolve) => setTimeout(resolve, 200))
    const tree = JSON.stringify(panel.tree())
    assert.ok(tree.includes('"value":"resources"'), 'resources tab is the active tab')
    assert.ok(resourceRequests >= 1, 'resources tab requested its data')
    assert.ok(!tree.includes('正在取樣'), 'resources tab is not stuck on the loading text')
    assert.deepEqual(panel.errors, [])
  } finally {
    await panel.unmount()
  }
})


test('標頭四個數字從資源切換到總覽並只顯示所選狀態', async () => {
  const host = mockHost({ requests: {
    ...overview['overview-waiting'].requests,
    'core.features': { overview: true, resources: true, cleanup: false, skills: false, studio: false },
    'resources.snapshot': resources['resources-busy'].requests['resources.snapshot']
  } })
  const panel = await mount(panelModule, { host, persisted: { plugin: { selectedTab: 'resources' } } })
  try {
    await panel.settled()
    assert.deepEqual(panel.errors, [])
    const buttons = () => panel.findAll({ type: 'Button' }).filter(b => b.props.tooltip)
    const icons = ['bell', 'check', 'bot', 'activity']
    assert.deepEqual(buttons().slice(0, 4).map(b => b.props.icon), icons)
    assert.deepEqual(buttons().slice(0, 4).map(b => b.props.tone), ['warning', 'neutral', 'neutral', 'neutral'])
    assert.deepEqual(buttons().slice(0, 4).map(b => b.props.tooltip), ['等你', '完成未讀', 'Agent 工作中', '背景執行'])
    for (const [index, icon] of icons.entries()) {
      await panel.press(buttons()[index])
      assert.equal(panel.find({ type: 'Tabs' })?.props.value, 'overview')
      await panel.post('overview.changed', null)
      assert.deepEqual(panel.findAll({ type: 'ListItem' }).map(row => row.props.icon), [index === 3 ? 'globe' : icon])
    }
    await panel.post('overview.summaryChanged', { waiting: 0, working: 0, unread: 0, background: 0 })
    assert.deepEqual(buttons().slice(0, 4).map(b => b.text), ['0', '0', '0', '0'])
    await panel.post('overview.summaryChanged', { waiting: 0, working: 1, unread: 0, background: 0, backgroundUnavailable: true })
    assert.deepEqual(buttons().slice(0, 4).map(b => b.text), ['0', '0', '1', '—'])
    await panel.post('core.featuresChanged', { overview: false, resources: true, cleanup: false, skills: false, studio: false })
    assert.ok(!buttons().some(b => b.props.icon === 'activity'))
    assert.deepEqual(panel.errors, [])
  } finally { await panel.unmount() }
})
