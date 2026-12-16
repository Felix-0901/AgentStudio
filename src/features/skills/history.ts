// Adapted from brodesigns/orca-skill-usage @ 1594dd4de82d9756bdf09886406d0299a19ce433 (MIT, licenses/skill-usage.txt)
import { open } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { flags, inventory, names } from './inventory.ts'
import { inventoryOnly, type AI, type Filter, type Item, type Kind, type Snapshot } from './protocol.ts'

const DAY = 86400000
const CHUNK = 1024 * 1024

// Keep only a fingerprint when deduplicating calls copied into resumed sessions.
function fingerprint(raw: unknown) {
  if (typeof raw !== 'string' || !raw) return ''
  let value = 0x811c9dc5
  for (const c of raw.slice(-128)) value = Math.imul(value ^ c.charCodeAt(0), 0x01000193)
  return value.toString(36)
}
// A call keeps its source and original location, never a transient row index or display label.
type Hit = { kind: Kind; name: string; cwd: string; time: number; id: string }
type Entry = {
  ino: number
  size: number
  mtime: number
  offset: number
  source: Source
  cwd: string
  locations: Set<string>
  hits: Hit[]
  skipping: boolean
  partial: boolean
}
type Source = { path: string; ai: AI; slug: string }
const slugOf = (path: string) => path.replace(/[^a-zA-Z0-9]/g, '-')
const keyOf = (ai: AI, kind: Kind, name: string, scope: string) => JSON.stringify([ai, kind, name, scope])

// Inspect just the first chunk of an oversized line, never a continuation or embedded output text.
function possibleCall(prefix: string, ai: AI) {
  const types = [...prefix.matchAll(/"type"\s*:\s*"([\w-]+)"/g)].map((m) => m[1])
  if (ai === 'Claude') return types[0] === 'assistant' || (types[0] === 'user' && prefix.includes('<command-name>'))
  return (
    (types[0] === 'response_item' && ['function_call', 'custom_tool_call', 'local_shell_call'].includes(types[1])) ||
    (types[0] === 'event_msg' && types.includes('item_completed') && types.includes('McpToolCall'))
  )
}

// Yield even at directory boundaries so sparse trees share the time budget.
async function* files(home: string): AsyncGenerator<Source | null> {
  const claude = join(home, '.claude/projects')
  for (const dir of await names(claude)) {
    yield null
    for (const name of await names(join(claude, dir))) {
      const path = join(claude, dir, name)
      if (name.endsWith('.jsonl')) yield { path, ai: 'Claude', slug: dir }
      else if (!name.includes('.')) {
        yield null
        for (const file of await names(join(path, 'subagents'))) {
          if (file.endsWith('.jsonl')) yield { path: join(path, 'subagents', file), ai: 'Claude', slug: dir }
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
          if (file.endsWith('.jsonl')) yield { path: join(path, file), ai: 'Codex', slug: '' }
        }
      }
    }
  }
}

