// Adapted from brodesigns/orca-session-check @ bb2f77a243cbace5cd3ef120475c281a67b925ae (MIT, licenses/session-check.txt)
import { atom } from 'orca'
import { assert, mockHost, mount, mountWorker, test } from 'orca/testing'
import { inspect, reasons } from './git'
import CleanupTab, { setupTab } from './tab'
import { scenarios } from './fixtures'
import { cleanupFeature } from './worker'
import type { Scan, Session } from './protocol'

const clean = '# branch.upstream origin/main\x00# branch.ab +0 -3\x00'
test('已同步、無上游、上游消失、未推送與 stash', () => {
  assert.deepEqual(reasons(inspect(clean, ''), null), [])
  assert.equal(inspect('# branch.head main\x00', '').ahead, null)
  assert.equal(inspect('# branch.upstream origin/main\x00', '').ahead, null)
  const state = inspect(clean.replace('+0', '+4') + '# stash 2\x00', '')
  assert.equal(state.ahead, 4)
  assert.equal(state.stash, 2)
  assert.deepEqual(reasons(state, null), ['4 筆未推送', '儲存庫共 2 筆 stash'])
  assert.deepEqual(reasons(inspect('# branch.head main\x00? file\x00', ''), null),
    ['1 個檔案未提交', '未推送數未知'])
})

test('含空格的新檔、變更、衝突、改名只算一次，警示未忽略及已追蹤的機密檔名', () => {
  const info = inspect(clean + '? a b/.env.local\x00? .env.example\x001 M. N... x\x002 R. N... y\x00? original\x00u UU x\x00',
    '100644 hash 0\tkeys/prod.pem\x00100644 hash 0\tid_rsa.pub\x00')
  assert.equal(info.dirty, 5)
  assert.deepEqual(info.secrets, ['a b/.env.local', 'keys/prod.pem'])
})

test('執行中的工作樹只列一次，疑似機密優先處理並保留跳轉', async () => {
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
    assert.ok(grouped.indexOf('結帳流程') < grouped.indexOf('1 個已乾淨'))
    assert.equal(v.findAll({ type: 'Collapsible' }).length, 0)
    assert.match(grouped, /4 個要處理/)
    assert.match(grouped, /清單不完整/)
    assert.match(grouped, /2 個檔案未提交/)
    assert.match(grouped, /5 檔/)
    assert.match(grouped, /7 筆/)
    assert.ok(!grouped.includes('private/'))
    const shown = v.findAll({ type: 'ListItem' })
    assert.deepEqual(shown.map(node => node.props.icon), ['warning', 'edit', 'upload', 'upload'])
    assert.match(String(shown[0]?.props.description), /Agent 工作中/)
    assert.equal(v.find({ type: 'Text', text: '.env.local' })?.props.tone, 'danger')
    const button = (icon: string) => v.findAll({ type: 'Button' }).find(node => node.props.icon === icon)!
    assert.equal(button('warning').props.tone, 'danger')
    assert.deepEqual(v.findAll({ type: 'Button' }).map(node => node.text), ['1', '2', '2', '2', '1'])
    await v.press(shown[0])
    await v.press(button('activity'))
    assert.equal(button('activity').props.variant, 'solid')
    assert.deepEqual(v.findAll({ type: 'ListItem' }).map(node => node.props.title), ['首頁排版', '範例工作樹'])
    assert.match(String(v.findAll({ type: 'ListItem' })[0]?.props.description), /1 筆未推送/)
    assert.equal(v.find({ type: 'Text', text: 'Agent 等你' })?.props.tone, 'warning')
    await v.press(button('activity'))
    assert.equal(v.findAll({ type: 'ListItem' }).length, 4)
    await v.press(button('check'))
    assert.deepEqual(v.findAll({ type: 'ListItem' }).map(node => node.props.title), ['文件'])
    await v.press(button('upload'))
    assert.deepEqual(v.findAll({ type: 'ListItem' }).map(node => node.props.title), ['工具', '新分支'])
    assert.deepEqual(opened, { workspaceId: 'one' })
  } finally { await v.unmount() }
})

