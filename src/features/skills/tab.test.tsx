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
    assert.match(tree, /用過 7 個 · 29 次/)
    assert.ok(!tree.includes('Unsupported'))
    assert.deepEqual(panel.findAll({ type: 'ListItem' }).map(row => row.props.title),
      ['review', '工具 1', '工具 2', '工具 3', '工具 4'])
    assert.equal(panel.findAll({ type: 'Select', label: '期間' }).length, 0)
    await panel.press(panel.findAll({ type: 'ListItem' })[0])
    tree = JSON.stringify(panel.tree())
    for (const detail of ['52 詞元', '最後使用', '範例專案']) assert.ok(tree.includes(detail))
    await panel.toggle({ type: 'Collapsible', label: '其他用過的 2 個' })
    assert.equal(panel.findAll({ type: 'ListItem' }).length, 7)
    await panel.toggle({ type: 'Collapsible', label: '只能盤點、無法計次 2 個' })
    assert.match(JSON.stringify(panel.tree()), /inventory-plugin/)
    await panel.press({ type: 'IconButton', label: '篩選' })
    assert.match(JSON.stringify(panel.tree()), /Gemini 與 Codex 外掛僅盤點/)
    await panel.toggle({ type: 'Checkbox', label: '只看沒用過' })
    await panel.toggle({ type: 'Collapsible', label: '沒用過 26 個' })
    assert.equal(panel.findAll({ type: 'ListItem' }).length, 25)
    await panel.press({ type: 'Button', text: '顯示更多' })
    assert.equal(panel.findAll({ type: 'ListItem' }).length, 26)
    const unused = JSON.stringify(panel.tree())
    assert.ok(unused.includes('reviewer') && !unused.includes('inventory-plugin') && !unused.includes('docs'))
    await panel.press(panel.findAll({ type: 'ListItem' }).find(node => node.props.title === 'reviewer')!)
    assert.match(JSON.stringify(panel.tree()), /38 詞元/)
    await panel.toggle({ type: 'Checkbox', label: '只看沒用過' })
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
    assert.match(JSON.stringify(panel.tree()), /近 30 天 · 用過 7 個/)
    await panel.press({ type: 'IconButton', label: '篩選' })
    await panel.select({ type: 'Select', label: '期間' }, '7')
    const afterDays = JSON.stringify(panel.tree())
    assert.match(afterDays, /正在整理本機紀錄/)
    assert.ok(!afterDays.includes('用過 7 個'))
    await panel.post('core.featuresChanged', fixture['core.features'])
    assert.deepEqual(filters[1], { days: 7, project: '' })
    assert.match(JSON.stringify(panel.tree()), /近 7 天 · 用過 1 個 · 8 次/)
    await panel.select({ type: 'Select', label: '專案' }, 'p範例專案')
    const afterProject = JSON.stringify(panel.tree())
    assert.match(afterProject, /正在整理本機紀錄/)
    assert.ok(!afterProject.includes('用過 1 個'))
    await panel.post('core.featuresChanged', fixture['core.features'])
    await panel.settled()
    assert.deepEqual(filters[2], { days: 7, project: '範例專案' })
    const pending = JSON.stringify(panel.tree())
    assert.match(pending, /正在整理本機紀錄/)
    assert.ok(!pending.includes('用過 0 個') && !pending.includes('用過 7 個'))
  } finally { await panel.unmount() }
})
