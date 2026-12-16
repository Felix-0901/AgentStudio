import { assert, mockHost, mount, test } from 'orca/testing'
import { atom, set, type PanelContext } from 'orca'
import { scenarios } from './fixtures'
import SkillsTab, { setupTab } from './tab'

test('Skill 僅在分頁選中且可見時請求，未使用詞元排除僅盤點項目', async () => {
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
    const tree = JSON.stringify(panel.tree())
    assert.ok(tree.includes('reviewer') && !tree.includes('Unsupported'))
    assert.ok(tree.includes('38') && tree.includes('僅盤點'))
    assert.ok(tree.includes('inventory-plugin'))
    await panel.toggle({ type: 'Checkbox', label: '只看未使用' })
    const unused = JSON.stringify(panel.tree())
    assert.ok(unused.includes('reviewer') && !unused.includes('inventory-plugin') && !unused.includes('docs'))
    assert.deepEqual(panel.errors, [])
  } finally {
    await panel.unmount()
  }
})
