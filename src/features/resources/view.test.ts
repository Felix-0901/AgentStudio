import { assert, test } from 'orca/testing'
import { UI } from '../../panel/ui'
import { resources } from './view'
import { scenarios } from './fixtures'
test('主機卡、用量、警告、壓力、離線與暖機排名', () => {
  const u = new UI(),
    s = scenarios['resources-busy'].requests['resources.snapshot']
  const h = resources(u, s, 5)
  for (const text of [
    '範例工作區',
    '120%',
    '主要是Agent',
    '其他 2',
    '20%',
    '離線',
    '壓力偏高',
    '75%',
    'Swap 1.0 GiB',
    '近 30 分鐘 CPU',
    '部分程序無法取樣',
    'Docker 統計未完成',
  ])
    assert.ok(h.includes(text), text)
  assert.equal(h.split('class="bar"').length - 1, 6)
  u.toggle('other')
  assert.equal(resources(u, s).split('class="mrow ').length - 1, 7)
  const warm = resources(u, scenarios['resources-warming'].requests['resources.snapshot'])
  assert.match(warm, /CPU 暖機中.*主要是MCP.*工具.*3.0 GiB/)
  assert.ok(!warm.includes('120%'))
  const one = resources(u, { ...s, machines: [{ ...s.machines[0], pressure: 'critical' }], loads: [] })
  assert.match(one, /card critical.*壓力嚴重.*尚無工作區用量/)
  const offline = resources(u, { ...s, machines: [{ ...s.machines[1], total: 0 }], loads: [] })
  assert.match(offline, /離線 · Swap —/)
  assert.ok(!offline.includes('20%'))
})
test('主機、工作區及警告文字跳脫', () => {
  const bad = '"><img src=x onerror=alert(1)>'
  const s = scenarios['resources-busy'].requests['resources.snapshot']
  const h = resources(new UI(), {
    ...s,
    machines: [{ ...s.machines[0], name: 'host' + bad }],
    loads: [{ ...s.loads[0], name: 'load' + bad }],
    warnings: ['warning' + bad],
  })
  assert.ok(!h.includes('<img'))
  for (const id of ['host', 'load', 'warning']) assert.ok(h.includes(id + '&quot;&gt;&lt;img'), id)
})
