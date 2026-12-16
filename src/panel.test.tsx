// 側邊欄外殼：被選中的分頁在設定中關掉時，改用第一個開著的分頁，且該分頁會載入資料。
import { assert, mockHost, mount, test } from 'orca/testing'
import { scenarios as cleanup } from './features/cleanup/fixtures'
import { scenarios as resources } from './features/resources/fixtures'
import * as panelModule from './panel'

test('falls back to the first open tab when the selected tab is turned off', async () => {
  let resourceRequests = 0
  const host = mockHost({
    requests: {
      'core.features': { overview: false, resources: true, cleanup: true, skills: false, mobile: false, studio: false },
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
