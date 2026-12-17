import type { Journal, SourceStatus } from './protocol'
import { bar, button, esc, icon, message, note, open, segment, time, title, type UI } from '../../panel/ui'
export const journalBar = (ui: UI, meta = '') =>
  bar(segment('journal', { today: '今天', week: '本週' }, ui.journal), meta)
export function journal(ui: UI, j: Journal) {
  return (
    journalBar(ui, j.projects.length + ' 個專案') +
    (j.projects
      .map((p) => {
        const id = 'journal:' + JSON.stringify([p.name, p.workspaceId]),
          show = ui.expanded.has(id)
        const why = (s: SourceStatus) =>
          s === 'unsupported'
            ? '這版 Orca 不支援'
            : s === 'unavailable'
              ? p.remote
                ? '遠端主機'
                : '暫時讀不到'
              : ''
        const jump = (workspaceId: string | null, html: string, cls: string, label: string) =>
          workspaceId
            ? button(open({ workspaceId }), html, cls, label)
            : '<span class="' + cls + '" title="' + esc(label) + '">' + html + '</span>'
        const columns = ['sessions', 'commits'] as const
        const counts: string[] = [],
          issues: string[] = []
        const body = columns
          .map((k) => {
            const rows = p[k],
              status = p[k === 'sessions' ? 'sessionsStatus' : 'commitsStatus'],
              reason = why(status)
            const label = k === 'sessions' ? '對話' : '提交',
              pic = icon(k === 'sessions' ? 'msg' : 'commit', 's12')
            const n = reason ? '—' : rows.length + (status === 'truncated' ? '+' : '')
            counts.push(
              '<span title="' + label + '">' + pic + '<span class="sr">' + label + ' </span>' + n + '</span>',
            )
            if (reason || status === 'truncated') issues.push(label + ' · ' + (reason || '清單不完整'))
            const more = id + k,
              all = ui.expanded.has(more)
            return (
              '<div><div class="h">' +
              pic +
              label +
              '</div>' +
              (reason
                ? note('—')
                : rows
                    .slice(0, all ? undefined : 3)
                    .map((r) => {
                      const s = ('title' in r ? r.title : r.subject) || '（無標題）',
                        at = 'updated' in r ? r.updated : r.at
                      return jump(
                        r.workspaceId,
                        title(s) + '<span class="num">' + time(at) + '</span>',
                        'it',
                        [s, r.branch, 'agent' in r ? r.agent : '', new Date(at).toLocaleString()]
                          .filter(Boolean)
                          .join(' · '),
                      )
                    })
                    .join('') || note('0 筆')) +
              (rows.length > 3
                ? button('fold:' + more, all ? '收合' : '再 ' + (rows.length - 3) + ' 筆', 'more', '', all)
                : '') +
              '</div>'
            )
          })
          .join('')
        return (
          '<div class="row journal">' +
          button('fold:' + id, icon(show ? 'down' : 'right', 's12 c-mu'), '', p.name + ' 明細', show) +
          jump(p.workspaceId, '<b>' + esc(p.name) + '</b>', 't', p.name) +
          button('counts:' + id, counts.join(''), 'cnt', '', show) +
          (issues.length
            ? '<span class="d">' +
              (issues.length === 2 && p.sessionsStatus === p.commitsStatus && why(p.sessionsStatus)
                ? why(p.sessionsStatus) + '，讀不到紀錄'
                : issues.join('、')) +
              '</span>'
            : '') +
          '</div>' +
          (show ? '<div class="two">' + body + '</div>' : '')
        )
      })
      .join('') || message('這段時間沒有專案活動'))
  )
}
