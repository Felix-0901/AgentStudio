import { execFile } from 'node:child_process'
import type { HostResult } from 'orca/host'
import type { OrcaWorkerApi } from 'orca/worker'
import type { WorkerFeature } from '../../contracts/feature'
import { gitArgs, gitEnv, isSafePath } from '../cleanup/runner'
import type { Journal, JournalProject, JournalRange, SourceStatus } from './protocol'

const short = (s: string) => Array.from(s).slice(0,80).join('')
const branch = (s: string | null) => s === null ? null : short(s)
type Workspace = HostResult<'workspace.list'>['workspaces'][number]

export function boundary(range: JournalRange, at: number) {
  const date = new Date(at)
  if (range === 'week') date.setDate(date.getDate() - (date.getDay() + 6) % 7)
  return date.setHours(0,0,0,0)
}

function execute(args: string[], signal: AbortSignal, timeout: number) {
  return new Promise<string>((resolve,reject) => {
    execFile('/usr/bin/git', args, { signal, env: gitEnv(), timeout, maxBuffer: 4 * 1024 * 1024 },
      (error, stdout) => error ? reject(error) : resolve(stdout))
  })
}

export function createGitLog(run = execute, now = Date.now) {
  return async (path: string, from: number, signal: AbortSignal) => {
    const deadline = now() + 5000
    function git(args: string[]) {
      const timeout = deadline - now()
      if (timeout <= 0) throw new Error('Git timeout')
      return run(gitArgs(path, [], args), signal, timeout)
    }
    let email = ''
    try {
      email = (await git(['config', '--get', 'user.email'])).trim()
    } catch (error) {
      // Exit 1 is the documented result for an unset key.
      if ((error as {code?: number}).code !== 1) throw error
    }
    try {
      return await git([
        'log', '--no-patch', '--no-notes', '--no-show-signature', '--max-count=200',
        ...(email ? ['--fixed-strings', '--author=<' + email + '>'] : []),
        '--since=@' + Math.floor(from / 1000), '-z', '--format=%H%x00%ct%x00%s', 'HEAD', '--'
      ])
    } catch (error) {
      // execFile includes stderr in the error message; gitEnv fixes LC_ALL=C.
      const failure = error as Error & {code?: number}
      if (failure.code === 128 && /^fatal: (not a git repository \(or any|bad revision 'HEAD'$)/m.test(failure.message)) return ''
      throw error
    }
  }
}

export const gitLog = createGitLog()

async function history(orca: OrcaWorkerApi, from: number): Promise<{
  status: SourceStatus; sessions: HostResult<'agent.listSessions'>['sessions']
}> {
  try {
    if (orca.host.has?.('agent.listSessions') === false) return { status: 'unsupported', sessions: [] }
    const { sessions, truncated } = await orca.host.call('agent.listSessions')
    // 清單由新到舊：最舊的一筆仍在範圍內才代表範圍內真的有被截掉的對話。
    const oldest = sessions.length ? Math.min(...sessions.map(s => s.updatedAt)) : Infinity
    return { status: truncated && oldest >= from ? 'truncated' : 'ok', sessions }
  } catch (error) {
    return { status: (error as {code?: string})?.code === 'unknown_method' ? 'unsupported' : 'unavailable', sessions: [] }
  }
}

function latest(p: JournalProject) {
  return Math.max(p.sessions[0]?.updated ?? 0, p.commits[0]?.at ?? 0)
}

async function collect(orca: OrcaWorkerApi, range: JournalRange, at: number, from: number,
  read: typeof gitLog, signal: AbortSignal): Promise<Journal> {
  const [{ workspaces }, listing, source] = await Promise.all([
    orca.host.call('workspace.list'), orca.host.call('project.list').catch(() => null), history(orca, from)
  ])
  const names = new Map(listing?.projects.map(p => [p.id,p.name]))
  const groups = new Map<string, JournalProject>()
  const byWorkspace = new Map<string, JournalProject>()
  function group(w?: Workspace) {
    const remote = !!w && w.hostId !== null && w.hostId !== 'local'
    const key = w ? JSON.stringify([w.hostId ?? 'local',w.projectId,w.projectId ? null : w.id]) : 'other'
    let p = groups.get(key)
    if (!p) {
      p = {
        name: w ? short((w.projectId && names.get(w.projectId)) || w.project || w.name) : '其他',
        remote, workspaceId: w?.id ?? null, sessions: [], commits: [],
        sessionsStatus: remote ? 'unavailable' : source.status,
        commitsStatus: remote ? 'unavailable' : 'ok'
      }
      groups.set(key,p)
    }
    return p
  }
  for (const w of workspaces) byWorkspace.set(w.id,group(w))
  for (const s of source.sessions) {
    if (!(s.updatedAt >= from && s.updatedAt <= at)) continue
    const matched = s.workspaceId ? byWorkspace.get(s.workspaceId) : undefined
    const p = matched ?? group()
    if (!p.remote) p.sessions.push({
      workspaceId: matched ? s.workspaceId : null, title: short(s.title), agent: short(s.agent),
      start: s.createdAt, updated: s.updatedAt, branch: branch(s.branch), running: s.running
    })
  }
  let cursor = 0
  async function scan() {
    while (!signal.aborted && cursor < workspaces.length) {
      const w = workspaces[cursor++]
      const p = byWorkspace.get(w.id)!
      if (p.remote) continue
      if (!isSafePath(w.path)) { p.commitsStatus = 'unavailable'; continue }
      try {
        const fields = (await read(w.path,from,signal)).split('\0')
        for (let i = 0; i+2 < fields.length && i < 600; i += 3) {
          const sha = fields[i].slice(0,7)
          const time = Number(fields[i+1]) * 1000
          if (!(time >= from && time <= at) || p.commits.some(c => c.sha === sha)) continue
          p.commits.push({ sha, at: time, subject: short(fields[i+2]), workspaceId: w.id, branch: branch(w.branch) })
        }
      } catch { p.commitsStatus = 'unavailable' }
    }
  }
  await Promise.all(Array.from({length: 4}, scan))
  const projects = [...groups.values()].filter(p => p.remote || p.sessions.length || p.commits.length)
  for (const p of projects) {
    p.sessions.sort((a,b) => b.updated - a.updated)
    p.commits.sort((a,b) => b.at - a.at)
    if (!p.remote) p.workspaceId = (p.sessions[0]?.updated ?? 0) >= (p.commits[0]?.at ?? 0)
      ? p.sessions[0].workspaceId : p.commits[0].workspaceId
  }
  return { projects: projects.sort((a,b) => latest(b)-latest(a)), range, from, at }
}

export const journalFeature = createJournal()

export function createJournal(read = gitLog, now = Date.now, delay = 10000): WorkerFeature {
  return {
    id: 'journal', settingKey: 'features.journal',
    start(orca) {
      const controller = new AbortController()
      const cache = new Map<JournalRange,{ at: number; from: number; value: Promise<Journal> }>()
      // Serialize range scans so concurrent panel requests still share the four-process limit.
      let queue = Promise.resolve()
      let timer: ReturnType<typeof setTimeout> | undefined
      const handles = [
        orca.panels.handle('journal.get', ({range}) => {
          const at = now()
          const from = boundary(range,at)
          const hit = cache.get(range)
          if (hit && hit.from === from && at >= hit.at && at-hit.at < 60000) return hit.value
          const value = queue.then(() => collect(orca,range,at,from,read,controller.signal))
          cache.set(range,{at,from,value})
          queue = value.then(() => {}, () => {
            if (cache.get(range)?.value === value) cache.delete(range)
          })
          return value
        }),
        orca.panels.handle('journal.open', async ({workspaceId}) =>
          (await orca.host.call('workspace.open',{workspaceId})).opened),
        orca.events.on('agent.status.changed', e => {
          if (e.state !== 'done') return
          cache.clear()
          clearTimeout(timer)
          timer = setTimeout(() => orca.panels.post('journal.changed',null),delay)
        })
      ]
      return { dispose() {
        controller.abort()
        clearTimeout(timer)
        for (const handle of handles) handle.dispose()
      } }
    }
  }
}
