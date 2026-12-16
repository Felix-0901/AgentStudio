import { assert, mockHost, mount, test } from 'orca/testing'
import { atom, set, type PanelContext } from 'orca'
import { scenarios } from './fixtures'
import SkillsTab, { setupTab } from './tab'

test('Skill 僅在分頁選中且可見時請求，展開細節、分頁與篩選時區分未使用和僅盤點', async () => {
  const selected = atom('overview')
  const fixture = scenarios['skills-used'].requests
  let calls = 0
  const host = mockHost({
    requests: {
      ...fixture,
      'skills.snapshot': () => {
        calls++
        return fixture['skills.snapshot']
      }
    }
  })
  const panel = await mount({ default: SkillsTab, setup: (ctx: PanelContext) => setupTab(ctx, selected) }, { host })
  try {
    assert.equal(calls, 0)
    await panel.setVisible(false)
    set(selected, 'skills')
    await panel.post('core.featuresChanged', fixture['core.features'])
    assert.equal(calls, 0)
    await panel.setVisible(true)
    await panel.post('core.featuresChanged', fixture['core.features'])
    await panel.settled()
    assert.equal(calls, 1)
    let tree = JSON.stringify(panel.tree())
    assert.match(tree, /近 30 天 · 29 次/)
    assert.match(tree, /部分資料未能讀取/)
    const types = () => panel.findAll({ type: 'Button' }).slice(0, 4)
    assert.deepEqual(types().map(node => [node.props.icon, node.text]),
      [['puzzle', '1/26'], ['plug', '3/4'], ['bot', '0/1'], ['blocks', '3/4']])
    assert.equal(types()[1].props.tooltip, 'MCP：用過 3 個，共 4 個')
    assert.ok(!tree.includes('Unsupported'))
    assert.deepEqual(panel.findAll({ type: 'ListItem' }).map(row => row.props.title),
      ['review', '工具 1', '工具 2', '工具 3', '工具 4'])
    assert.equal(panel.findAll({ type: 'Select', label: '期間' }).length, 0)
    await panel.press(panel.findAll({ type: 'ListItem' })[0])
    tree = JSON.stringify(panel.tree())
    for (const detail of ['52 詞元', '最後使用', '範例專案']) assert.ok(tree.includes(detail))
    await panel.toggle({ type: 'Collapsible', label: '其他用過 2 · 沒用過 26 · 只能盤點 2' })
    assert.deepEqual(panel.findAll({ type: 'ListItem' }).slice(0, 7).map(node => node.props.title),
      ['review', '工具 1', '工具 2', '工具 3', '工具 4', '工具 5', '工具 6'])
    assert.match(JSON.stringify(panel.tree()), /inventory-plugin/)
    assert.match(JSON.stringify(panel.tree()), /Gemini 與 Codex 外掛僅盤點/)
    assert.equal(panel.findAll({ type: 'ListItem' }).length, 34)
    await panel.press(types()[1])
    assert.equal(types()[1].props.variant, 'solid')
    assert.deepEqual(panel.findAll({ type: 'ListItem' }).map(node => node.props.title), ['工具 2', '工具 4', '工具 6', 'docs'])
    await panel.press(types()[1])
    assert.equal(types()[1].props.variant, 'outline')
    await panel.press(types()[3])
    assert.ok(panel.find({ type: 'Collapsible', label: '其他用過 0 · 沒用過 0 · 只能盤點 1' }))
    assert.match(JSON.stringify(panel.tree()), /inventory-plugin/)
    await panel.press(types()[3])
    await panel.press({ type: 'IconButton', label: '篩選' })
    assert.ok(panel.find({ type: 'Text', text: '詞元為每次對話估算。' }))
    assert.equal(panel.findAll({ type: 'Select', label: '類型' }).length, 0)
    await panel.toggle({ type: 'Checkbox', label: '只看沒用過' })
    assert.equal(panel.findAll({ type: 'ListItem' }).length, 25)
    await panel.press({ type: 'Button', text: '顯示更多' })
    assert.equal(panel.findAll({ type: 'ListItem' }).length, 26)
    const unused = JSON.stringify(panel.tree())
    assert.ok(unused.includes('reviewer') && !unused.includes('inventory-plugin') && !unused.includes('docs'))
    await panel.press(panel.findAll({ type: 'ListItem' }).find(node => node.props.title === 'reviewer')!)
    assert.match(JSON.stringify(panel.tree()), /38 詞元/)
    await panel.press(types()[1])
    assert.match(JSON.stringify(panel.tree()), /沒有符合條件的項目/)
    await panel.press({ type: 'Button', text: '取消篩選' })
    assert.equal(types()[1].props.variant, 'outline')
    assert.equal(panel.find({ type: 'Checkbox', label: '只看沒用過' })?.props.checked, false)
    await panel.press({ type: 'IconButton', label: '篩選' })
    assert.deepEqual(panel.errors, [])
  } finally {
    await panel.unmount()
  }
})


