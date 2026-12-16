import { execFile } from 'node:child_process'
import { classify, parseLsof, parsePs } from '../resources/model'
import type { Site } from './protocol'

type Workspace = { id: string; name: string; project?: string | null; path: string; hostId: string | null }
type Server = { cwd: string; command: string; port?: number }

export function workspaceTitle(w: Workspace) {
  return [w.project, w.name].map(part => part?.startsWith('/') ? part.split('/').pop() : part).filter(Boolean).join(' / ').slice(0, 140)
}

export function matchSites(workspaces: Workspace[], servers: Server[]): Site[] {
  const roots = workspaces.filter(w => (!w.hostId || w.hostId === 'local') && w.path && w.path !== '/')
    .map(w => ({ ...w, path: w.path.replace(/\/+$/, '') })).sort((a, b) => b.path.length - a.path.length)
  const sites = new Map<string, Site>()
  for (const { cwd, command, port } of servers) {
    const w = roots.find(root => cwd === root.path || cwd.startsWith(root.path + '/'))
    if (!w || (sites.has(w.id) && (!port || sites.get(w.id)?.port))) continue
    sites.set(w.id, { state: 'site', workspaceId: w.id, title: workspaceTitle(w), command, ...(port && { port }) })
  }
  return [...sites.values()]
}

function run(file: string, args: string[], signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(file, args, { signal, timeout: 4000, maxBuffer: 16 * 1024 * 1024 }, (error, stdout) => {
      // lsof may still return usable records if a process exited during the scan.
      if (error && !(error.code === 1 && stdout)) reject(error)
      else resolve(stdout)
    })
  })
}

export function siteSampler(signal: AbortSignal, execute = run) {
  let expires = 0
  let sample: Promise<Server[] | null> | undefined
  async function scan(): Promise<Server[]> {
    const processes = parsePs(await execute('/bin/ps', ['-Ao', 'pid=,ppid=,time=,rss=,command='], signal))
    if (!processes.length) throw new Error('ps unavailable')
    const candidates = processes.filter(p => classify(p.command) === 'dev-server')
    if (!candidates.length) return []
    const select = ['-a', '-p', candidates.map(p => p.pid).join(','), '-Fn', '-w']
    const [dirs, listeners] = await Promise.all([
      execute('/usr/sbin/lsof', [...select, '-d', 'cwd'], signal),
      execute('/usr/sbin/lsof', [...select, '-nP', '-iTCP', '-sTCP:LISTEN'], signal).catch(() => '')
    ])
    const cwds = parseLsof(dirs)
    if (!cwds.size) throw new Error('cwd unavailable')
    const ports = parseLsof(listeners)
    return candidates.flatMap(({ pid, command }) => {
      const cwd = cwds.get(pid)
      if (!cwd) return []
      const port = Number(ports.get(pid)?.match(/:(\d+)$/)?.[1])
      const name = command.match(/\b(vite|next|nest|nodemon|webpack|astro|remix|nuxt|storybook|uvicorn|rails|tsx|serve)\b/)?.[1] ?? 'dev'
      return [{ cwd, command: name, ...(port > 0 && port <= 65535 && { port }) }]
    })
  }
  return () => {
    if (!sample || Date.now() >= expires) {
      expires = Date.now() + 12_000
      sample = scan().catch(() => null)
    }
    return sample
  }
}
