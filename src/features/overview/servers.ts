import { execFile } from 'node:child_process'
import { classify, containerOwner, parseDockerPs, parseLsof } from '../resources/model'
import { BIN } from '../resources/sampler'
import type { Background } from './protocol'

type Workspace = { id: string; name: string; project?: string | null; path: string; hostId: string | null }
type Process = { pid: number; ppid: number; elapsed: number; command: string }
export type Sample = {
  cwd: string
  kind: Background['kind']
  startedAt: number
  port?: number
  wrapperPid?: number
  parents?: number[]
}

export function workspaceTitle(w: Workspace) {
  return [w.project, w.name].map(part => part?.startsWith('/') ? part.split('/').pop() : part).filter(Boolean).join(' / ').slice(0, 140)
}

export function run(file: string, args: string[], signal: AbortSignal, timeout = 4000): Promise<string> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    execFile(file, args, { signal, timeout, maxBuffer: 16 * 1024 * 1024 }, (error, stdout) => {
      // lsof may still return usable records if a process exited during the scan.
      if (signal.aborted) reject(signal.reason)
      else if (error && !(file === '/usr/sbin/lsof' && error.code === 1 && (stdout || args.includes('-sTCP:LISTEN')))) reject(error)
      else resolve(stdout)
    })
  })
}

export function elapsedSeconds(value: string) {
  const m = /^(?:(?:(\d+)-)?(\d{1,2}):)?([0-5]?\d):([0-5]\d)$/.exec(value)
  if (!m || Number(m[2]) > 23) return NaN
  return Number(m[1] ?? 0) * 86400 + Number(m[2] ?? 0) * 3600 + Number(m[3]) * 60 + Number(m[4])
}

function parseProcesses(text: string) {
  const processes = new Map<number, Process>()
  for (const line of text.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.+)$/.exec(line)
    if (!m) continue
    const elapsed = elapsedSeconds(m[3])
    if (Number.isFinite(elapsed)) processes.set(+m[1], { pid: +m[1], ppid: +m[2], elapsed, command: m[4] })
  }
  if (!processes.size) throw new Error('ps unavailable')
  return processes
}

function ancestors(process: Process, processes: Map<number, Process>) {
  const seen = new Set<number>()
  let parent = processes.get(process.ppid)
  while (parent && parent.pid !== process.pid && !seen.has(parent.pid)) {
    seen.add(parent.pid)
    parent = processes.get(parent.ppid)
  }
  return [...seen]
}

// macOS ps prints unquoted executable paths, including "Application Support" and "Orca Agents".
function isOrcaRoot(command: string) {
  const [path] = command.split(/\s+(?=[/-])/, 1)
  return path.startsWith('/') && (path.includes('/orca/daemon-host/') || /\/Orca\.app\/Contents\/MacOS\/Orca(?:\s|$)/.test(path))
    || /^(?:\/.*\/)?(?:Orca Agents|orca-terminal-host)(?:\s|$)/.test(path)
}

function scriptKind(command: string): Background['kind'] {
  const args = command.split(/\s+/)
  // Tool basenames still matter (e.g. .bin/vitest), but directories are not subcommands.
  const tools = args.map(arg => arg.slice(arg.lastIndexOf('/') + 1)).join(' ')
  const kind = classify(tools)
  const has = (name: string) => args.some(arg => arg === name || (arg.startsWith(name + ':') && !arg.includes('/')))
  if (has('watch') || args.includes('--watch') || args.includes('-w') || /\bnodemon\b/.test(tools)) return '監看'
  if (kind === 'test' || has('test')) return '測試'
  if (kind === 'build' || has('build')) return '建置'
  return '腳本'
}

export function matchBackground(workspaces: Workspace[], samples: Sample[]): Background[] {
  const roots = workspaces.filter(w => (!w.hostId || w.hostId === 'local') && w.path && w.path !== '/')
    .map(w => ({ ...w, path: w.path.replace(/\/+$/, '') })).sort((a, b) => b.path.length - a.path.length)
  const owner = (dir: string) => roots.find(w => dir === w.path || dir.startsWith(w.path + '/'))
  const resolver = { rootFor: (dir: string) => owner(dir)?.path ?? null, exists: () => true }
  const groups = new Map<string, Background>()
  // A generic child can inherit a more specific package command, but only in the same workspace.
  const wrappers = new Map<number, { workspaceId: string; kind: Background['kind'] }>()
  const wrapped = new Map<string, Set<number>>()
  const matched = samples.flatMap(sample => {
    const path = sample.kind === '容器'
      ? containerOwner({ workingDir: sample.cwd, project: '' }, resolver)?.key : sample.cwd
    const w = path && owner(path)
    if (!w) return []
    if (sample.wrapperPid) wrappers.set(sample.wrapperPid, { workspaceId: w.id, kind: sample.kind })
    const parents = wrapped.get(w.id) ?? new Set<number>()
    for (const pid of sample.parents ?? []) parents.add(pid)
    wrapped.set(w.id, parents)
    return [{ w, sample }]
  })
  for (const { w, sample } of matched) {
    const { wrapperPid, port, startedAt } = sample
    if (wrapperPid && wrapped.get(w.id)?.has(wrapperPid)) continue
    let kind = sample.kind
    for (const parent of sample.parents ?? []) {
      if (kind !== '腳本') break
      const wrapper = wrappers.get(parent)
      if (wrapper?.workspaceId === w.id && wrapper.kind !== '網站') kind = wrapper.kind
    }
    const key = w.id + ':' + kind
    const existing = groups.get(key)
    if (existing) {
      existing.count++
      if (startedAt < existing.startedAt) {
        existing.startedAt = startedAt
        if (port) existing.port = port
      }
    } else {
      groups.set(key, { workspaceId: w.id, title: workspaceTitle(w), state: 'background',
        kind, count: 1, startedAt, ...(port ? { port } : {}) })
    }
  }
  return [...groups.values()]
}

