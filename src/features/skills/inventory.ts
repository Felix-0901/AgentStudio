// Adapted from brodesigns/orca-skill-usage @ 1594dd4de82d9756bdf09886406d0299a19ce433 (MIT, licenses/skill-usage.txt)
import { constants } from 'node:fs'
import { lstat, open, readdir, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import type { AI, Item, Kind } from './protocol'

/** Rough estimate: 4 characters per token. */
export const estimateTokens = (chars: number): number => Math.ceil(chars / 4)

/** Reads `name`, `description` and `disable-model-invocation` from the frontmatter. */
export function parseFrontmatter(text: string): { name?: string; description?: string; manual: boolean } {
  const m = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(text)
  if (!m) return { manual: false }
  const lines = m[1].split(/\r?\n/)
  const get = (key: string): string | undefined => {
    const i = lines.findIndex((l) => l.startsWith(`${key}:`))
    if (i < 0) return undefined
    let v = lines[i].slice(key.length + 1).trim()
    // Collect multi-line values (> or |) and their continuation lines
    if (v === '>' || v === '|' || v === '>-' || v === '|-') v = ''
    for (let j = i + 1; j < lines.length && /^\s+\S/.test(lines[j]); j++) v += ` ${lines[j].trim()}`
    return v.replace(/^["']|["']$/g, '').trim()
  }
  return {
    name: get('name'),
    description: get('description'),
    manual: ['true', 'yes'].includes((get('disable-model-invocation') ?? '').toLowerCase())
  }
}

export const flags = constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW
export async function names(path: string) {
  return (await readdir(path).catch(() => [] as string[])).sort().reverse()
}

export async function inventory(home: string, roots: Map<string, string>, signal: AbortSignal) {
  const items = new Map<string, Item>()
  let partial = false
  const canonicalHome = await realpath(home)
  // Resolve linked directories as well as leaves, then still use O_NOFOLLOW on open.
  // Plain workspace files can live outside home. Linked targets must stay inside.
  async function safe(path: string) {
    try {
      const actual = await realpath(path)
      if (
        actual === canonicalHome ||
        actual.startsWith(canonicalHome + '/') ||
        (actual === path && !path.startsWith(home + '/'))
      )
        return actual
      partial = true
    } catch (error) {
      const code = (error as { code?: string }).code
      if (code === 'ENOENT' || code === 'ENOTDIR') {
        if (
          await lstat(path).then(
            (s) => s.isSymbolicLink(),
            () => false
          )
        )
          partial = true
      } else partial = true
    }
    return null
  }
  let budget = 32 * 1024 ** 2
  const deadline = Date.now() + 2500
  function stop() {
    const halted = signal.aborted || budget <= 0 || Date.now() >= deadline || items.size >= 1500
    partial ||= halted
    return halted
  }
  async function read(path: string, limit = 256 * 1024) {
    if (stop()) return ''
    const target = await safe(path)
    if (!target || stop()) return ''
    const file = await open(target, flags).catch(() => {
      partial = true
      return null
    })
    if (!file) return ''
    try {
      const info = await file.stat()
      if (!info.isFile() || stop()) return ''
      const bytes = new Uint8Array(Math.min(info.size, limit, budget))
      budget -= bytes.length
      const { bytesRead } = await file.read(bytes, 0, bytes.length, 0)
      return new TextDecoder().decode(bytes.subarray(0, bytesRead))
    } catch {
      return ''
    } finally {
      await file.close()
    }
  }
  async function json(path: string) {
    try {
      return JSON.parse(await read(path, 16 * 1024 ** 2)) ?? {}
    } catch {
      return {}
    }
  }
  const config = await json(join(home, '.claude.json'))
  const plugins = join(home, '.claude/plugins')
  const installed = (await json(join(plugins, 'installed_plugins.json'))).plugins ?? {}
  for (const [root, project] of [[home, ''], ...roots]) {
    if (stop()) break
    function add(ai: AI, kind: Kind, name: string, tokens: number | null) {
      if (!/^[\p{L}\p{N}_.:@-]{1,120}$/u.test(name) || stop()) return
      items.set(JSON.stringify([ai, kind, name, project]), { ai, kind, name, project, tokens })
    }
    async function scan(base: string, ai: AI, kind: 'skill' | 'agent', prefix = '', nested = false): Promise<number> {
      let total = 0
      const target = await safe(base)
      if (!target || stop()) return 0
      for (const dir of (await names(target)).slice(0, 400)) {
        if (stop()) break
        const skill = kind === 'skill'
        if (!skill && !dir.endsWith('.md')) continue
        const path = join(base, dir)
        const text = await read(skill ? join(path, 'SKILL.md') : path)
        if (!text) {
          if (skill && !nested) total += await scan(path, ai, kind, prefix, true)
          continue
        }
        const fm = parseFrontmatter(text)
        const name = fm.name || (skill ? dir : dir.slice(0, -3))
        const tokens = skill && fm.manual ? 0 : estimateTokens(`${name}: ${fm.description ?? ''}`.length)
        add(ai, kind, prefix + name, tokens)
        total += tokens
      }
      return total
    }
    for (const [ai, folder] of [
      ['Claude', '.claude'],
      ['Codex', '.codex'],
      ['Gemini', '.gemini'],
      ['共用', '.agents']
    ] as const) {
      if (stop()) break
      await scan(join(root, folder, 'skills'), ai, 'skill')
      if (ai !== '共用') await scan(join(root, folder, 'agents'), ai, 'agent')
    }
    const claude = join(root, '.claude')
    const settings = await json(join(claude, 'settings.json'))
    for (const cfg of [project ? config.projects?.[root] : config, await json(join(root, '.mcp.json')), settings]) {
      for (const name of Object.keys(cfg?.mcpServers ?? {})) add('Claude', 'mcp', name, null)
    }
    const gemini = await json(join(root, '.gemini/settings.json'))
    for (const name of Object.keys(gemini.mcpServers ?? {})) add('Gemini', 'mcp', name, null)
    const toml = await read(join(root, '.codex/config.toml'))
    for (const m of toml.matchAll(/^\s*\[(mcp_servers|agents|plugins)\.(?:"([^"\n]+)"|([\w-]+))(?:\.[^\]\n]*)?\]/gm)) {
      const kind = m[1] === 'agents' ? 'agent' : m[1] === 'plugins' ? 'plugin' : 'mcp'
      add('Codex', kind, (m[2] || m[3]).split('@')[0], null)
    }
    for (const key of new Set([
      ...Object.keys(settings.enabledPlugins ?? {}),
      ...(project ? [] : Object.keys(installed))
    ])) {
      if (stop()) break
      const name = key.split('@')[0]
      let tokens = 0
      const path = installed[key]?.[0]?.installPath
      if (settings.enabledPlugins?.[key] === true && typeof path === 'string' && path.startsWith('/')) {
        const base = await safe(plugins)
        const real = await realpath(path).catch(() => null)
        if (base && real?.startsWith(base + '/') && real.startsWith(canonicalHome + '/')) {
          tokens += await scan(join(real, 'skills'), 'Claude', 'skill', name + ':')
          tokens += await scan(join(real, 'agents'), 'Claude', 'agent', name + ':')
        } else if (real) partial = true
      }
      add('Claude', 'plugin', name, tokens)
    }
  }
  return { items: [...items.values()], partial }
}