test('只把 Git 狀態未知標為危險，未提交優先於未推送數未知', async () => {
  const cases = [
    { reasons: ['未推送數未知', '2 個檔案未提交'], icon: 'edit', main: '2 檔', muted: true },
    { reasons: ['未推送數未知'], icon: 'upload', main: '無上游', muted: true },
    { reasons: ['子模組需另查'], icon: 'info', main: '子模組需另查', muted: true },
    { reasons: ['非本機或主機未知，未檢查 Git'], icon: 'info', main: '非本機或主機未知，未檢查 Git', muted: true },
    { reasons: ['2 個檔案未提交', 'Git 狀態未知'], icon: 'info', main: 'Git 狀態未知', muted: false }
  ]
  const rows: Session[] = cases.map(({ reasons }, index) => ({
    workspaceId: String(index), title: '工作樹 ' + index, agent: null, reasons, secrets: []
  }))
  const host = mockHost({ requests: { 'cleanup.scan': { rows, at: Date.now(), truncated: false } } })
  const v = await mount({ default: CleanupTab, setup: setupTab }, { host })
  try {
    const items = v.findAll({ type: 'ListItem' })
    assert.deepEqual(items.map(node => node.props.icon), cases.map(item => item.icon))
    assert.equal(items[0]?.props.description, '未推送數未知')
    assert.equal(items[1]?.props.description, '未推送數未知')
    assert.equal(items[4]?.props.description, '2 個檔案未提交')
    for (const item of cases) {
      const main = v.find({ type: 'Text', text: item.main })
      assert.equal(main?.props.muted, item.muted, item.main)
      assert.equal(main?.props.tone, item.muted ? undefined : 'danger', item.main)
    }
    assert.deepEqual(v.errors, [])
  } finally { await v.unmount() }
})

test('Git 乾淨但 Agent 狀態未知仍需處理', async () => {
  const rows: Session[] = [
    { workspaceId: 'unknown', title: '尚未確認', agent: 'unknown', reasons: [], secrets: [] },
    { workspaceId: 'clean', title: '可收尾', agent: null, reasons: [], secrets: [] }
  ]
  const host = mockHost({ requests: { 'cleanup.scan': { rows, at: Date.now(), truncated: false } } })
  const v = await mount({ default: CleanupTab, setup: setupTab }, { host })
  try {
    assert.match(JSON.stringify(v.tree()), /1 個要處理/)
    const items = v.findAll({ type: 'ListItem' })
    assert.deepEqual(items.map(node => [node.props.title, node.props.icon]), [['尚未確認', 'info']])
    const status = v.find({ type: 'Text', text: 'Agent 狀態未知' })
    assert.equal(status?.props.muted, true)
    assert.equal(status?.props.tone, undefined)
    assert.equal(v.findAll({ type: 'Button' }).find(node => node.props.icon === 'warning')?.props.disabled, true)
    await v.press(v.findAll({ type: 'Button' }).find(node => node.props.icon === 'check')!)
    assert.deepEqual(v.findAll({ type: 'ListItem' }).map(node => node.props.title), ['可收尾'])
    assert.deepEqual(v.errors, [])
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


test('工作樹的 Agent 狀態與 Git 收尾原因分開', async () => {
  const states = ['waiting', 'working', 'unknown', 'idle']
  const host = mockHost({ results: {
    'workspace.list': {
      workspaces: states.map(id => ({ id, name: id, kind: 'worktree', path: '/test', branch: 'main', hostId: 'ssh:test' })),
      truncated: false
    },
    'agents.list': ({ workspaceId }: { workspaceId: string }) => {
      if (workspaceId === 'unknown') throw new Error('Agent unavailable')
      if (workspaceId === 'idle') return { agents: [] }
      const agent = { agent: 'codex', title: 'test', terminalId: null, stateStartedAt: 1 }
      return { agents: workspaceId === 'waiting'
        ? [{ ...agent, state: 'working' }, { ...agent, state: 'blocked' }]
        : [{ ...agent, state: 'working' }] }
    }
  } })
  let handle: ReturnType<typeof cleanupFeature.start>
  const worker = await mountWorker({
    default: (orca) => { handle = cleanupFeature.start(orca) },
    deactivate: async () => { (await handle).dispose() }
  }, { host })
  try {
    const result = await worker.request('cleanup.scan') as Scan
    assert.equal(result.rows.length, 4)
    assert.deepEqual(Object.fromEntries(result.rows.map(row => [row.workspaceId, row.agent])),
      { waiting: 'waiting', working: 'working', unknown: 'unknown', idle: null })
    for (const row of result.rows) assert.deepEqual(row.reasons, ['非本機或主機未知，未檢查 Git'])
  } finally { await worker.deactivate() }
})


test('重新檢查後選中的收尾分類歸零時自動取消篩選', async () => {
  const fixture = scenarios['cleanup-dirty'].requests
  let current: Scan = fixture['cleanup.scan']
  const host = mockHost({ requests: { ...fixture, 'cleanup.scan': () => current } })
  const panel = await mount({ default: CleanupTab, setup: setupTab }, { host })
  try {
    const button = () => panel.findAll({ type: 'Button' }).find(node => node.props.icon === 'upload')!
    await panel.press(button())
    assert.equal(button().props.variant, 'solid')
    current = { ...current, rows: current.rows.filter(row => row.workspaceId !== 'six' && row.workspaceId !== 'seven') }
    await panel.press({ type: 'IconButton', label: '重新檢查' })
    assert.equal(button().text, '0')
    assert.equal(button().disabled, true)
    assert.equal(button().props.variant, 'outline')
    assert.deepEqual(panel.findAll({ type: 'ListItem' }).map(node => node.props.title), ['結帳流程', '後台'])
  } finally { await panel.unmount() }
})