test('變更期間與專案立即隱藏舊摘要，掃描中不顯示 0', async () => {
  const selected = atom('skills')
  const fixture = scenarios['skills-used'].requests
  const filters: Array<{ days: number; project: string }> = []
  const host = mockHost({ requests: {
    ...fixture,
    'skills.snapshot': ({ days, project }) => {
      filters.push({ days, project })
      if (filters.length === 1) return fixture['skills.snapshot']
      if (!project) return { ...fixture['skills.snapshot'], rows: fixture['skills.snapshot'].rows.slice(0, 1) }
      return { ...fixture['skills.snapshot'], rows: [], pending: true }
    }
  } })
  const panel = await mount({ default: SkillsTab, setup: ctx => setupTab(ctx, selected) }, { host })
  try {
    await panel.settled()
    assert.match(JSON.stringify(panel.tree()), /近 30 天 · 29 次/)
    await panel.press({ type: 'IconButton', label: '篩選' })
    await panel.select({ type: 'Select', label: '期間' }, '7')
    const afterDays = JSON.stringify(panel.tree())
    assert.match(afterDays, /正在整理本機紀錄/)
    assert.ok(!afterDays.includes('29 次') && !afterDays.includes('1/26'))
    await panel.post('core.featuresChanged', fixture['core.features'])
    assert.deepEqual(filters[1], { days: 7, project: '' })
    assert.match(JSON.stringify(panel.tree()), /近 7 天 · 8 次/)
    await panel.select({ type: 'Select', label: '專案' }, 'p範例專案')
    const afterProject = JSON.stringify(panel.tree())
    assert.match(afterProject, /正在整理本機紀錄/)
    assert.ok(!afterProject.includes('8 次') && !afterProject.includes('1/1'))
    await panel.post('core.featuresChanged', fixture['core.features'])
    await panel.settled()
    assert.deepEqual(filters[2], { days: 7, project: '範例專案' })
    const pending = JSON.stringify(panel.tree())
    assert.match(pending, /正在整理本機紀錄/)
    assert.equal(panel.findAll({ type: 'Button' }).length, 0)
    assert.ok(!pending.includes('0 次') && !pending.includes('29 次'))
  } finally { await panel.unmount() }
})


test('沒有 Skill 項目時停用四個類型按鈕', async () => {
  const host = mockHost({ requests: scenarios['skills-empty'].requests })
  const selected = atom('skills')
  const panel = await mount({ default: SkillsTab, setup: ctx => setupTab(ctx, selected) }, { host })
  try {
    const buttons = panel.findAll({ type: 'Button' })
    assert.deepEqual(buttons.map(node => [node.text, node.disabled]),
      [['0/0', true], ['0/0', true], ['0/0', true], ['0/0', true]])
    assert.match(JSON.stringify(panel.tree()), /尚無 Skill 項目/)
  } finally { await panel.unmount() }
})


test('重新整理後選中的 Skill 類型歸零時自動取消篩選', async () => {
  const fixture = scenarios['skills-used'].requests
  const selected = atom('skills')
  let current = fixture['skills.snapshot']
  const host = mockHost({ requests: { ...fixture, 'skills.snapshot': () => current } })
  const panel = await mount({ default: SkillsTab, setup: ctx => setupTab(ctx, selected) }, { host })
  try {
    const button = () => panel.findAll({ type: 'Button' }).find(node => node.props.icon === 'blocks')!
    await panel.press(button())
    assert.equal(button().props.variant, 'solid')
    current = { ...current, rows: [], pending: true }
    await panel.press({ type: 'IconButton', label: '重新整理' })
    await panel.post('core.featuresChanged', fixture['core.features'])
    assert.equal(button(), undefined)
    current = { ...fixture['skills.snapshot'], rows: fixture['skills.snapshot'].rows.filter(row => row.kind !== 'plugin') }
    await panel.press({ type: 'IconButton', label: '重新整理' })
    await panel.post('core.featuresChanged', fixture['core.features'])
    assert.equal(button().text, '0/0')
    assert.equal(button().disabled, true)
    assert.equal(button().props.variant, 'outline')
    assert.ok(panel.find({ type: 'ListItem', label: 'review' }))
  } finally { await panel.unmount() }
})
