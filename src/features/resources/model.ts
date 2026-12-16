// MIT · gaspardmoindrot/orca-worktree-load @ a1f9ce5b675a4949a49dfa0996b69e19222dba7c
// Pure logic, no I/O: parse what ps, top, lsof and docker print, decide which worktree owns each
// process, and add it up per worktree. The sampler feeds it; the tests call it directly.

import type { Group, Load, Usage } from './protocol'

export type Proc = { pid: number; ppid: number; cpuSeconds: number; rss: number; command: string }

/** A worktree as Orca's `workspace.list` gives it. */
export type OrcaWorktree = { id: string; name: string; project: string | null; path: string; branch: string | null }

export type Kind = 'agent' | 'mcp' | 'dev-server' | 'test' | 'build' | 'package-manager' | 'browser' | 'shell' | 'shared' | 'other'

/** A worktree path, `docker:<project>` for a stack outside any worktree, or one of the buckets. */
export type OwnerKey = string
export const ORCA_APP = '@orca'
export const DOCKER_VM = '@docker'
export const OTHER = '@other'

// ---------------------------------------------------------------------------------------------
// Parsers

/** `ps -Ao pid=,ppid=,time=,rss=,command=`: time is [[dd-]hh:]mm:ss.cc, rss in KB. */
export function parsePs(out: string): Proc[] {
  const procs: Proc[] = []
  for (const line of out.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(\d+)\s+(.*)$/.exec(line)
    if (m) procs.push({ pid: Number(m[1]), ppid: Number(m[2]), cpuSeconds: parseCpuTime(m[3]), rss: Number(m[4]) * 1024, command: m[5] })
  }
  return procs
}

export function parseCpuTime(t: string): number {
  const [days, rest] = t.includes('-') ? t.split('-') : ['0', t]
  return Number(days) * 86400 + rest.split(':').map(Number).reduce((total, part) => total * 60 + part, 0)
}

/** `top -l 1 -stats pid,mem`: MEM is the footprint Activity Monitor shows ("19M", "8081K", "1.2G+"). */
export function parseTop(out: string): { footprints: Map<number, number>; physUsed: number | null } {
  const footprints = new Map<number, number>()
  let physUsed: number | null = null
  for (const line of out.split('\n')) {
    const phys = /^PhysMem:\s+([\d.]+[KMGT]?) used/.exec(line)
    if (phys) physUsed = parseSize(phys[1])
    const m = /^(\d+)\s+([\d.]+[BKMGT]?)[+-]?\s*$/.exec(line)
    if (m) footprints.set(Number(m[1]), parseSize(m[2]))
  }
  return { footprints, physUsed }
}

export function parseSize(s: string): number {
  const m = /^([\d.]+)\s*([BKMGT]i?B?)?$/i.exec(s.trim())
  if (!m) return 0
  const unit = (m[2] ?? 'B')[0].toUpperCase() as 'B' | 'K' | 'M' | 'G' | 'T'
  return Math.round(Number(m[1]) * { B: 1, K: 2 ** 10, M: 2 ** 20, G: 2 ** 30, T: 2 ** 40 }[unit])
}

/** `lsof -a -d cwd -Fn ...`: lines "p<pid>", "fcwd", "n<path>". */
export function parseLsof(out: string): Map<number, string> {
  const cwds = new Map<number, string>()
  let pid = 0
  for (const line of out.split('\n')) {
    if (line.startsWith('p')) pid = Number(line.slice(1))
    else if (line.startsWith('n') && pid) cwds.set(pid, line.slice(1).replace(
      /\\\\|(?:\\x[\da-fA-F]{2})+/g, escaped => {
        if (escaped === '\\\\') return '\\'
        // Decode the complete byte run strictly. Leave malformed UTF-8 untouched.
        try { return decodeURIComponent(escaped.replace(/\\x/g, '%')) }
        catch { return escaped }
      }))
  }
  return cwds
}

export type Container = { id: string; name: string; project: string; workingDir: string; cpu: number; memory: number }

