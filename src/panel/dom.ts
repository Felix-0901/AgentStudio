import type { Panel } from './controller'

export function whenReady(doc: Document, mount: () => void) {
  if (doc.body) mount()
  else doc.addEventListener('DOMContentLoaded', mount, { once: true })
}

export function redraw(root: HTMLElement, html: string, win: Window) {
  const el = root.ownerDocument.activeElement as HTMLElement | null
  const action = el?.dataset.action
  const scroll = win.scrollY
  root.innerHTML = html
  if (el && (action || el.matches('input,select'))) {
    const target = action
      ? Array.from(root.querySelectorAll<HTMLElement>('[data-action]')).find(
          (node) => node.dataset.action === action,
        )
      : root.querySelector<HTMLElement>(el.tagName)
    const fallback = root.querySelector<HTMLElement>('.tabs .on')
    ;(target && !target.matches(':disabled') ? target : fallback)?.focus({ preventScroll: true })
  }
  win.scrollTo(0, scroll)
}

export function bind(root: HTMLElement, win: Window, panel: Pick<Panel, 'act' | 'show'>) {
  const doc = root.ownerDocument
  root.addEventListener('click', (event) => {
    const action = (event.target as Element).closest('button')?.dataset.action
    if (action) void panel.act(action)
  })
  root.addEventListener('change', (event) => {
    const el = event.target as HTMLInputElement
    if (el.matches('select')) void panel.act('project:' + el.value)
    else if (el.matches('input[type=checkbox]')) void panel.act('unused')
  })
  doc.addEventListener('visibilitychange', () => panel.show(!doc.hidden))
  win.addEventListener('pagehide', () => panel.show(false))
}
