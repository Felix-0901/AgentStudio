import { assert, test } from 'orca/testing'
import { History } from './history'
import { macMemoryOf, parseSysctl, parseVmStat } from './memory'
import { aggregate, attribute, parseDockerPs, parseDockerStats, parseLsof, parsePs, parseTop } from './model'
import { basic, RemoteReader } from './remote'
import { run } from './sampler'
import { schedule } from './worker'

test('macOS memory counts unaccounted pages and reads swap, pressure and page size', () => {
  const vm = parseVmStat(`Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free: 100.
Pages active: 1000.
Pages inactive: 1000.
Pages speculative: 100.
Pages wired down: 1000.
Pages occupied by compressor: 800.
Anonymous pages: 1500.
File-backed pages: 600.`)
  const sys = parseSysctl('67108864\ntotal = 2048.00M  used = 512.50M  free = 1535.50M\n2\n45')
  assert.equal(sys.pressure, 'warning')
  assert.equal(sys.swapUsed, 512.5 * 2 ** 20)
  assert.equal(macMemoryOf(vm!, sys)?.used, (1500 + 1000 + 800 + 96) * 16384)
  assert.equal(parseVmStat('Pages active: 1.'), null)
  assert.equal(parseSysctl('bad').pressure, null)
})

test('cwd wins over ancestry, child inherits, Compose joins, CPU then RAM determines order', () => {
  const procs = parsePs('10 1 1-01:00:00.50 100 codex\n11 10 00:05 25 node mcp-server\n12 10 00:06 50 vite\n13 1 00:02 2 sh')
  assert.equal(procs[0].cpuSeconds, 90000.5)
  const cwds = parseLsof('p10\nfcwd\nn/a\np12\nfcwd\nn/b/src\np13\nfcwd\nn/c')
  const resolver = { rootFor: (dir: string) => dir.split('/').slice(0, 2).join('/'), exists: () => true }
  const owners = attribute(procs, cwds, resolver, '/home')
  assert.equal(owners.get(11), '/a')
  assert.equal(owners.get(12), '/b')
  const ps = parseDockerPs('abc\t/b/compose\tproject\tapi')
  const stats = parseDockerStats('abc\t35.5%\t10MiB / 1GiB')
  const containers = ps.map(c => ({ ...c, ...stats.get(c.id)! }))
  const memory = parseTop('10 2M+').footprints
  const rows = aggregate([], procs, owners, new Map([[10, 2], [11, 1], [13, 3]]), memory, containers, resolver)
  assert.deepEqual(rows.map(r => r.name), ['b', 'a', 'c'])
  assert.equal(rows[0].groups.docker?.memory, 10 * 2 ** 20)
  assert.equal(rows[0].groups['dev-server']?.memory, 50 * 1024)
  assert.equal(rows[1].groups.agent?.memory, 2 * 2 ** 20)
  assert.equal(rows[1].groups.mcp?.cpu, 1)
  assert.equal(JSON.stringify(rows).includes('mcp-server'), false)
})

test('remote discovery excludes this runtime, duplicates and malformed ids', async () => {
  const reader = new RemoteReader(async args => JSON.stringify({
    ok: true, meta: { runtimeId: 'self' },
    result: args[0] === 'environment' ? { environments: [
      { id: 'self', runtimeId: 'self' }, { id: 'a', runtimeId: 'other' },
      { id: 'b', runtimeId: 'other' }, { id: '--bad' }
    ] } : { host: { totalMemory: 100, availableMemory: 45, loadAverage1m: 2, cpuCoreCount: 8 } }
  }))
  const rows = await reader.read(new AbortController().signal)
  assert.deepEqual([...rows.keys()], ['a'])
  assert.equal(rows.get('a')?.cpu, 25)
  assert.equal(rows.get('a')?.used, 55)
  assert.equal(basic('offline').cpu, null)
})

