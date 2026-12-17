import type { Target } from '../features/overview/protocol'
import type { Kind } from '../features/skills/protocol'
import type { TimelineRange } from '../features/timeline/protocol'
import type { JournalRange } from '../features/journal/protocol'

// Hand-drawn on a 20-unit grid.
const paths: Record<string, string> = {
  bell: 'M3 14Q5 12 5 8A5 5 0 0 1 15 8Q15 12 17 14ZM8 17Q10 19 12 17',
  check: 'M3 10L8 15 17 5',
  bot: 'M3 7H17V17H3ZM10 7V3H8M7 11V13M13 11V13',
  pulse: 'M1 10H5L8 3 12 17 15 10H19',
  clock: 'M18 10A8 8 0 1 1 2 10A8 8 0 1 1 18 10M10 5V10L14 12',
  layers: 'M2 6L10 2 18 6 10 10ZM2 10L10 14 18 10M2 14L10 18 18 14',
  timeline: 'M2 5H10M2 10H18M2 15H7M13 5a2 2 0 1 0 4 0a2 2 0 1 0 -4 0M10 15a2 2 0 1 0 4 0a2 2 0 1 0 -4 0',
  gauge: 'M3 16A8 8 0 1 1 17 16M9 13L14 8',
  branch: 'M5 2V13M5 12Q15 12 15 7M3 15a2 2 0 1 0 4 0a2 2 0 1 0 -4 0M13 5a2 2 0 1 0 4 0a2 2 0 1 0 -4 0',
  zap: 'M12 1L3 11H9L8 19 17 8H11Z',
  book: 'M5 3H16V17H5Q2 17 4 14H16M4 14V4L5 3',
  pkg: 'M2 6L10 2 18 6V14L10 18 2 14ZM2 6L10 10 18 6M10 10V18M6 4L14 8',
  right: 'M7 4L13 10 7 16',
  down: 'M4 7L10 13 16 7',
  refresh: 'M17 8A7 7 0 1 0 16 14M17 3V8H12',
  globe: 'M18 10A8 8 0 1 1 2 10A8 8 0 1 1 18 10M2 10H18M10 2Q3 10 10 18Q17 10 10 2',
  plug: 'M7 2V7M13 2V7M5 7H15V10Q10 19 5 10ZM10 15V18',
  edit: 'M3 17L4 13 14 3 17 6 7 16ZM12 5L15 8',
  up: 'M10 17V3M4 9L10 3 16 9',
  warning: 'M10 2L19 17H1ZM10 8V11M10 14V14.2',
  msg: 'M3 3H17V14H8L3 18Z',
  commit: 'M1 10H6M14 10H19M6 10a4 4 0 1 0 8 0a4 4 0 1 0 -8 0',
  filter: 'M2 4H18L12 10V17L8 15V10Z',
  send: 'M2 10H17M11 4L17 10 11 16',
  x: 'M5 5L15 15M5 15L15 5',
  terminal: 'M3 5L8 10 3 15M10 15H17',
  folder: 'M2 4H8L10 6H18V16H2Z',
  info: 'M10 9V15M10 5V5.3',
}
export const icon = (name: string, color = '') =>
  `<svg aria-hidden="true" class="${color}" viewBox="0 0 20 20"><path d="${paths[name]}"/></svg>`
export const esc = (s: string) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
export const title = (s: string) =>
  `<span class="t" title="${esc(s)}">${esc(s).replace(/ (\/ .*)$/, ' <em>$1</em>')}</span>`
export const button = (action: string, html: string, cls = '', label = '', selected?: boolean, disabled = false) =>
  `<button data-action="${esc(action)}" class="${cls}" ${label ? 'title="' + esc(label) + '" aria-label="' + esc(label) + '"' : ''} ${selected == null ? '' : (action.startsWith('fold:') || action.startsWith('counts:') ? 'aria-expanded="' : 'aria-pressed="') + selected + '"'} ${disabled ? 'disabled' : ''}>${html}</button>`
export const open = ({ workspaceId, terminalId }: Target) =>
  'open:' + JSON.stringify({ workspaceId, terminalId: terminalId ?? null })
export const refresh = button('refresh', icon('refresh'), 'ib', '重新整理')
export const bar = (left: string, meta: string, extra = '') =>
  `<div class="bar2">${left}<span class="meta" title="${esc(meta)}">${esc(meta)}</span>${extra}${refresh}</div>`
export const segment = (key: string, items: Record<string, string>, selected: string) =>
  '<div class="seg sm">' +
  Object.entries(items)
    .map(([id, label]) => button(key + ':' + id, label, id === selected ? 'on' : '', '', id === selected))
    .join('') +
  '</div>'
export const note = (s: string, tone = '') => (s ? `<div class="note ${tone}">${esc(s)}</div>` : '')
export const message = (s: string, tone = '') => `<div role="status" class="message ${tone}">${esc(s)}</div>`
export const duration = (at?: number) => {
  if (at == null) return '—'
  const m = Math.max(0, Math.floor((Date.now() - at) / 60000))
  return m < 1
    ? '不到 1 分'
    : m < 60
      ? m + ' 分'
      : m < 1440
        ? Math.floor(m / 60) + ' 小時'
        : Math.floor(m / 1440) + ' 天'
}
export const time = (n: number) => new Date(n).toTimeString().slice(0, 5)
export const meter = (v: number, cls = 'mb', tone = 'wk') =>
  `<span class="${cls}"><i class="${tone}" style="width:${Math.min(100, Math.max(0, Number(v)))}%"></i></span>`
export const states = ['waiting', 'unread', 'working', 'background'] as const
export type Focus = (typeof states)[number]
export class UI {
  focus?: Focus
  timeline: TimelineRange = '2h'
  journal: JournalRange = 'today'
  days = 30
  project = ''
  kind?: Kind
  unused = false
  category = ''
  expanded = new Set<string>()
  limits = new Map<string, number>()
  toggle(key: string) {
    if (!this.expanded.delete(key)) this.expanded.add(key)
  }
  fold(key: string, label: string, count: string | number, content: () => string) {
    const show = this.expanded.has(key)
    return (
      button(
        'fold:' + key,
        icon(show ? 'down' : 'right', 's12') +
          '<span>' +
          esc(label) +
          '</span><span class="v">' +
          esc(String(count)) +
          '</span>',
        'fold',
        label + ' ' + count,
        show,
      ) + (show ? content() : '')
    )
  }
}
