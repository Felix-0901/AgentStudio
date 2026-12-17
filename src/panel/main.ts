import { Panel } from './controller'
import { css } from './style'
import { bind, redraw, whenReady } from './dom'
whenReady(document, () => {
  const style = document.createElement('style')
  style.textContent = css
  document.head.append(style)
  const root = document.createElement('main')
  root.className = 'm'
  document.body.append(root)
  let last = ''
  function draw() {
    const html = panel.html()
    if (html === last) return
    last = html
    redraw(root, html, window)
  }
  const panel = new Panel(orca, draw)
  bind(root, window, panel)
  orca.plugin.on('core.featuresChanged', (f) => panel.apply(f))
  orca.plugin.on('overview.summaryChanged', (s) => panel.updateSummary(s))
  for (const id of ['overview', 'timeline', 'resources', 'journal'] as const)
    orca.plugin.on(`${id}.changed` as const, () => panel.changed(id))
  draw()
  void panel.start(!document.hidden)
})
