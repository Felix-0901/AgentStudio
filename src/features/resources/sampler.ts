// MIT · gaspardmoindrot/orca-worktree-load @ a1f9ce5b675a4949a49dfa0996b69e19222dba7c
// MIT · mswdev/orca-fleet-monitor @ eff8516be9966ece9137d490ba31e1e1da66e6da
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { cpus, homedir, totalmem, userInfo } from 'node:os'
import { dirname, join } from 'node:path'
import { macMemoryOf, parseSysctl, parseVmStat, SYSCTL_NAMES, SYSCTL_PATH, VM_STAT_PATH } from './memory.ts'
import {
  aggregate, attribute, parseDockerPs, parseDockerStats, parseLsof, parsePs, parseTop,
  type Container, type OrcaWorktree, type Proc, type Resolver
} from './model.ts'
import type { Reading as MachineReading } from './protocol'

type Reading = { seconds: number; at: number }
const first = (paths: string[], fallback: string) => paths.find((p) => existsSync(p)) ?? fallback

export const BIN = {
  ps: '/bin/ps',
  top: '/usr/bin/top',
  lsof: '/usr/sbin/lsof',
  docker: first(['/usr/local/bin/docker', '/opt/homebrew/bin/docker', join(homedir(), '.docker/bin/docker')], '')
}

export const PS_ARGS = ['-Ao', 'pid=,ppid=,time=,rss=,command=']

export function run(signal: AbortSignal, file: string, args: readonly string[], options: { allowFail?: boolean; timeout?: number } = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    execFile(file, args, { signal, encoding: 'utf8', maxBuffer: 16 * 2 ** 20, timeout: options.timeout ?? 4000 },
      (error, stdout) => signal.aborted ? reject(signal.reason) :
        error && !(options.allowFail && stdout) ? reject(new Error('讀取失敗')) : resolve(stdout))
  })
}

function ticks() {
  let idle = 0, total = 0
  for (const { times } of cpus()) {
    idle += times.idle
    total += times.user + times.sys + times.nice + times.irq + times.idle
  }
  return { idle, total }
}

export class Sampler {
  private previous = ticks()
  private readings = new Map<number, Reading[]>()
  private cwds = new Map<number, { cwd: string; command: string }>()
  private footprints = new Map<number, number>()
  private containers: Container[] = []
  private orcaWorktrees: OrcaWorktree[] = []
  private gitRoots = new Map<string, string | null>()
  private at = { top: 0, docker: 0, fullLsof: 0 }
  private dockerFailed = false
  private cwdFailed = false
  private signal: AbortSignal

  constructor(signal: AbortSignal) {
    this.signal = signal
  }

  private async machine(): Promise<MachineReading> {
    const [vm, sys] = await Promise.all([
      run(this.signal, VM_STAT_PATH, []).catch(() => ''),
      run(this.signal, SYSCTL_PATH, ['-n', ...SYSCTL_NAMES], { allowFail: true }).catch(() => '')
    ])
    const current = ticks()
    const elapsed = current.total - this.previous.total
    const idle = current.idle - this.previous.idle
    this.previous = current
    const total = totalmem()
    const parsed = parseVmStat(vm)
    const kernel = parseSysctl(sys, total)
    return {
      level: 'local', name: '本機', total,
      cpu: elapsed > 0 && idle >= 0 && idle <= elapsed ? (1 - idle / elapsed) * 100 : null,
      used: parsed ? macMemoryOf(parsed, kernel, total)?.used ?? null : null,
      pressure: kernel.pressure, swap: kernel.swapUsed
    }
  }

  async sample(seconds: number, list: () => Promise<OrcaWorktree[]>) {
    this.signal.throwIfAborted()
    const now = Date.now()
    const warnings: string[] = []
    const [machine, trees, procs] = await Promise.all([
      this.machine(),
      list().catch(() => { warnings.push('無法讀取工作區'); return [] }),
      run(this.signal, BIN.ps, PS_ARGS).then(parsePs).catch(() => [])
    ])
    this.signal.throwIfAborted()
    this.orcaWorktrees = trees
    this.gitRoots.clear()
    if (!procs.length) warnings.push('無法讀取程序')
    const warming = !this.readings.size
    const cpu = this.cpuPerProcess(procs, seconds)
    await Promise.all([this.refreshCwds(procs, now), this.refreshTop(now), this.refreshDocker(now)])
    this.signal.throwIfAborted()
    if (this.cwdFailed) warnings.push('無法完整辨識工作目錄')
    if (this.dockerFailed) warnings.push('Docker 無法連線')
    const resolver = this.resolver()
    const owners = attribute(procs, new Map([...this.cwds].map(([pid, v]) => [pid, v.cwd])), resolver, homedir())
    return { machine, warnings, warming, loads: aggregate(trees, procs, owners, cpu, this.footprints, this.containers, resolver) }
  }

