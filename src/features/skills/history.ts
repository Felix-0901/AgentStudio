// Adapted from brodesigns/orca-skill-usage @ 1594dd4de82d9756bdf09886406d0299a19ce433 (MIT, licenses/skill-usage.txt)
import { open } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { flags, inventory, names } from './inventory.ts'
import type { AI, Filter, Item, Kind, Snapshot } from './protocol'

const DAY = 86400000
const CHUNK = 1024 * 1024

// Keep only a fingerprint when deduplicating calls copied into resumed sessions.
function fingerprint(raw: unknown) {
  if (typeof raw !== 'string' || !raw) return ''
  let value = 0x811c9dc5
  for (const c of raw.slice(-128)) value = Math.imul(value ^ c.charCodeAt(0), 0x01000193)
  return value.toString(36)
}
type Hit = { item: number; project: string; time: number; id: string }
type Entry = {
  ino: number
  size: number
  mtime: number
  offset: number
  project: string
  hits: Hit[]
  skipping: boolean
  partial: boolean
}
type Source = { path: string; ai: AI; project: string }

// Yield even at directory boundaries so sparse trees share the time budget.
async function* files(home: string, roots: Map<string, string>): AsyncGenerator<Source | null> {
  const labels = new Map([...roots].map(([path, label]) => [path.replace(/[^a-zA-Z0-9]/g, '-'), label]))
  const claude = join(home, '.claude/projects')
  for (const dir of await names(claude)) {
    yield null
    const project = labels.get(dir) ?? ''
    for (const name of await names(join(claude, dir))) {
      const path = join(claude, dir, name)
      if (name.endsWith('.jsonl')) yield { path, ai: 'Claude', project }
      else if (!name.includes('.')) {
        yield null
        for (const file of await names(join(path, 'subagents'))) {
          if (file.endsWith('.jsonl')) yield { path: join(path, 'subagents', file), ai: 'Claude', project }
        }
      }
    }
  }
  const codex = join(home, '.codex/sessions')
  for (const year of await names(codex)) {
    yield null
    for (const month of await names(join(codex, year))) {
      yield null
      for (const day of await names(join(codex, year, month))) {
        yield null
        const path = join(codex, year, month, day)
        for (const file of await names(path)) {
          if (file.endsWith('.jsonl')) yield { path: join(path, file), ai: 'Codex', project: '' }
        }
      }
    }
  }
}

function parse(line: string, source: Source, entry: Entry, lookup: Map<string, number>, roots: Map<string, string>) {
  if (!/tool_use|<command-name>|session_meta|turn_context|function_call|custom_tool_call|local_shell_call/.test(line))
    return
  try {
    const data = JSON.parse(line)
    const codex = source.ai === 'Codex'
    const p = data.payload
    const cwd = codex ? ['session_meta', 'turn_context'].includes(data.type) && p?.cwd : data.cwd
    if (!source.project && typeof cwd === 'string' && cwd.startsWith('/')) {
      const root = [...roots.keys()].find((path) => cwd === path || cwd.startsWith(path + '/'))
      entry.project = root ? roots.get(root)! : basename(cwd).slice(0, 100)
    }
    const time = Date.parse(data.timestamp)
    if (!Number.isFinite(time)) return
    const project = entry.project
    // Only resolve against installed names. No free-form tool input enters the cache.
    function record(kind: Kind, name: unknown, id?: unknown) {
      if (typeof name !== 'string') return
      for (const ai of [source.ai, '共用']) {
        for (const scope of [project, '']) {
          const item = lookup.get(JSON.stringify([ai, kind, name, scope]))
          if (item === undefined) continue
          entry.hits.push({ item, time, project, id: fingerprint(id) })
          return
        }
      }
    }
    if (!codex && data.type === 'user') {
      const content = data.message?.content
      const text = Array.isArray(content) ? content[0]?.text : content
      if (typeof text === 'string')
        record('skill', /^\s*<command-name>\/?([^<\s]+)<\/command-name>/.exec(text)?.[1], data.uuid)
      return
    }
    const parts = codex ? [p] : data.message?.content
    if (data.type !== (codex ? 'response_item' : 'assistant') || !Array.isArray(parts)) return
    for (const part of parts) {
      if (
        codex
          ? !['function_call', 'custom_tool_call', 'local_shell_call'].includes(part?.type)
          : part?.type !== 'tool_use'
      )
        continue
      const tool = String(part.name ?? '')
      const id = part.call_id ?? part.id
      if (tool.startsWith('mcp__')) record('mcp', tool.split('__')[1], id)
      else if (codex && part.name !== 'spawn_agent') {
        const command = JSON.stringify(part.arguments ?? part.input ?? part.action ?? '').slice(0, 8000)
        for (const match of command.matchAll(/skills\/(?:\.system\/)?([\w.-]+)\/SKILL\.md/g))
          record('skill', match[1], id)
      } else {
        const args = codex ? JSON.parse(part.arguments) : part.input
        if (tool === 'Skill') record('skill', args?.skill ?? args?.name, id)
        if (['Task', 'Agent', 'spawn_agent'].includes(tool))
          record('agent', args?.subagent_type ?? args?.agent_type, id)
      }
    }
  } catch {
    /* Ignore malformed records without logging their contents. */
  }
}

export class Scanner {
  private cache = new Map<string, Entry>()
  private items: Item[] = []
  private lookup = new Map<string, number>()
  private iterator?: AsyncGenerator<Source | null>
  private current?: Source
  private visited = new Set<string>()
  private partial = false
  private rootKey = ''
  private roots = new Map<string, string>()
  bytesRead = 0

