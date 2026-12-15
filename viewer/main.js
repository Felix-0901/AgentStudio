import { createScene } from './scenes/studio/index.js'
import { valid } from './snapshot.js'

const query = new URLSearchParams(location.search)
document.body.classList.toggle('transparent', query.get('bg') === 'transparent')
const hud = query.get('hud') !== '0'
document.querySelector('aside').hidden = !hud
const numbers = document.querySelectorAll('b')
const connecting = document.querySelector('output')
const scene = createScene(document.querySelector('canvas'), { hud })
window.addEventListener('resize', scene.resize)

function publish(snapshot) {
  if (!valid(snapshot)) throw new Error()
  ;['working', 'waiting', 'done', 'failed'].forEach((key, i) => {
    numbers[i].textContent = snapshot.counts[key]
  })
  scene.update(snapshot)
  connecting.hidden = true
}

async function connect() {
  let stream
  function retry() {
    stream?.close()
    connecting.hidden = false
    setTimeout(connect, 3000)
  }
  try {
    const response = await fetch('/api/snapshot', { cache: 'no-store', signal: AbortSignal.timeout(10000) })
    if (!response.ok) throw new Error()
    publish(await response.json())
    stream = new EventSource('/api/events')
    stream.onerror = retry
    stream.addEventListener('snapshot', (event) => {
      try {
        publish(JSON.parse(event.data))
      } catch {
        retry()
      }
    })
  } catch {
    retry()
  }
}

async function demo() {
  const snapshot = await (await fetch('./fixtures/demo-snapshot.json')).json()
  const offset = Date.now() - snapshot.generatedAt
  for (const agent of snapshot.agents) {
    agent.stateSince += offset
    agent.firstSeenAt += offset
  }
  const steps = ['working', 'waiting', 'working', 'failed', 'working', 'done', 'released', null]
  let step = 0
  publish({ ...snapshot, generatedAt: Date.now() })
  setInterval(() => {
    const now = Date.now()
    const state = steps[step++ % steps.length]
    const agents = snapshot.agents
    if (!state) agents.pop()
    else if (step % steps.length === 1)
      agents.push({ ...agents[1], id: 'a10', state, firstSeenAt: now, stateSince: now })
    else Object.assign(agents.at(-1), { state, stateSince: now })
    snapshot.generatedAt = now
    for (const key of Object.keys(snapshot.counts))
      snapshot.counts[key] = agents.filter((a) => a.state === key).length
    publish(snapshot)
  }, 6500)
}
if (query.get('demo') === '1')
  demo().catch(() => {
    connecting.hidden = false
  })
else connect()
