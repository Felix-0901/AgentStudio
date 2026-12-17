// Adapted from brodesigns/orca-session-check @ bb2f77a243cbace5cd3ef120475c281a67b925ae (MIT, licenses/session-check.txt)
import type { Scan, Session } from './protocol'
import { bar, button, esc, icon, title, open, message, note, duration, type UI } from '../../panel/ui'
const categories = {
  secret: { icon: 'warning', label: '疑似機密' },
  dirty: { icon: 'edit', label: '未提交' },
  ahead: { icon: 'up', label: '未推送（含無上游）' },
  running: { icon: 'pulse', label: '還在跑' },
  clean: { icon: 'check', label: '已乾淨' },
} as const
type Category = keyof typeof categories

// These formats come from reasons() in git.ts.
const dirtyReason = /^(\d+) 個檔案未提交$/
const aheadReason = /^(\d+) 筆未推送$/

function category(reason: string): Category | null {
  if (reason.startsWith('疑似機密')) return 'secret'
  if (dirtyReason.test(reason)) return 'dirty'
  if (aheadReason.test(reason) || reason === '未推送數未知') return 'ahead'
  return null
}

function priority(reason: string) {
  const kind = category(reason)
  if (kind === 'secret') return 0
  if (reason === 'Git 狀態未知') return 1
  if (kind === 'dirty') return 2
  if (kind === 'ahead') return 3
  return 4
}

function groupSessions(sessions: Session[]) {
  const groups: Record<Category, Session[]> = { secret: [], dirty: [], ahead: [], running: [], clean: [] }
  const needsAttention: Session[] = []
  for (const row of sessions) {
    const active = row.agent === 'waiting' || row.agent === 'working'
    const issues = new Set(row.reasons.map(category))
    if (active && !issues.has('secret')) groups.running.push(row)
    else if (row.reasons.length || row.agent === 'unknown') {
      needsAttention.push(row)
      for (const kind of issues) if (kind) groups[kind].push(row)
    } else groups.clean.push(row)
  }
  return { groups, needsAttention }
}
export function cleanup(ui: UI, s: Scan | null) {
  const { groups, needsAttention } = groupSessions(s?.rows ?? [])
  const keys = Object.keys(categories) as Category[]
  if (s && !groups[ui.category as Category]?.length) ui.category = ''
  const selected = ui.category as Category
  const rows = selected ? groups[selected] : needsAttention

  const filters =
    button('category:', '全部', selected ? '' : 'on', '全部', !selected) +
    keys
      .map((k) => {
        const n = groups[k].length
        return button(
          'category:' + k,
          icon(categories[k].icon, k === 'secret' && n ? 'c-fail' : ''),
          k === selected ? 'on' : '',
          categories[k].label + ' ' + (s ? n : '—'),
          k === selected,
          !n,
        )
      })
      .join('')
  const left = '<div class="seg sm categories">' + filters + '</div>'
  if (!s) return bar(left, '')
  const list = rows
    .map((r) => {
      const reasons = [...r.reasons].sort((a, b) => priority(a) - priority(b))
      const main = reasons[0] ?? ''
      const kind =
        selected === 'running' ? 'running' : (category(main) ?? (main || r.agent === 'unknown' ? null : 'clean'))
      const tag = (s: string, tone = '') =>
        '<span class="tag ' + tone + '" title="' + esc(s) + '">' + esc(s) + '</span>'
      const tags = reasons.map((s) =>
        tag(
          s === '未推送數未知' ? '無上游 · 未推送數未知' : s.replace(' 個檔案', ' 檔'),
          category(s) === 'secret' || s === 'Git 狀態未知'
            ? 'fail'
            : category(s) === 'dirty'
              ? 'wait'
              : category(s) === 'ahead'
                ? 'work'
                : '',
        ),
      )
      tags.unshift(...r.secrets.map((path) => tag(path.slice(path.lastIndexOf('/') + 1), 'fail')))
      if (r.agent)
        tags.push(
          tag(
            r.agent === 'working' ? 'Agent 工作中' : r.agent === 'waiting' ? 'Agent 等你' : 'Agent 狀態未知',
            r.agent === 'waiting' ? 'wait' : '',
          ),
        )
      if (!tags.length) tags.push(tag('已乾淨', 'done'))
      return button(
        open(r),
        icon(
          kind ? categories[kind].icon : 'info',
          main === 'Git 狀態未知' || kind === 'secret'
            ? 'c-fail'
            : kind === 'dirty'
              ? 'c-wait'
              : kind === 'clean'
                ? 'c-done'
                : 'c-mu',
        ) +
          title(r.title) +
          '<span></span><span class="tags">' +
          tags.join('') +
          '</span>',
        'row',
      )
    })
    .join('')
  return (
    bar(left, rows.length + ' 個 · ' + (Date.now() - s.at < 60000 ? '剛剛' : duration(s.at))) +
    (s.truncated ? note('清單不完整', 'wait') : '') +
    (list || (!s.truncated ? message(s.rows.length ? '目前沒有待處理的工作區' : '目前沒有工作樹') : '')) +
    (!selected && s.rows.length
      ? note(
          needsAttention.length +
            ' 個要處理 · ' +
            groups.running.length +
            ' 個還在跑 · ' +
            groups.clean.length +
            ' 個已乾淨',
        )
      : '')
  )
}
