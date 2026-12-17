import type { OrcaFrameApi } from 'orca/frame'
import type { EnabledFeatures, OverviewSummary } from '../core/protocol'
import type { PullList } from '../features/overview/protocol'
import { overview, colors, headings } from '../features/overview/view'
import { timeline, timelineBar } from '../features/timeline/view'
import { resources } from '../features/resources/view'
import { cleanup } from '../features/cleanup/view'
import { skills } from '../features/skills/view'
import { journal, journalBar } from '../features/journal/view'
import { bar, icon, button, states, message, note, refresh, UI, type Focus } from './ui'

const tabs = {
  overview: ['layers', '總覽'],
  timeline: ['timeline', '時間線'],
  resources: ['gauge', '資源'],
  cleanup: ['branch', '收尾'],
  skills: ['zap', 'Skill'],
  journal: ['book', '日誌'],
}
type Tab = keyof typeof tabs
const key = 'ui.selectedTab'
const order = Object.keys(tabs) as Tab[]
const repeat = (fn: () => void, ms: number) => {
  const id = setInterval(fn, ms)
  return () => clearInterval(id)
}
const periods: Partial<Record<Tab, number>> = {
  overview: 15000,
  resources: 30000,
  timeline: 30000,
  journal: 60000,
}
export class Panel {
  ui = new UI()
  enabled: Partial<EnabledFeatures> = {}
  preferred = 'overview'
  active?: Tab
  summary?: OverviewSummary
  visible = false
  private version = 0
  private summaryVersion = 0
  private featureVersion = 0
  private requestId = ''
  private prs?: PullList | null
  private body = () => message('載入中…')
  private error = ''
  private next?: ReturnType<typeof setTimeout>
  private change?: ReturnType<typeof setTimeout>
  private dirty = new Set<Tab>()
  private loading = false
  private again = false
  private stopTimers: Array<() => void> = []
  private projects: string[] = []
  constructor(
    private api: Pick<OrcaFrameApi, 'storage' | 'plugin' | 'settings'>,
    private draw: () => void,
    private every = repeat,
  ) {}
  async start(visible: boolean) {
    this.visible = visible
    const version = this.featureVersion
    const [preferred, features] = await Promise.all([
      this.api.storage.get(key).catch(() => null),
      this.api.plugin
        .request('core.features')
        .catch(async () => {
          const settings = await this.api.settings.get()
          return Object.fromEntries(
            order.map((id) => [
              id,
              settings['features.' + id] === true ||
                (!['timeline', 'journal'].includes(id) && settings['features.' + id] !== false),
            ]),
          )
        })
        .catch(() => null),
    ])
    if (version !== this.featureVersion) return
    if (typeof preferred === 'string') this.preferred = preferred
    if (!features) {
      this.body = () => message('無法讀取分頁設定', 'fail') + refresh
      this.draw()
      return
    }
    this.apply(features)
  }
  apply(features: Partial<EnabledFeatures>) {
    this.featureVersion++
    this.enabled = features
    this.summaryVersion++
    if (!features.overview) {
      this.summary = undefined
      this.ui.focus = undefined
    }
    const next = order.find((id) => features[id] && id === this.preferred) ?? order.find((id) => features[id])
    if (next !== this.active) this.ui.focus = undefined
    this.active = next
    this.show(this.visible)
  }
  show(visible: boolean) {
    this.visible = visible
    this.version++
    this.summaryVersion++
    this.loading = false
    this.again = false
    this.dirty.clear()
    clearTimeout(this.change)
    this.change = undefined
    clearTimeout(this.next)
    this.pause()
    for (const stop of this.stopTimers.splice(0)) stop()
    if (!visible) return
    this.error = ''
    this.body = () => this.status()
    this.draw()
    // Anchor each interval to activation, including the first tick after async settings resolve.
    if (this.enabled.overview) {
      void this.readSummary()
      this.stopTimers.push(this.every(() => void this.readSummary(), 15000))
    }
    if (this.active) {
      const period = periods[this.active]
      if (period) this.stopTimers.push(this.every(() => void this.load(false), period))
      void this.load()
    }
  }
  private pause() {
    if (this.requestId) void this.api.plugin.request('skills.pause', { requestId: this.requestId }).catch(() => {})
    this.requestId = ''
  }
  private status(error = false) {
    const tab = this.active,
      u = this.ui
    if (!tab) return message('所有分頁都已在設定中關閉。')
    const hint = error
      ? message('暫時無法讀取' + tabs[tab][1] + '，請重試。', 'fail')
      : message(tab === 'skills' ? '正在整理本機紀錄…' : '載入中…')
    switch (tab) {
      case 'skills':
        return skills(u, { projects: this.projects, rows: [], pending: true, partial: false }, hint)
      case 'timeline':
        return timelineBar(u) + hint
      case 'journal':
        return journalBar(u) + hint
      case 'cleanup':
        return cleanup(u, null) + hint
      case 'resources':
        return bar('', '') + hint
      case 'overview':
        return (
          (u.focus
            ? '<div class="bar2">只看：' +
              headings[u.focus] +
              '<span class="meta"></span>' +
              button('back', '回到總覽', 'more') +
              '</div>'
            : '') + hint
        )
    }
  }
  private async readSummary() {
    const id = ++this.summaryVersion
    const summary = await this.api.plugin.request('overview.summary').catch(() => undefined)
    if (id === this.summaryVersion && this.enabled.overview) {
      this.summary = summary
      this.draw()
    }
  }
  updateSummary(summary: OverviewSummary) {
    if (this.enabled.overview) {
      this.summaryVersion++
      this.summary = summary
      this.draw()
    }
  }
  changed(id: Tab) {
    if (!this.visible || !this.enabled[id]) return
    this.dirty.add(id)
    if (this.change) return
    this.change = setTimeout(() => {
      this.change = undefined
      const tab = this.active
      const paired =
        (tab === 'overview' && this.dirty.has('timeline')) || (tab === 'timeline' && this.dirty.has('overview'))
      if (this.dirty.has('overview')) void this.readSummary()
      if (tab && (this.dirty.has(tab) || paired)) void this.load(false)
      this.dirty.clear()
    }, 180)
  }
  async load(full = true) {
    const tab = this.active
    if (!this.visible || !tab) return
    // Keep a slow remote snapshot visible even under a continuous event stream.
    if (!full && this.loading) {
      this.again = true
      return
    }
    this.loading = true
    this.again = false
    clearTimeout(this.next)
    this.pause()
    const rev = ++this.version,
      api = this.api.plugin,
      u = this.ui
    let render: () => string,
      delay = 0
    try {
      switch (tab) {
        case 'overview': {
          const [b, p, t] = await Promise.all([
            api.request('overview.board'),
            full || this.prs === undefined ? api.request('overview.prs').catch(() => null) : this.prs,
            this.enabled.timeline ? api.request('timeline.get', { range: '2h' }).catch(() => null) : undefined,
          ])
          if (rev !== this.version) return
          this.prs = p
          render = () => overview(u, b, p, t)
          break
        }
        case 'timeline': {
          const [t, b] = await Promise.all([
            api.request('timeline.get', { range: u.timeline }),
            this.enabled.overview ? api.request('overview.board').catch(() => null) : undefined,
          ])
          render = () => timeline(u, t, b)
          break
        }
        case 'journal': {
          const j = await api.request('journal.get', { range: u.journal })
          render = () => journal(u, j)
          break
        }
        case 'resources': {
          const [s, seconds] = await Promise.all([
            api.request('resources.snapshot'),
            this.api.settings.get('resources.sampleSeconds').catch(() => undefined),
          ])
          render = () => resources(u, s, typeof seconds === 'number' ? seconds : undefined)
          break
        }
        case 'cleanup': {
          const s = await api.request('cleanup.scan')
          render = () => cleanup(u, s)
          break
        }
        case 'skills': {
          const requestId = (this.requestId = Date.now().toString(36) + '/' + Math.random().toString(36).slice(2))
          const s = await api.request('skills.snapshot', { requestId, days: u.days, project: u.project })
          if (rev !== this.version) return
          if (!s.pending || s.projects.length) this.projects = s.projects
          delay = s.pending ? 1000 : 60000
          render = () => (s.pending ? this.status() : skills(u, s))
          break
        }
      }
    } catch {
      render = () => this.status(true)
      if (tab === 'skills') delay = 10000
    }
    if (rev !== this.version) return
    this.requestId = ''
    this.loading = false
    this.body = render
    this.draw()
    if (this.again) {
      void this.load(false)
      return
    }
    if (delay) this.next = setTimeout(() => void this.load(), delay)
  }
  html() {
    const u = this.ui
    const chips = states
      .map((s, i) => {
        const n = s === 'background' && this.summary?.backgroundUnavailable ? undefined : this.summary?.[s]
        return button(
          'focus:' + s,
          icon(['bell', 'check', 'bot', 'pulse'][i]) + (n ?? '—'),
          'chip c-' + colors[s] + (n ? '' : ' z'),
          headings[s] + ' ' + (n ?? '—'),
          u.focus === s,
        )
      })
      .join('')
    const nav = order
      .filter((id) => this.enabled[id])
      .map((id) => {
        const [pic, label] = tabs[id],
          on = this.active === id
        return button('tab:' + id, icon(pic) + (on ? label : ''), on ? 'on' : '', label, on)
      })
      .join('')
    return (
      '<div class="top"><b>Agent Studio</b>' +
      (this.active === 'overview' ? refresh : '') +
      '</div>' +
      (this.enabled.overview ? '<div class="chips">' + chips + '</div>' : '') +
      (nav ? '<div class="seg tabs">' + nav + '</div>' : '') +
      note(this.error, 'fail') +
      this.body()
    )
  }
  async act(action: string) {
    const [cmd, ...parts] = action.split(':'),
      v = parts.join(':'),
      u = this.ui
    if (cmd === 'open') {
      const { workspaceId, terminalId } = JSON.parse(v)
      const tab = this.active
      const ok = await (
        tab === 'overview'
          ? this.api.plugin.request('overview.open', { workspaceId, terminalId })
          : this.api.plugin.request(tab === 'cleanup' ? 'cleanup.open' : 'journal.open', { workspaceId })
      ).catch(() => false)
      if (tab === this.active) this.error = ok ? '' : '無法開啟工作區。'
    } else if (cmd === 'tab' || cmd === 'focus') {
      const tab = cmd === 'focus' ? 'overview' : (v as Tab)
      if (!this.enabled[tab]) return
      u.focus = cmd === 'focus' && u.focus !== v ? (v as Focus) : undefined
      this.preferred = tab
      void this.api.storage.set(key, tab).catch(() => {})
      if (this.active !== tab) {
        this.active = tab
        this.show(true)
        return
      }
    } else if (cmd === 'fold' || cmd === 'counts') u.toggle(v)
    else if (cmd === 'more') u.limits.set(v, (u.limits.get(v) ?? 25) + 25)
    else if (cmd === 'category') u.category = u.category === v ? '' : v
    else if (cmd === 'back') u.focus = undefined
    else {
      if (!this.active) return this.start(true)
      if (cmd === 'timeline') u.timeline = v as UI['timeline']
      if (cmd === 'journal') u.journal = v as UI['journal']
      if (cmd === 'days') u.days = Number(v)
      if (cmd === 'project') u.project = v
      if (cmd === 'reset') {
        u.days = 30
        u.project = ''
        u.kind = undefined
        u.unused = false
      }
      if (cmd === 'kind') u.kind = u.kind === v ? undefined : (v as UI['kind'])
      if (cmd === 'unused') u.unused = !u.unused
      if (this.active === 'skills') {
        u.limits.clear()
        for (const k of u.expanded) if (k.startsWith('detail:')) u.expanded.delete(k)
      }
      if (cmd !== 'kind' && cmd !== 'unused') {
        this.error = ''
        this.body = () => this.status()
        if (this.enabled.overview) void this.readSummary()
        void this.load()
      }
    }
    this.draw()
  }
}