function parse(line: string, source: Source, entry: Entry, known: Set<string>) {
  if (
    !/tool_use|<command-name>|session_meta|turn_context|function_call|custom_tool_call|local_shell_call|McpToolCall/.test(
      line
    )
  )
    return
  try {
    const data = JSON.parse(line)
    const codex = source.ai === 'Codex'
    const p = data.payload
    const cwd = codex ? ['session_meta', 'turn_context'].includes(data.type) && p?.cwd : data.cwd
    if (typeof cwd === 'string' && cwd.startsWith('/')) {
      entry.cwd = cwd
      entry.locations.add(cwd)
    }
    const time = Date.parse(data.timestamp)
    if (!Number.isFinite(time)) return
    function record(kind: Kind, name: unknown, id?: unknown) {
      if (typeof name !== 'string' || !known.has(kind + '/' + name)) return
      entry.hits.push({ kind, name, time, cwd: entry.cwd, id: fingerprint(id) })
    }
    if (codex && data.type === 'event_msg' && p?.type === 'item_completed' && p.item?.type === 'McpToolCall') {
      record('mcp', p.item.server, p.item.id)
      return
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
      if (tool.startsWith('mcp__')) {
        const server = tool.split('__')[1]
        record('mcp', server, id)
        if (!codex && server.startsWith('plugin_')) {
          const suffix = server.slice(7)
          // Plugin names can themselves contain underscores. Prefer the longest installed prefix.
          for (let i = suffix.lastIndexOf('_', 120); i > 0; i = suffix.lastIndexOf('_', i - 1)) {
            const name = suffix.slice(0, i)
            if (known.has('plugin/' + name)) {
              record('plugin', name, id)
              break
            }
          }
        }
      } else if (codex && part.name !== 'spawn_agent') {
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
  private known = new Set<string>()
  private slugs = new Map<string, string>()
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
      this.slugs = new Map([...this.roots.keys()].map((root) => [slugOf(root), root]))
      const scopes = new Map([...this.roots].map(([root, label]) => [label, root]))
      const next = new Map<string, number>()
      const added = new Map<AI, Set<string>>()
      this.items = result.items
      this.known.clear()
      this.items.forEach(({ ai, kind, name, project }, i) => {
        if (inventoryOnly({ ai, kind })) return
        const scope = scopes.get(project) ?? ''
        const key = keyOf(ai, kind, name, scope)
        next.set(key, i)
        this.known.add(kind + '/' + name)
        if (this.lookup.has(key)) return
        const changed = added.get(ai) ?? new Set<string>()
        changed.add(scope)
        added.set(ai, changed)
      })
      // Only a newly trackable key can reveal previously ignored calls. Limit rereads
      // to its provider and, for a workspace installation, to that project's files.
      for (const [path, file] of this.cache) {
        for (const ai of [file.source.ai, '共用'] as const) {
          const changed = added.get(ai)
          if (!changed) continue
          const root = this.slugs.get(file.source.slug)
          if (
            changed.has('') ||
            (root && changed.has(root)) ||
            [...file.locations].some((cwd) => [...changed].some((p) => cwd === p || cwd.startsWith(p + '/')))
          ) {
            this.cache.delete(path)
            break
          }
        }
      }
      this.lookup = next
      this.visited.clear()
      this.iterator = files(home)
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
        entry = {
          size,
          mtime,
          ino,
          offset: 0,
          source,
          cwd: '',
          locations: new Set(),
          hits: [],
          skipping: false,
          partial: false
        }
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
        if (!entry.skipping) parse(decoder.decode(bytes.subarray(pos, end)), source, entry, this.known)
        entry.skipping = false
        pos = end + 1
      }
      entry.offset += pos
      entry.size = size
      entry.mtime = mtime
      if (!pos && bytesRead === CHUNK) {
        if (!entry.skipping) entry.partial ||= possibleCall(decoder.decode(bytes.subarray(0, 8192)), source.ai)
        entry.skipping = true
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
    const resolved = new Map<string, string>()
    const resolve = (cwd: string) => {
      if (!resolved.has(cwd))
        resolved.set(cwd, [...this.roots.keys()].find((p) => cwd === p || cwd.startsWith(p + '/')) ?? '')
      return resolved.get(cwd)!
    }
    function add(index: number, hit: Hit, project: string) {
      const key = index + '/' + hit.id
      if (hit.id && seen.has(key)) return
      if (hit.id) seen.add(key)
      const row = rows[index]
      row.count++
      row.last = Math.max(row.last, hit.time)
      if (project && !row.projects.includes(project)) row.projects.push(project)
    }
    for (const file of this.cache.values()) {
      partial ||= file.partial
      const { slug, ai } = file.source
      for (const hit of file.hits) {
        if (hit.time < cutoff || hit.time > now) continue
        const scope = this.slugs.get(slug) ?? resolve(hit.cwd)
        const project = this.roots.get(scope) ?? basename(hit.cwd).slice(0, 100)
        const find = (provider: AI, kind: Kind, name: string) =>
          this.lookup.get(keyOf(provider, kind, name, scope)) ?? this.lookup.get(keyOf(provider, kind, name, ''))
        const index = find(ai, hit.kind, hit.name) ?? find('共用', hit.kind, hit.name)
        if (index === undefined) continue
        if (project) projects.add(project)
        if (filter.project && filter.project !== project) continue
        add(index, hit, project)
        if (hit.name.includes(':') && (hit.kind === 'skill' || hit.kind === 'agent')) {
          const plugin = find(ai, 'plugin', hit.name.split(':')[0])
          if (plugin !== undefined) add(plugin, hit, project)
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
