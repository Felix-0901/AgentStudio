import { assert, test } from 'orca/testing'
import { UI } from '../../panel/ui'
import { skills } from './view'
import { scenarios } from './fixtures'
test('計次、盤點、詳細資料、分頁、期間切換與類型歸零', () => {
  const u = new UI(),
    s = scenarios['skills-used'].requests['skills.snapshot']
  u.toggle('filters')
  const h = skills(u, s)
  assert.match(h, /29 次.*MCP：用過 3 個，共 4 個.*部分資料未能讀取.*review.*其他用過.*沒用過.*只能盤點/)
  u.toggle('detail:' + JSON.stringify(['Claude', 'skill', 'review', '']))
  u.toggle('inventory')
  assert.match(skills(u, s), /52 詞元.*最後使用.*使用專案 範例專案.*inventory-plugin.*Gemini 與 Codex 外掛僅盤點/)
  u.kind = 'mcp'
  assert.match(skills(u, s), /工具 2.*工具 4.*工具 6.*docs/)
  u.unused = true
  assert.match(skills(u, s), /取消篩選.*沒有符合條件的項目/)
  u.kind = undefined
  assert.equal(skills(u, s).split('class="mrow"').length - 1, 25)
  u.limits.set('unused', 50)
  assert.match(skills(u, s), /reviewer/)
  assert.ok(!skills(u, s).includes('inventory-plugin'))
  u.kind = 'mcp'
  u.unused = false
  const pending = skills(u, { ...s, pending: true })
  assert.ok(
    pending.includes('正在整理') &&
      !pending.includes('29 次') &&
      !pending.includes('0 次') &&
      !pending.includes('1/26'),
  )
  const empty = skills(u, { ...s, rows: [] })
  assert.equal(u.kind, undefined)
  assert.equal(empty.split('disabled').length - 1, 4)
  assert.match(empty, /尚無 Skill 項目/)
})
test('展開項目、選單與專案名稱跳脫，按鈕保留用量文字', () => {
  const u = new UI(),
    s = scenarios['skills-used'].requests['skills.snapshot']
  const bad = '"><img src=x onerror=alert(1)>'
  const r = { ...s.rows[0], name: 'name' + bad, project: 'project' + bad, projects: ['detail' + bad] }
  u.toggle('filters')
  u.toggle('detail:' + JSON.stringify([r.ai, r.kind, r.name, r.project]))
  const h = skills(u, { ...s, rows: [r], projects: ['option' + bad] })
  assert.ok(!h.includes('<img'))
  for (const id of ['name', 'project', 'detail', 'option']) assert.ok(h.includes(id + '&quot;&gt;&lt;img'), id)
  const row = h.split('<button').find((v) => v.includes('class="mrow"'))!
  assert.ok(!row.includes('aria-label='))
  assert.match(row, /aria-expanded="true".*class="v">8</)
})
