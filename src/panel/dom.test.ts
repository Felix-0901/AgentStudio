import { assert, test } from 'orca/testing'
import { bind, redraw, whenReady } from './dom'

test('等待 body，代理巢狀圖示、專案和未使用篩選，隱藏時暫停', () => {
  const doc = Object.assign(new EventTarget(), { hidden: false, body: null })
  const win = new EventTarget() as Window
  const root = Object.assign(new EventTarget(), { ownerDocument: doc }) as unknown as HTMLElement
  const log: (string | boolean)[] = []
  whenReady(doc as unknown as Document, () =>
    bind(root, win, {
      async act(s) {
        log.push(s)
      },
      show(v) {
        log.push(v)
      },
    }),
  )
  win.dispatchEvent(new Event('pagehide'))
  assert.deepEqual(log, [])
  doc.dispatchEvent(new Event('DOMContentLoaded'))
  doc.dispatchEvent(new Event('DOMContentLoaded'))
  Object.assign(root, {
    closest: () => ({ dataset: { action: 'fold:filters' } }),
    matches: (s: string) => s === 'select',
    value: 'A:B',
  })
  root.dispatchEvent(new Event('click'))
  root.dispatchEvent(new Event('change'))
  Object.assign(root, { matches: (s: string) => s === 'input[type=checkbox]' })
  root.dispatchEvent(new Event('change'))
  doc.hidden = true
  doc.dispatchEvent(new Event('visibilitychange'))
  doc.hidden = false
  doc.dispatchEvent(new Event('visibilitychange'))
  win.dispatchEvent(new Event('pagehide'))
  assert.deepEqual(log, ['fold:filters', 'project:A:B', 'unused', false, true, false])
})
test('重畫後回到計數按鈕或原專案選單，保留捲動', () => {
  const log: unknown[] = []
  const element = (name: string) => ({
    dataset: { action: name },
    matches: (s: string) => s === 'input,select',
    tagName: 'SELECT',
    focus: (options: unknown) => log.push([name, options]),
  })
  const arrow = element('fold:journal:a'),
    count = element('counts:journal:a'),
    select = element('')
  const doc = { activeElement: count }
  const root = {
    ownerDocument: doc,
    querySelectorAll: () => [arrow, count],
    querySelector: (s: string) => (s === 'SELECT' ? select : arrow),
  } as unknown as HTMLElement
  const win = { scrollY: 123, scrollTo: (x: number, y: number) => log.push([x, y]) } as unknown as Window
  redraw(root, 'new', win)
  doc.activeElement = select
  redraw(root, 'next', win)
  assert.deepEqual(log, [
    ['counts:journal:a', { preventScroll: true }],
    [0, 123],
    ['', { preventScroll: true }],
    [0, 123],
  ])
})