test('trend retains peaks and leaves gaps, expires after 30 minutes', () => {
  const history = new History()
  const host = basic('remote', { loadAverage1m: 2, cpuCoreCount: 2 })
  history.update('x', host, 0)
  history.update('x', { ...host, cpu: 0 }, 10)
  assert.equal(history.update('x', host, 120000).cpuTrend.slice(-3), '█·█')
  assert.equal(history.update('x', host, 1800000).cpuTrend[0], '·')
})

test('changing sample interval replaces timer and disposal prevents late settings from reviving it', () => {
  const active = new Set<number>()
  const calls: number[] = []
  const loop = schedule(seconds => calls.push(seconds), {
    now: () => 0,
    setInterval(_fn: TimerHandler, delay = 0) { active.add(delay); return delay },
    clearInterval(id?: number) { if (id !== undefined) active.delete(id) }
  })
  loop.change(undefined)
  assert.equal(active.size, 0)
  loop.request()
  assert.deepEqual([...active], [5000])
  loop.change(2)
  assert.deepEqual([...active], [2000])
  loop.dispose()
  loop.change(15)
  assert.equal(active.size, 0)
  assert.deepEqual(calls, [5, 2])
})

test('Compose totals are capped by the Docker VM and unlabelled containers stay outside worktrees', () => {
  const procs = parsePs('1 0 00:01 100 com.apple.Virtualization.VirtualMachine')
  const base = { id: 'a', name: 'db', project: 'project', workingDir: '/w', cpu: 50, memory: 1000 }
  const rows = aggregate([], procs, new Map([[1, '@docker']]), new Map([[1, 20]]), new Map([[1, 500]]),
    [base, { ...base, id: 'b', workingDir: '' }], { rootFor: () => '/w', exists: () => true })
  assert.equal(rows.length, 1)
  assert.deepEqual(rows[0].groups.docker, { cpu: 10, memory: 250 })
})

test('idle sampling pauses after one minute without requests and resumes immediately on demand', () => {
  let now = 0
  let fire: (() => void) | undefined
  const calls: [number, boolean][] = []
  const loop = schedule((seconds, resumed) => calls.push([seconds, resumed]), {
    now: () => now,
    setInterval(fn: TimerHandler) { fire = fn as () => void; return 1 },
    clearInterval() { fire = undefined }
  })
  loop.change(60)
  assert.equal(fire, undefined)
  assert.deepEqual(calls, [])
  loop.request()
  now = 30_000
  loop.request()
  now = 60_000
  fire!()
  assert.deepEqual(calls, [[60, true], [60, false]])
  now = 120_000
  fire!()
  assert.equal(fire, undefined)
  loop.change(5)
  assert.equal(calls.length, 2)
  loop.request()
  assert.deepEqual(calls.at(-1), [5, true])
  now += 60_000
  fire!()
  assert.equal(fire, undefined)
  loop.dispose()
  loop.request()
  assert.equal(calls.length, 3)
})

test('aborting an in-flight execFile cancels the read before the process timeout', async () => {
  const controller = new AbortController()
  const start = Date.now()
  const result = run(controller.signal, '/bin/sleep', ['4'], { timeout: 10_000, allowFail: true })
  controller.abort()
  const error = await result.catch(reason => reason)
  assert.equal(error, controller.signal.reason)
  assert.ok(Date.now() - start < 3000)
})

test('lsof 還原 UTF-8 路徑，保留無效位元組和跳脫的反斜線', () => {
  const paths = parseLsof('p1\nn/a/\\xe5\\xad\\xb8\\xe7\\x94\\x9f/Eco-OS\np2\nn/中a\\xe6\\x96\\x87b\np3\nn/\\\\x41/\\x5c/\\xff\\xe5/\\q')
  assert.equal(paths.get(1), '/a/學生/Eco-OS')
  assert.equal(paths.get(2), '/中a文b')
  assert.equal(paths.get(3), '/\\x41/\\/\\xff\\xe5/\\q')
})
