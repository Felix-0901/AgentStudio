// Adapted from brodesigns/orca-session-check @ bb2f77a243cbace5cd3ef120475c281a67b925ae (MIT, licenses/session-check.txt)
import { atom } from 'orca'
import { assert, mockHost, mount, test } from 'orca/testing'
import { inspect, reasons } from './git'
import CleanupTab, { setupTab } from './tab'
import { scenarios } from './fixtures'

const clean = '# branch.upstream origin/main\x00# branch.ab +0 -3\x00'
test('已同步、無上游、上游消失、未推送與 stash', () => {
  assert.deepEqual(reasons(inspect(clean, ''), null), [])
  assert.equal(inspect('# branch.head main\x00', '').ahead, null)
  assert.equal(inspect('# branch.upstream origin/main\x00', '').ahead, null)
  const state = inspect(clean.replace('+0', '+4') + '# stash 2\x00', '')
  assert.equal(state.ahead, 4)
  assert.equal(state.stash, 2)
  assert.equal(reasons(state, null).length, 2)
})

test('含空格的新檔、變更、衝突、改名只算一次，警示未忽略及已追蹤的機密檔名', () => {
  const info = inspect(clean + '? a b/.env.local\x00? .env.example\x001 M. N... x\x002 R. N... y\x00? original\x00u UU x\x00',
    '100644 hash 0\tkeys/prod.pem\x00100644 hash 0\tid_rsa.pub\x00')
  assert.equal(info.dirty, 5)
  assert.deepEqual(info.secrets, ['a b/.env.local', 'keys/prod.pem'])
})

test('收尾將需處理列在已乾淨之前，保留色調、機密檔名與跳轉', async () => {
  let opened: unknown
  const host = mockHost({ requests: {
    ...scenarios['cleanup-dirty'].requests,
    'cleanup.open': input => { opened = input; return true }
  } })
  const v = await mount({ default: CleanupTab, setup: setupTab }, { host })
  try {
    assert.deepEqual(v.errors, [])
    assert.deepEqual(v.warnings, [])
    assert.match(JSON.stringify(v.tree()), /\.env.local/)
    const grouped = JSON.stringify(v.tree())
    assert.ok(grouped.indexOf('結帳流程') < grouped.indexOf('已乾淨 1 個'))
    assert.equal(v.find({ type: 'Collapsible', label: '已乾淨 1 個' })?.props.defaultOpen, false)
    assert.deepEqual(v.findAll({ type: 'Badge' }).map(node => node.props.tone), ['warning', 'danger', 'accent', 'neutral'])
    await v.press(v.findAll({ type: 'ListItem' })[0])
    assert.deepEqual(opened, { workspaceId: 'one' })
  } finally { await v.unmount() }
})

test('面板隱藏時不掃描 Git', async () => {
  let scans = 0
  const host = mockHost({ requests: {
    'cleanup.scan': () => { scans++; return scenarios['cleanup-dirty'].requests['cleanup.scan'] }
  } })
  const v = await mount({ default: CleanupTab, setup: setupTab }, { host, visible: false })
  try {
    assert.equal(scans, 0)
    await v.setVisible(true)
    await v.post('core.featuresChanged', { overview: true, cleanup: true, resources: true, skills: false, studio: true })
    assert.equal(scans, 1)
  } finally { await v.unmount() }
})


test('共用功能請求失敗時，收尾依設定決定是否掃描', async () => {
  const selected = atom('cleanup')
  for (const enabled of [true, false]) {
    let scans = 0
    let featureRequests = 0
    const host = mockHost({
      settings: { 'features.cleanup': enabled },
      requests: {
        'core.features': () => { featureRequests++; throw new Error('無法讀取共用功能') },
        'cleanup.scan': () => { scans++; return scenarios['cleanup-dirty'].requests['cleanup.scan'] }
      }
    })
    const v = await mount({ default: CleanupTab, setup: ctx => setupTab(ctx, selected) }, { host })
    try {
      assert.equal(featureRequests, 1)
      assert.equal(scans, enabled ? 1 : 0)
      assert.deepEqual(v.errors, [])
    } finally { await v.unmount() }
  }
})
