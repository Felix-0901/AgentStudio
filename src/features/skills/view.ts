import { inventoryOnly, type Snapshot, type Usage, type Kind } from './protocol'
import { bar, button, esc, icon, meter, note, message, title, segment, duration, type UI } from '../../panel/ui'
const types = { skill: '技能', mcp: 'MCP', agent: '子代理', plugin: '外掛' }
const icons = { skill: 'zap', mcp: 'plug', agent: 'bot', plugin: 'pkg' }
export function skills(ui: UI, s: Snapshot, status = message('正在整理本機紀錄…')) {
  const all = s.pending ? [] : s.rows
  if (!s.pending && ui.kind && !all.some((r) => r.kind === ui.kind)) ui.kind = undefined
  const rows = all.filter((r) => !ui.kind || ui.kind === r.kind)
  const tracked = rows.filter((r) => !inventoryOnly(r))
  const used = tracked
    .filter((r) => r.count)
    .sort((a, b) => b.count - a.count || (b.tokens ?? 0) - (a.tokens ?? 0))
  const missing = tracked.filter((r) => !r.count),
    inventory = rows.filter(inventoryOnly)
  const filtered = !!(ui.unused || ui.kind || ui.project || ui.days !== 30)
  const show = ui.expanded.has('filters')
  let html = bar(
    segment('days', { 7: '7 天', 30: '30 天', 90: '90 天' }, String(ui.days)),
    s.pending ? '' : used.reduce((n, r) => n + r.count, 0) + ' 次',
    button('fold:filters', icon('filter', filtered ? 'c-work' : ''), 'ib', '篩選', show),
  )
  const reset = button('reset', '取消篩選', 'more')
  if (show) {
    const options = [...new Set(['', ...s.projects, ui.project])]
      .map(
        (p) =>
          '<option value="' +
          esc(p) +
          '" ' +
          (p === ui.project ? 'selected' : '') +
          '>' +
          esc(p || '全部專案') +
          '</option>',
      )
      .join('')
    html +=
      '<div class="filters"><div class="ch"><select aria-label="專案">' +
      options +
      '</select><label><input type="checkbox" ' +
      (ui.unused ? 'checked' : '') +
      '>只看沒用過</label></div>'
    html +=
      '<div class="seg types">' +
      (Object.keys(types) as Kind[])
        .map((k) => {
          const items = all.filter((r) => r.kind === k),
            n = items.filter((r) => !inventoryOnly(r) && r.count).length
          return button(
            'kind:' + k,
            icon(icons[k], 's12') + (s.pending ? '—' : n + '/' + items.length),
            k === ui.kind ? 'on' : '',
            s.pending ? types[k] : types[k] + '：用過 ' + n + ' 個，共 ' + items.length + ' 個',
            k === ui.kind,
            !items.length,
          )
        })
        .join('') +
      '</div>'
    html += note('詞元為每次對話估算。') + (filtered ? reset : '') + '</div>'
  }
  if (s.pending) return html + status
  if (s.partial) html += note('部分資料未能讀取，沒用過的項目可能偏多。', 'wait')
  if (ui.unused ? !missing.length : !rows.length)
    return html + message(filtered ? '沒有符合條件的項目' : '尚無 Skill 項目') + (filtered && !show ? reset : '')
  function item(r: Usage) {
    const id = 'detail:' + JSON.stringify([r.ai, r.kind, r.name, r.project]),
      expanded = ui.expanded.has(id),
      inv = inventoryOnly(r)
    return (
      button(
        'fold:' + id,
        icon(icons[r.kind], 'c-mu') +
          title(r.name) +
          '<span class="v">' +
          (inv ? '—' : r.count) +
          '</span>' +
          meter(inv ? 0 : (100 * r.count) / (used[0]?.count || 1)),
        'mrow',
        '',
        expanded,
      ) +
      (expanded
        ? '<div class="indent">' +
          note(
            [
              r.ai,
              types[r.kind],
              r.project || '全域',
              r.tokens == null ? '詞元未知' : '約 ' + r.tokens + ' 詞元',
              r.last ? '最後使用 ' + duration(r.last) + '前' : inv ? '無法辨識使用次數' : '沒有使用紀錄',
              r.projects.length ? '使用專案 ' + r.projects.join('、') : '',
            ]
              .filter(Boolean)
              .join(' · '),
          ) +
          '</div>'
        : '')
    )
  }
  function group(key: string, label: string, list: Usage[]) {
    if (!list.length) return ''
    const limit = ui.limits.get(key) ?? 25
    const content = () =>
      list.slice(0, limit).map(item).join('') +
      (list.length > limit ? button('more:' + key, '顯示更多', 'more') : '') +
      (key === 'inventory' ? note('Gemini 與 Codex 外掛僅盤點。') : '')
    const estimate =
      key === 'unused' && list.every((r) => r.tokens != null)
        ? ' · 約 ' + list.reduce((n, r) => n + (r.tokens ?? 0), 0) + ' 詞元'
        : ''
    return ui.unused ? content() : ui.fold(key, label, list.length + estimate, content)
  }
  return (
    html +
    (ui.unused ? '' : used.slice(0, 5).map(item).join('') + group('used', '其他用過', used.slice(5))) +
    group('unused', '沒用過', missing) +
    (ui.unused ? '' : group('inventory', '只能盤點、無法計次', inventory))
  )
}
