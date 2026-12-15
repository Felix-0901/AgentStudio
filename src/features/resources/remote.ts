// MIT · mswdev/orca-fleet-monitor @ eff8516be9966ece9137d490ba31e1e1da66e6da
import type { Reading } from './protocol'

type Host = { availableMemorySource?: string; totalMemory?: number; usedMemory?: number; availableMemory?: number; freeMemory?: number; cpuCoreCount?: number; loadAverage1m?: number }
type Envelope = { ok: boolean; result?: { environments?: { id: string; name?: string; runtimeId?: string }[]; host?: Host }; meta?: { runtimeId?: string } }

export function basic(name: string, host?: Host): Reading {
  const total = host?.totalMemory
  const free = host?.availableMemory ?? host?.freeMemory
  const used = host?.usedMemory ?? (total && free != null ? total - free : null)
  const load = host?.availableMemorySource === 'free-memory' && host.loadAverage1m === 0 ? null : host?.loadAverage1m
  const cores = host?.cpuCoreCount
  return {
    name, level: 'basic',
    total: total && total > 0 ? total : null,
    used: total && used != null && used >= 0 && used <= total ? used : null,
    cpu: cores && cores > 0 && load != null && load >= 0 ? Math.min(100, 100 * load / cores) : null
  }
}

export class RemoteReader {
  private localId?: string
  private nextDiscovery = 0
  private servers = new Map<string, string>()
  private call: (args: string[]) => Promise<Envelope | null>

  constructor(run: (args: string[]) => Promise<string>) {
    this.call = async args => {
      try {
        const data: Envelope = JSON.parse(await run(args))
        return data.ok ? data : null
      } catch {
        return null
      }
    }
  }

  async read(signal: AbortSignal) {
    const diagnostic = ['diagnostics', 'memory', '--json']
    if (Date.now() >= this.nextDiscovery) {
      const list = (await this.call(['environment', 'list', '--json']))?.result?.environments
      if (!Array.isArray(list)) throw new Error('無法列出配對主機')
      if (list.length && !this.localId && !signal.aborted) this.localId = (await this.call(diagnostic))?.meta?.runtimeId
      const seen = new Set([this.localId].filter(Boolean))
      this.servers.clear()
      for (const e of list) {
        if (!e || typeof e.id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(e.id)) continue
        if (e.runtimeId && seen.has(e.runtimeId)) continue
        if (e.runtimeId) seen.add(e.runtimeId)
        this.servers.set(e.id, typeof e.name === 'string' && e.name.trim() ? e.name.slice(0, 80) : e.id)
      }
      this.nextDiscovery = Date.now() + 60_000
    }
    const rows = new Map<string, Reading>()
    const queue = [...this.servers]
    const poll = async () => {
      while (!signal.aborted && queue.length) {
        const [id, name] = queue.shift()!
        const reply = await this.call([...diagnostic, '--environment', id])
        rows.set(id, basic(name, reply?.result?.host))
      }
    }
    await Promise.all([poll(), poll()])
    return rows
  }
}