/** `docker ps --format '{{.ID}}\t{{.Label "…working_dir"}}\t{{.Label "…project"}}\t{{.Names}}'`. */
export function parseDockerPs(out: string): Omit<Container, 'cpu' | 'memory'>[] {
  return out
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => {
      const [id, workingDir, project, name] = line.split('\t')
      return { id, workingDir: workingDir ?? '', project: project ?? '', name: name || id }
    })
}

/** `docker stats --no-stream --format '{{.ID}}\t{{.CPUPerc}}\t{{.MemUsage}}'`. */
export function parseDockerStats(out: string): Map<string, { cpu: number; memory: number }> {
  const stats = new Map<string, { cpu: number; memory: number }>()
  for (const line of out.split('\n')) {
    const [id, cpu, mem] = line.split('\t')
    if (id && mem) stats.set(id, { cpu: Number.parseFloat(cpu) || 0, memory: parseSize(mem.split('/')[0]) })
  }
  return stats
}

// ---------------------------------------------------------------------------------------------
// Classification

// Order matters: `claude mcp serve` is an agent, `node …/mcp-server-github` an MCP server.
const KINDS: [Kind, RegExp][] = [
  ['shared', /\.app\/Contents\/|(^|\/)(tmux|screen|ssh-agent|gpg-agent|watchman)(\s|$)|GradleDaemon|turbo(d|\s+daemon)|nx\/.*daemon/i],
  ['agent', /(^|\/)(claude|codex|gemini|opencode|amp|cursor-agent|aider)(\s|$)|@anthropic-ai\/claude-code|claude-code\/cli|@openai\/codex/i],
  ['mcp', /\bmcp\b|mcp-server|server-[a-z-]+\.js|\bmcp\.m?[jt]s\b/i],
  ['test', /\b(vitest|jest|playwright|mocha|pytest|cypress)\b|\bnode --test\b|\.test\.[jt]sx?\b/],
  ['dev-server', /\b(vite|next(-server)?|nest start|nodemon|webpack(-dev-server)?|astro dev|remix dev|nuxt|storybook|uvicorn|rails s|tsx watch)\b|\b(dev|serve|start:dev)\s*$/],
  ['build', /\b(tsc|turbo|esbuild|rollup|swc|nest build|webpack|biome|eslint|oxlint|prettier|cargo|go build|gradle|xcodebuild|swift-build)\b/],
  ['package-manager', /\b(npm|pnpm|yarn|bun|npx|pip|uv)\b/],
  ['browser', /chrom(e|ium)|headless|Google Chrome for Testing/i],
  ['shell', /(^|\/)-?(zsh|bash|fish|sh)(\s|$)/]
]

export function classify(command: string): Kind {
  return KINDS.find(([, re]) => re.test(command))?.[0] ?? 'other'
}

// Attribution

export type Resolver = {
  /** The worktree that holds `dir`: an Orca worktree, else the nearest git checkout, else null. */
  rootFor(dir: string): string | null
  /** Whether `dir` is still on disk (a Docker stack can outlive its worktree). */
  exists(dir: string): boolean
}

/** Docker Desktop's VM: the Virtualization.framework process holds the guest's memory. */
export const isDockerVmProcess = (command: string) => /com\.apple\.Virtualization\.VirtualMachine|com\.docker\.hyperkit|qemu-system/.test(command)

/**
 * Who owns each process, in this order:
 * 1. its working directory lies in a worktree (an Orca one first, any git checkout otherwise);
 * 2. it is Docker Desktop or its VM;
 * 3. it inherits its parent's owner (a dev server started by a shell in the worktree, an MCP
 *    server started by an agent);
 * 4. it is Orca's app process, or under it;
 * 5. anything else.
 */
