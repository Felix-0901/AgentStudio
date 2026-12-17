// Adapted from Juanpe/orca-pit-wall @ 8609658bdecce832b95316d4756bf8a60584dd14 (MIT, licenses/pit-wall.txt)
import type { Agent, Background, Board, PullList, Target } from './protocol'
import type { Lane, Timeline } from '../timeline/protocol'
import { key, track } from '../timeline/view'
import { states, button, icon, note, message, title, open, esc, duration, type UI } from '../../panel/ui'
export const headings = { waiting: '等你', unread: '完成未讀', working: '工作中', background: '背景執行' }
export const colors = {
  waiting: 'wait',
  unread: 'done',
  working: 'work',
  background: 'mu',
  idle: 'dim',
  delegated: 'work',
}
const empty = {
  waiting: '目前沒有等你處理的 Agent',
  unread: '目前沒有完成未讀的 Agent',
  working: '目前沒有工作中的 Agent',
  background: '目前沒有背景程式',
}
export function overview(ui: UI, b: Board, prs?: PullList | null, t?: Timeline | null) {
  // 對話型 Agent 沒有 terminalId，同一工作區可能有多條時間帶共用同一個 key：
  // 先挑目前狀態和這一列相同的，再挑最近有動靜的。
  const lanes = new Map<string, Lane[]>()
  for (const l of t?.lanes ?? []) lanes.set(key(l), [...(lanes.get(key(l)) ?? []), l])
  const last = (l: Lane) => Math.max(0, ...l.spans.map((s) => s.end ?? Infinity), ...l.marks.map((m) => m.at))
  const pick = (r: Target & { state?: string }) => {
    const want = r.state === 'waiting' ? 'waiting' : r.state === 'working' || r.state === 'delegated' ? 'working' : null
    return [...(lanes.get(key(r)) ?? [])].sort(
      (a, b) => Number(b.current === want) - Number(a.current === want) || last(b) - last(a),
    )[0]
  }
  const dispatched = b.agents.filter((a) => a.dispatchState),
    idle = b.agents.filter((a) => a.state === 'idle')
  const count = (state: string) => dispatched.filter((a) => a.dispatchState === state).length
  const bg = new Set(b.background.map((r) => r.workspaceId))
  function page<T>(id: string, rows: T[], render: (row: T) => string) {
    const more = rows.length > 5 && !ui.expanded.has(id)
    return (
      rows
        .slice(0, more ? 5 : undefined)
        .map((r) => render(r))
        .join('') + (more ? button('fold:' + id, '顯示其餘 ' + (rows.length - 5) + ' 個', 'more', '', false) : '')
    )
  }
  function row(r: Target & { title: string }, pic: string, color: string, value = '', detail = '', agent = false) {
    const l = agent && pick(r as Target & { state?: string })
    return button(
      open(r),
      icon(pic, 'c-' + color) +
        title(r.title) +
        '<span class="v ' +
        (color === 'wait' || color === 'fail' ? 'c-' + color : '') +
        '">' +
        esc(value) +
        '</span>' +
        (detail ? '<span class="d">' + esc(detail) + '</span>' : '') +
        (t && l ? track(t, l, true) : agent && t !== undefined ? '<div class="strip blank"></div>' : ''),
      'row',
    )
  }
  function item(a: Agent | Background, full = false): string {
    if (a.state === 'background') {
      const n =
        a.kind === '網站' && a.count > 1
          ? ' +' + (a.count - 1)
          : a.kind === '容器' || a.count > 1
            ? ' ' + a.count
            : ''
      return row(
        a,
        a.kind === '網站' ? 'globe' : a.kind === '容器' ? 'pkg' : 'terminal',
        'mu',
        (a.port ? ':' + a.port : a.kind) + n + ' · ' + duration(a.startedAt),
      )
    }
    const interrupted = a.dispatchState === 'interrupted',
      done = a.dispatchState === 'done'
    const long =
      (a.state === 'working' || a.dispatchState === 'working') &&
      a.stateStartedAt != null &&
      Date.now() - a.stateStartedAt > 7200000
    const warning = long ? '回合超過 2 小時沒結束' + (bg.has(a.workspaceId) ? '，工作區還有背景程式' : '') : ''
    const detail = [full ? a.detail : (a.description ?? (a.state === 'waiting' ? a.detail : '')), warning]
      .filter(Boolean)
      .join(' · ')
    return row(
      a,
      interrupted
        ? 'x'
        : done || a.state === 'unread'
          ? 'check'
          : a.dispatchState
            ? 'send'
            : a.state === 'working'
              ? 'bot'
              : 'clock',
      interrupted ? 'fail' : done ? 'done' : long ? 'wait' : colors[a.state],
      interrupted ? '中斷' : duration(a.stateStartedAt),
      detail,
      true,
    )
  }
  const f = ui.focus
  let html = f
    ? '<div class="bar2">只看：' +
      headings[f] +
      '<span class="meta"></span>' +
      button('back', '回到總覽', 'more') +
      '</div>'
    : count('interrupted')
      ? note(count('interrupted') + ' 個派工中斷了', 'fail')
      : ''
  if (b.partial) html += note('部分狀態未取得，計數可能不完整。')
  if (b.backgroundUnavailable && (!f || f === 'background')) html += note('無法讀取背景程式')
  if (t === null) html += note('暫時讀不到時間線')
  const sections = states
    .map((s) => {
      if (f && s !== f) return ''
      const rows: (Agent | Background)[] =
        s === 'background' ? b.background : b.agents.filter((a) => a.state === s)
      if (!rows.length) return ''
      return (
        (f
          ? ''
          : '<div class="sh"><span class="dot c-' +
            colors[s] +
            '" style="background:currentColor"></span><span>' +
            headings[s] +
            '</span><span>' +
            rows.length +
            '</span></div>') +
        page(s, rows, (r) => {
          const children =
            f === 'working' && r.state !== 'background'
              ? page(
                  'children:' + r.id,
                  dispatched.filter((c) => c.parentId === r.id && c.dispatchState === 'working'),
                  (c) => item(c, true),
                )
              : ''
          return item(r) + (children ? '<div class="indent">' + children + '</div>' : '')
        })
      )
    })
    .join('')
  if (f)
    return (
      html + (sections || (b.partial || (f === 'background' && b.backgroundUnavailable) ? '' : message(empty[f])))
    )
  html +=
    sections ||
    (b.agents.length
      ? message('目前沒有需要查看的動態')
      : b.partial || b.backgroundUnavailable
        ? ''
        : message('目前沒有 Agent 或背景程式'))
  const description = Object.entries({ working: '工作中', done: '完成', interrupted: '中斷' })
    .filter(([k]) => count(k))
    .map(([k, l]) => count(k) + ' ' + l)
    .join(' · ')
  html += '<div class="first"></div>'
  if (dispatched.length)
    html += ui.fold('dispatch', '派工', description, () => {
      const groups = new Map<number | undefined, Agent[]>()
      for (const a of dispatched) groups.set(a.parentId, [...(groups.get(a.parentId) ?? []), a])
      let last: number | undefined,
        first = true
      return page('dispatchMore', [...groups.values()].flat(), (a) => {
        const parent = b.agents.find((p) => p.id === a.parentId)
        const h = first || last !== a.parentId ? note(parent ? parent.title + ' 派出' : '派工') : ''
        first = false
        last = a.parentId
        return h + item(a, true)
      })
    })
  if (idle.length) html += ui.fold('idle', '閒置', idle.length, () => page('idleMore', idle, item))
  const failures = prs?.rows.filter((r) => r.failing).length
  html += prs?.rows.length
    ? ui.fold('prs', 'PR', failures ? failures + ' 個檢查失敗' : prs.rows.length + ' 待審', () =>
        page('prMore', prs.rows, (p) =>
          row(p, p.failing ? 'x' : 'branch', p.failing ? 'fail' : 'mu', '', p.detail),
        ),
      )
    : note(prs === undefined ? 'PR 讀取中…' : !prs ? '無法取得 PR 狀態' : prs.truncated ? '' : '沒有待處理的 PR')
  if (prs?.truncated) html += note('PR 清單不完整')
  return (
    html +
    ui.fold('spaces', '工作區', b.spaces.length, () => page('spaceMore', b.spaces, (r) => row(r, 'folder', 'mu')))
  )
}
