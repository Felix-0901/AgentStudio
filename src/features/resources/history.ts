import type { Machine, Reading } from './protocol'

type Minute = { at: number; cpu: number | null; memory: number | null }

function graph(points: Minute[], current: number, key: 'cpu' | 'memory') {
  const cells = Array<string>(30).fill('·')
  for (const point of points) {
    const value = point[key]
    if (value !== null) cells[29 + point.at - current] = '▁▂▃▄▅▆▇█'[Math.min(7, Math.floor(value * 0.08))]
  }
  return cells.join('')
}

// Store one peak per calendar minute. Gaps stay blank, including time spent asleep.
export class History {
  private minutes = new Map<string, Minute[]>()

  update(key: string, reading: Reading, now = Date.now()): Machine {
    const at = Math.floor(now / 60000)
    const points = (this.minutes.get(key) ?? []).filter(p => p.at > at - 30 && p.at <= at)
    let point = points.at(-1)
    if (!point || point.at !== at) {
      point = { at, cpu: null, memory: null }
      points.push(point)
    }
    if (reading.cpu !== null) point.cpu = Math.max(point.cpu ?? 0, reading.cpu)
    if (reading.total && reading.used !== null) point.memory = Math.max(point.memory ?? 0, reading.used / reading.total * 100)
    this.minutes.set(key, points)
    return { ...reading, cpuTrend: graph(points, at, 'cpu'), memoryTrend: graph(points, at, 'memory') }
  }

  retain(keys: Set<string>) {
    for (const key of this.minutes.keys()) if (!keys.has(key)) this.minutes.delete(key)
  }
}