export function attribute(procs: readonly Proc[], cwds: ReadonlyMap<number, string>, resolver: Resolver, home: string): Map<number, OwnerKey> {
  const byPid = new Map(procs.map((p) => [p.pid, p]))
  const owners = new Map<number, OwnerKey>()
  const orcaPid = procs.find((p) => /\/Orca\.app\/Contents\/MacOS\/Orca$/.test(p.command))?.pid
  const dockerRunning = procs.some((p) => /\/Docker\.app\//.test(p.command))

  const own = (p: Proc): OwnerKey | null => {
    const cwd = cwds.get(p.pid)
    const root = cwd && cwd !== '/' && cwd !== home ? resolver.rootFor(cwd) : null
    if (root) return root
    if (/\/Docker\.app\/|com\.docker\./.test(p.command) || (dockerRunning && isDockerVmProcess(p.command))) return DOCKER_VM
    if (p.pid === orcaPid) return ORCA_APP
    return null
  }

  const resolve = (pid: number, depth = 0): OwnerKey => {
    const known = owners.get(pid)
    if (known) return known
    const p = byPid.get(pid)
    if (!p || depth > 64) return OTHER
    const owner = own(p) ?? (p.ppid > 1 ? resolve(p.ppid, depth + 1) : OTHER)
    owners.set(pid, owner)
    return owner
  }

  for (const p of procs) resolve(p.pid)
  return owners
}

/**
 * Where a Docker container is counted: the worktree around its compose folder, or a
 * `docker:<project>` row of its own, `gone` when that folder no longer exists. A container
 * started without compose has no folder and is left in the Docker row.
 */
export function containerOwner(c: Pick<Container, 'workingDir' | 'project'>, resolver: Resolver): { key: OwnerKey; gone: boolean } | null {
  if (!c.workingDir) return null
  const root = resolver.rootFor(c.workingDir)
  if (root) return { key: root, gone: false }
  return { key: `docker:${c.project || c.workingDir}`, gone: !resolver.exists(c.workingDir) }
}

export function aggregate(
  trees: OrcaWorktree[], procs: Proc[], owners: Map<number, OwnerKey>,
  cpu: Map<number, number>, memory: Map<number, number>, containers: Container[], resolver: Resolver
): Load[] {
  const rows = new Map<string, Load>()
  function row(key: string, name: string): Load {
    if (!rows.has(key)) rows.set(key, { name, cpu: 0, memory: 0, groups: {} })
    return rows.get(key)!
  }
  function add(target: Load, group: Group, usage: Usage) {
    const part = target.groups[group] ??= { cpu: 0, memory: 0 }
    part.cpu += usage.cpu
    part.memory += usage.memory
    target.cpu += usage.cpu
    target.memory += usage.memory
  }
  for (const w of trees) row(w.path, [w.project, w.name || w.branch].filter(Boolean).join(' · ') || '未命名')
  for (const p of procs) {
    const key = owners.get(p.pid)
    if (!key?.startsWith('/')) continue
    const kind = classify(p.command)
    const group = kind === 'agent' || kind === 'mcp' || kind === 'dev-server' ? kind : 'other'
    add(row(key, key.split('/').pop()!), group, { cpu: cpu.get(p.pid) ?? 0, memory: memory.get(p.pid) ?? p.rss })
  }
  // Match Worktree Load's proportional VM cap. The worktree list excludes Docker's own overhead.
  const vm = procs.filter(p => owners.get(p.pid) === DOCKER_VM && isDockerVmProcess(p.command))
  const vmMemory = vm.reduce((n, p) => n + (memory.get(p.pid) ?? p.rss), 0)
  const vmCpu = vm.reduce((n, p) => n + (cpu.get(p.pid) ?? 0), 0)
  const used = containers.reduce((n, c) => n + c.memory, 0)
  const busy = containers.reduce((n, c) => n + c.cpu, 0)
  for (const c of containers) {
    const owner = containerOwner(c, resolver)
    if (!owner) continue
    const name = c.project || c.workingDir.split('/').pop() || '其他容器'
    add(row(owner.key, name + (owner.gone ? '（目錄已移除）' : '')), 'docker', {
      memory: vm.length && used ? Math.min(c.memory, vmMemory * c.memory / used) : c.memory,
      cpu: vm.length && busy ? Math.min(c.cpu, vmCpu * c.cpu / busy) : c.cpu
    })
  }
  return [...rows.values()].sort((a, b) => b.cpu - a.cpu || b.memory - a.memory || a.name.localeCompare(b.name))
}