// Docker's Status reports current uptime, unlike RunningFor which measures age since creation.
function containers(output: string, now: number): Sample[] {
  const units: Record<string, number> = { second: 1, minute: 60, hour: 3600, day: 86400, week: 604800, month: 2592000, year: 31536000 }
  return parseDockerPs(output).flatMap(({ workingDir, name: status }) => {
    const m = /^Up (?:About (?:a|an)|(\d+)) (second|minute|hour|day|week|month|year)s?\b/i.exec(status)
    if (!m || !workingDir) return []
    const elapsed = Number(m[1] ?? 1) * units[m[2].toLowerCase()]
    return elapsed > 60 ? [{ cwd: workingDir, kind: '容器', startedAt: now - elapsed * 1000 }] : []
  })
}

export function backgroundSampler(signal: AbortSignal, execute = run, now = Date.now, docker = BIN.docker) {
  let expires = 0
  let sample: Promise<Sample[] | null> | undefined
  async function scan(): Promise<Sample[]> {
    signal.throwIfAborted()
    const processes = parseProcesses(await execute('/bin/ps', ['-Ao', 'pid=,ppid=,etime=,command='], signal))
    signal.throwIfAborted()
    const at = now()
    const all = [...processes.values()]
    const roots = new Set(all.filter(p => isOrcaRoot(p.command)).map(p => p.pid))
    const candidates = all.flatMap(p => {
      if (roots.has(p.pid) || p.elapsed <= 60 || /^(?:\/\S+\/)?(?:ps|lsof|-?(?:zsh|bash|sh|fish))(?:\s|$)/.test(p.command)) return []
      const kind = classify(p.command)
      if (['agent', 'mcp', 'shell', 'shared', 'browser'].includes(kind)) return []
      const parents = ancestors(p, processes)
      const owned = parents.some(pid => roots.has(pid))
      // launchd adopts detached servers. Only inspect plausible runtimes, and require LISTEN below.
      const runtime = /^(?:\/\S+\/)?(?:node|bun|deno|python[\d.]*)(?:\s|$)/.test(p.command)
      const detached = p.ppid === 1 && (kind === 'dev-server' || runtime)
      if (!owned && !(roots.size ? detached : kind === 'dev-server')) return []
      return [{ ...p, parents, owned }]
    })
    // Use the fourth parseDockerPs column for uptime. Do not request container names.
    const format = '{{.ID}}\t{{.Label "com.docker.compose.project.working_dir"}}\t\t{{.Status}}'
    const dockerPs = docker ? execute(docker, ['ps', '--format', format], signal).catch(() => '') : ''
    const rows: Sample[] = []
    if (candidates.length) {
      const select = ['-a', '-p', candidates.map(p => p.pid).join(','), '-Fn', '-w']
      const [dirs, listeners] = await Promise.all([
        execute(BIN.lsof, [...select, '-d', 'cwd'], signal),
        execute(BIN.lsof, [...select, '-nP', '-iTCP', '-sTCP:LISTEN'], signal)
      ])
      signal.throwIfAborted()
      const cwds = parseLsof(dirs)
      if (!cwds.size) throw new Error('cwd unavailable')
      const ports = parseLsof(listeners)
      for (const { pid, command, elapsed, parents, owned } of candidates) {
        const cwd = cwds.get(pid)
        if (!cwd) continue
        const number = Number(ports.get(pid)?.match(/:(\d+)$/)?.[1])
        const port = number > 0 && number <= 65535 ? number : undefined
        if (!owned && !port) continue
        const wrapperPid = /(?:^|[\s/])(?:npm|pnpm|npx|yarn|turbo|concurrently)(?:-cli)?(?:\.[cm]?js)?(?:\s|$)/.test(command) ? pid : undefined
        rows.push({ cwd, parents, wrapperPid, port, kind: port ? '網站' : scriptKind(command), startedAt: at - elapsed * 1000 })
      }
    }
    const output = await dockerPs
    signal.throwIfAborted()
    return rows.concat(containers(output, at))
  }
  return () => {
    if (signal.aborted) return Promise.resolve(null)
    if (!sample || now() >= expires) {
      expires = now() + 12_000
      sample = scan().catch(() => null)
    }
    return sample
  }
}