  async snapshot(home: string, paths: string[], filter: Filter, signal: AbortSignal): Promise<Snapshot> {
    this.bytesRead = 0
    if (!this.iterator) {
      const unique = [...new Set(paths)]
        .filter((p) => p.startsWith('/') && p !== home)
        .sort((a, b) => b.length - a.length)
      const labels = new Set<string>()
      this.roots.clear()
      for (const path of unique.slice(0, 200)) {
        const base = basename(path) || '根目錄'
        let label = base
        for (let n = 2; labels.has(label); n++) label = base + ' (' + n + ')'
        labels.add(label)
        this.roots.set(path, label)
      }
      const result = await inventory(home, this.roots, signal)
      signal.throwIfAborted()
      this.partial = result.partial || unique.length > 200
      const rootKey = JSON.stringify([...this.roots])
      if (rootKey !== this.rootKey) this.cache.clear()
      this.rootKey = rootKey
      if (JSON.stringify(result.items) !== JSON.stringify(this.items)) this.cache.clear()
      this.items = result.items
      this.lookup.clear()
      this.items.forEach(({ ai, kind, name, project }, i) =>
        this.lookup.set(JSON.stringify([ai, kind, name, project]), i)
      )
      this.visited.clear()
      this.iterator = files(home, this.roots)
    }
    const deadline = Date.now() + 850
    while (Date.now() < deadline && this.bytesRead < 48 * CHUNK) {
      signal.throwIfAborted()
      if (!this.current) {
        const next = await this.iterator.next()
        if (next.done) {
          for (const path of this.cache.keys()) if (!this.visited.has(path)) this.cache.delete(path)
          this.iterator = undefined
          break
        }
        if (!next.value) continue
        this.current = next.value
      }
      const source = this.current
      try {
        if (await this.chunk(source, signal)) this.current = undefined
      } catch {
        signal.throwIfAborted()
        this.partial = true
        this.current = undefined
      }
    }
    signal.throwIfAborted()
    return this.summarize(filter, Date.now())
  }

  private async chunk(source: Source, signal: AbortSignal) {
    const { path } = source
    const file = await open(path, flags)
    try {
      const info = await file.stat()
      const { size, mtimeMs: mtime, ino } = info
      // Check regular files on the opened descriptor.
      if (!info.isFile() || mtime < Date.now() - 90 * DAY) return true
      this.visited.add(path)
      let entry = this.cache.get(path)
      if (!entry || entry.ino !== ino || size < entry.size || (size === entry.size && mtime !== entry.mtime)) {
        entry = { size, mtime, ino, offset: 0, project: source.project, hits: [], skipping: false, partial: false }
        this.cache.set(path, entry)
      }
      if (entry.offset >= size) return true
      signal.throwIfAborted()
      const bytes = new Uint8Array(Math.min(CHUNK, size - entry.offset))
      const { bytesRead } = await file.read(bytes, 0, bytes.length, entry.offset)
      signal.throwIfAborted()
      this.bytesRead += bytesRead
      if (!bytesRead) throw Error()
      const start = entry.offset
      const decoder = new TextDecoder()
      let pos = 0
      for (let end = bytes.indexOf(10); end >= 0 && end < bytesRead; end = bytes.indexOf(10, pos)) {
        if (!entry.skipping) parse(decoder.decode(bytes.subarray(pos, end)), source, entry, this.lookup, this.roots)
        entry.skipping = false
        pos = end + 1
      }
      entry.offset += pos
      entry.size = size
      entry.mtime = mtime
      if (!pos && bytesRead === CHUNK) {
        entry.skipping = entry.partial = true
        entry.offset += bytesRead
      }
      // An unfinished final JSONL line is retried when the file grows.
      return start + bytesRead >= size
    } finally {
      await file.close()
    }
  }

  private summarize(filter: Filter, now: number): Snapshot {
    const rows = this.items.map((item) => ({ ...item, count: 0, last: 0, projects: [] as string[] }))
    const projects = new Set(this.roots.values())
    const seen = new Set<string>()
    let partial = this.partial
    const cutoff = now - ([7, 30, 90].includes(filter.days) ? filter.days : 30) * DAY
    function add(index: number, hit: Hit) {
      const row = rows[index]
      row.count++
      row.last = Math.max(row.last, hit.time)
      if (hit.project && !row.projects.includes(hit.project)) row.projects.push(hit.project)
    }
    for (const file of this.cache.values()) {
      partial ||= file.partial
      for (const hit of file.hits) {
        if (hit.time < cutoff || hit.time > now) continue
        if (hit.project) projects.add(hit.project)
        if (filter.project && filter.project !== hit.project) continue
        const key = hit.item + '/' + hit.id
        if (hit.id && seen.has(key)) continue
        if (hit.id) seen.add(key)
        add(hit.item, hit)
        const item = this.items[hit.item]
        if (item.name.includes(':')) {
          const plugin = this.lookup.get(JSON.stringify([item.ai, 'plugin', item.name.split(':')[0], item.project]))
          if (plugin !== undefined) add(plugin, hit)
        }
      }
    }
    return {
      rows: rows.filter((r) => !filter.project || !r.project || r.project === filter.project),
      projects: [...projects].sort(),
      pending: !!this.iterator,
      partial
    }
  }
}
