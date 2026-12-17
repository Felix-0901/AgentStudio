import { assert, test } from 'orca/testing'
import { timeline } from './view'
import { UI } from '../../panel/ui'
import type { Lane } from './protocol'
test('還原主管與派工順序，保留無紀錄、進行中、完成與中斷', () => {
  const lane: Lane = {
    title: 'parent',
    workspaceId: 'w',
    terminalId: 'p',
    spans: [{ state: 'working', start: 50, end: null }],
    marks: [
      { kind: 'done', at: 30 },
      { kind: 'interrupted', at: 40 },
    ],
    current: 'working',
  }
  const child = { ...lane, terminalId: 'c', title: 'child<img src=x onerror=alert(1)>' }
  const h = timeline(
    new UI(),
    { lanes: [child, lane], from: 0, to: 100, range: '2h', coverage: [{ start: 20, end: 100 }], memoryOnly: true },
    {
      agents: [lane, child].map((l, id) => ({
        ...l,
        id,
        state: 'working',
        detail: '',
        dispatched: !!id,
        parentId: id ? 0 : undefined,
      })),
      background: [],
      spaces: [],
      partial: false,
    },
  )
  assert.match(
    h,
    /紀錄只保存在這次開啟期間.*parent.*gap.*left:20%;width:80%.*left:50%;width:50%.*pt dn.*pt bad.*lane child.*child&lt;/,
  )
  assert.ok(!h.includes('<img'))
})
