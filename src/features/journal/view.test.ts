import { assert, test } from 'orca/testing'
import { journal } from './view'
import { UI } from '../../panel/ui'
import type { Journal } from './protocol'
test('對話提交分欄、展開、跳轉與來源狀態，所有欄位跳脫', () => {
  const u = new UI(),
    bad = '<img src=x onerror=alert(1)>',
    row = {
      title: bad,
      subject: bad,
      agent: bad,
      branch: bad,
      at: 0,
      updated: 0,
      start: null,
      sha: 'abc',
      running: false,
      workspaceId: 'w',
    }
  const j: Journal = {
    at: 0,
    from: 0,
    range: 'week',
    projects: [
      {
        name: bad,
        workspaceId: 'w',
        remote: false,
        sessions: Array(5).fill(row),
        commits: [row],
        sessionsStatus: 'ok',
        commitsStatus: 'ok',
      },
    ],
  }
  const key = 'journal:' + JSON.stringify([bad, 'w'])
  u.toggle(key)
  const h = journal(u, j)
  assert.ok(!h.includes('<img'))
  assert.match(h, /對話.*再 2 筆.*提交/)
  u.toggle(key + 'sessions')
  assert.equal(journal(u, j).split('data-action="open:').length - 1, 7)
  Object.assign(j.projects[0], { sessionsStatus: 'unsupported', commitsStatus: 'unavailable' })
  assert.match(journal(u, j), /這版 Orca 不支援.*暫時讀不到/)
  j.projects[0].remote = true
  assert.match(journal(u, j), /遠端主機/)
})
test('專案重排保留明細，計數按鈕有獨立焦點與可讀數量', () => {
  const u = new UI()
  const projects = ['a', 'b'].map((name) => ({
    name,
    workspaceId: 'w',
    remote: false,
    sessions: [],
    commits: [],
    sessionsStatus: 'ok' as const,
    commitsStatus: 'ok' as const,
  }))
  u.toggle('journal:' + JSON.stringify(['b', 'w']))
  for (const list of [projects, [...projects].reverse()]) {
    const h = journal(u, { projects: list, at: 0, from: 0, range: 'today' })
    assert.match(h, /b 明細" aria-expanded="true"/)
    const count = h
      .split('<button')
      .find((v) => v.includes('data-action="counts:') && v.includes('aria-expanded="true"'))!
    assert.ok(!count.includes('aria-label='))
    assert.match(count, /對話 .*0.*提交 .*0/)
  }
})