  /**
   * CPU in % of one core, averaged over the last 30 s (or 2.5 sample intervals, if longer): the
   * oldest reading kept in that window against the newest. A PID whose CPU time went down was
   * reused, so its old readings are dropped.
   */
  private cpuPerProcess(procs: readonly Proc[], intervalSeconds: number): Map<number, number> {
    const now = Date.now()
    const windowMs = Math.max(30_000, intervalSeconds * 2500)
    const cpu = new Map<number, number>()
    const next = new Map<number, Reading[]>()
    for (const p of procs) {
      const history = (this.readings.get(p.pid) ?? []).filter((r) => r.seconds <= p.cpuSeconds)
      const inWindow = history.filter((r) => r.at >= now - windowMs)
      const kept = inWindow.length ? inWindow : history.slice(-1)
      const oldest = kept[0]
      if (oldest && now > oldest.at) cpu.set(p.pid, ((p.cpuSeconds - oldest.seconds) / ((now - oldest.at) / 1000)) * 100)
      next.set(p.pid, [...kept, { seconds: p.cpuSeconds, at: now }])
    }
    this.readings = next
    return cpu
  }

  private resolver(): Resolver {
    const orcaPaths = this.orcaWorktrees.map((w) => w.path).sort((a, b) => b.length - a.length)
    const home = homedir()
    const gitRoot = (dir: string): string | null => {
      const cached = this.gitRoots.get(dir)
      if (cached !== undefined) return cached
      const root = dir !== '/' && dir !== home && dir.startsWith('/') ? (existsSync(join(dir, '.git')) ? dir : gitRoot(dirname(dir))) : null
      this.gitRoots.set(dir, root)
      return root
    }
    return {
      rootFor: (dir) => orcaPaths.find((p) => dir === p || dir.startsWith(`${p}/`)) ?? gitRoot(dir),
      exists: (dir) => existsSync(dir)
    }
  }

  private async refreshCwds(procs: readonly Proc[], now: number): Promise<void> {
    const full = now - this.at.fullLsof > 60_000
    const missing = new Set(procs.filter((p) => this.cwds.get(p.pid)?.command !== p.command).map((p) => p.pid))
    const found = new Map<number, string>()
    const lsof = async (args: string[]) => {
      const out = await run(this.signal, BIN.lsof, ['-a', '-d', 'cwd', '-Fn', '-w', ...args], { allowFail: true, timeout: 10_000 }).catch(() => '')
      if (full && !out) this.cwdFailed = true
      for (const [pid, cwd] of parseLsof(out)) found.set(pid, cwd)
    }
    if (full) {
      this.cwdFailed = false
      this.at.fullLsof = now
      await lsof(['-u', userInfo().username])
    } else {
      const pids = [...missing]
      for (let i = 0; !this.signal.aborted && i < pids.length; i += 200) await lsof(['-p', pids.slice(i, i + 200).join(',')])
    }
    const alive = new Set(procs.map((p) => p.pid))
    for (const p of procs) {
      // A process lsof cannot read (root, another user) gets no cwd and inherits its parent's owner.
      if (full || missing.has(p.pid)) this.cwds.set(p.pid, { cwd: found.get(p.pid) ?? '', command: p.command })
    }
    for (const pid of this.cwds.keys()) if (!alive.has(pid)) this.cwds.delete(pid)
  }

  private async refreshTop(now: number): Promise<void> {
    if (now - this.at.top < 15_000) return
    this.at.top = now
    const out = await run(this.signal, BIN.top, ['-l', '1', '-stats', 'pid,mem', '-n', '5000'], { timeout: 10_000 }).catch(() => '')
    if (!out) return this.footprints.clear()
    const parsed = parseTop(out)
    this.footprints = parsed.footprints
  }

  private async refreshDocker(now: number): Promise<void> {
    if (!BIN.docker) {
      this.containers = []
      return
    }
    if (now - this.at.docker < 15_000) return
    this.at.docker = now
    try {
      const format = '{{.ID}}\t{{.Label "com.docker.compose.project.working_dir"}}\t{{.Label "com.docker.compose.project"}}\t{{.Names}}'
      const ps = parseDockerPs(await run(this.signal, BIN.docker, ['ps', '--format', format], { timeout: 10_000 }))
      const stats = ps.length && !this.signal.aborted
        ? parseDockerStats(await run(this.signal, BIN.docker, ['stats', '--no-stream', '--format', '{{.ID}}\t{{.CPUPerc}}\t{{.MemUsage}}'], { timeout: 20_000 }))
        : new Map<string, { cpu: number; memory: number }>()
      this.dockerFailed = false
      this.containers = ps.map((c) => ({ ...c, cpu: stats.get(c.id)?.cpu ?? 0, memory: stats.get(c.id)?.memory ?? 0 }))
    } catch {
      this.dockerFailed = true
      this.containers = []
    }
  }
}
