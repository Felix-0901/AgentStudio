// MIT · mswdev/orca-fleet-monitor @ eff8516be9966ece9137d490ba31e1e1da66e6da
// A Mac's memory as Activity Monitor counts it, from one `vm_stat` and one `sysctl -n` per reading.
//
// Activity Monitor (macOS 26, Apple silicon; checked against its Memory tab, within 0.02 GB):
//   Memory Used   = Anonymous pages + Pages wired down + Pages occupied by compressor
//                   + (hw.memsize − (free + active + inactive + speculative + wired + compressor))
//                   (the last term is physical memory no page count accounts for; it is counted
//                   with wired here)
//   Cached Files  = File-backed pages + Pages purgeable
//   Swap Used     = the `used` figure of `vm.swapusage`
// Pages are `vm_stat`'s own page size (its header: 16384 on Apple silicon, 4096 on Intel).
//
// The kernel's own judgement of memory pressure, readable without privileges:
//   kern.memorystatus_vm_pressure_level  1 normal, 2 warning, 4 critical (Activity Monitor's
//                                        green, yellow and red)
//   kern.memorystatus_level              percent of memory still available
//
// Everything here is parsed defensively: a field that is missing or out of shape is left out
// (or the whole reading is, when the formula would need it), never guessed.
export const VM_STAT_PATH = '/usr/bin/vm_stat'
export const SYSCTL_PATH = '/usr/sbin/sysctl'
export const SYSCTL_NAMES = ['hw.memsize', 'vm.swapusage', 'kern.memorystatus_vm_pressure_level', 'kern.memorystatus_level'] as const
const MAX_OUTPUT_BYTES = 64 * 1024

/** `vm_stat` page counts; the optional ones are 0 (or null) when the line is missing. */
export type VmStat = {
  pageSize: number
  free: number
  active: number
  inactive: number
  speculative: number
  throttled: number
  wired: number
  purgeable: number
  fileBacked: number
  anonymous: number
  compressor: number
  swapIns: number | null
  swapOuts: number | null
}

/** `vm_stat` line labels, exactly (several others look alike: "Pages stored in compressor" is how
 *  much was compressed, not the memory it takes; "Pages purged" and "Pageouts" are counters). */
const VM_FIELDS: Record<string, keyof Omit<VmStat, 'pageSize'>> = {
  'Pages free': 'free',
  'Pages active': 'active',
  'Pages inactive': 'inactive',
  'Pages speculative': 'speculative',
  'Pages throttled': 'throttled',
  'Pages wired down': 'wired',
  'Pages purgeable': 'purgeable',
  'File-backed pages': 'fileBacked',
  'Anonymous pages': 'anonymous',
  'Pages occupied by compressor': 'compressor',
  Swapins: 'swapIns',
  Swapouts: 'swapOuts'
}
const VM_REQUIRED = ['free', 'active', 'inactive', 'speculative', 'wired', 'fileBacked', 'anonymous', 'compressor'] as const

/** `vm_stat`'s output, or null when it lacks the page size or any count the formula needs. */
export function parseVmStat(text: unknown): VmStat | null {
  if (typeof text !== 'string' || text.length > MAX_OUTPUT_BYTES) return null
  const header = /page size of (\d+) bytes/.exec(text)
  const pageSize = header ? Number(header[1]) : Number.NaN
  // A power of two between 1 KiB and 1 MiB: 4096 (Intel) and 16384 (Apple silicon) in practice.
  if (!Number.isSafeInteger(pageSize) || pageSize < 1024 || pageSize > 1024 * 1024 || (pageSize & (pageSize - 1)) !== 0) return null
  const found: Partial<Record<keyof Omit<VmStat, 'pageSize'>, number>> = {}
  for (const line of text.split('\n')) {
    const match = /^\s*"?([A-Za-z][A-Za-z -]*?)"?:\s+(\d+)\.?\s*$/.exec(line)
    if (!match) continue
    const key = Object.hasOwn(VM_FIELDS, match[1]!) ? VM_FIELDS[match[1]!] : undefined
    const value = Number(match[2])
    if (key && found[key] === undefined && Number.isSafeInteger(value)) found[key] = value
  }
  if (VM_REQUIRED.some((key) => found[key] === undefined)) return null
  return {
    pageSize,
    free: found.free!,
    active: found.active!,
    inactive: found.inactive!,
    speculative: found.speculative!,
    throttled: found.throttled ?? 0,
    wired: found.wired!,
    purgeable: found.purgeable ?? 0,
    fileBacked: found.fileBacked!,
    anonymous: found.anonymous!,
    compressor: found.compressor!,
    swapIns: found.swapIns ?? null,
    swapOuts: found.swapOuts ?? null
  }
}

export type SysctlMemory = {
  memsize: number | null
  swapUsed: number | null
  swapTotal: number | null
  pressure: PressureLevel | null
  availablePercent: number | null
}

const UNIT: Record<string, number> = { '': 1, K: 2 ** 10, M: 2 ** 20, G: 2 ** 30, T: 2 ** 40, P: 2 ** 50 }
const SWAP_LINE = /^total = ([\d.]+)([KMGTP]?)\s+used = ([\d.]+)([KMGTP]?)\s+free = ([\d.]+)([KMGTP]?)/
const INTEGER = /^\d{1,20}$/

function swapUsage(line: string): { used: number; total: number } | null {
  const m = SWAP_LINE.exec(line)
  if (!m) return null
  const bytes = (value: string, unit: string): number => Number(value) * (UNIT[unit] ?? Number.NaN)
  const total = bytes(m[1]!, m[2]!)
  const used = bytes(m[3]!, m[4]!)
  if (!Number.isFinite(total) || !Number.isFinite(used) || total < 0 || used < 0 || used > total * 1.001 + 1) return null
  return { used: Math.round(Math.min(used, total)), total: Math.round(total) }
}

function pressureOf(value: number | null): PressureLevel | null {
  return value === 1 ? 'normal' : value === 2 ? 'warning' : value === 4 ? 'critical' : null
}

/**
 * `sysctl -n hw.memsize vm.swapusage kern.memorystatus_vm_pressure_level kern.memorystatus_level`.
 * With `-n` the lines carry no names, and a name this macOS does not know is skipped (sysctl then
 * exits 1 with the rest printed), so each line is placed by its shape around the swap line. What
 * cannot be placed for certain is left out. `osTotal` (os.totalmem(), the same figure) checks
 * `hw.memsize`.
 */
export function parseSysctl(text: unknown, osTotal = 0): SysctlMemory {
  const none: SysctlMemory = { memsize: null, swapUsed: null, swapTotal: null, pressure: null, availablePercent: null }
  if (typeof text !== 'string' || text.length > MAX_OUTPUT_BYTES) return none
  const lines = text.split('\n').map((line) => line.trim()).filter(Boolean)
  const int = (line: string | undefined): number | null => (line !== undefined && INTEGER.test(line) ? Number(line) : null)
  const swapAt = lines.findIndex((line) => SWAP_LINE.test(line))
  let memsize: number | null = null
  let level: number | null = null
  let available: number | null = null
  let swap: { used: number; total: number } | null = null
  if (swapAt !== -1) {
    swap = swapUsage(lines[swapAt]!)
    const before = lines.slice(0, swapAt)
    const after = lines.slice(swapAt + 1)
    if (before.length === 1) memsize = int(before[0])
    // Both pressure lines, or neither: one alone could be either.
    if (after.length === 2) [level, available] = [int(after[0]), int(after[1])]
  } else if (lines.length === 3) {
    // No swap line: the three numbers are still in order.
    ;[memsize, level, available] = lines.map((line) => int(line)) as [number | null, number | null, number | null]
  }
  if (memsize !== null && (!Number.isSafeInteger(memsize) || memsize < 2 ** 26)) memsize = null
  if (memsize !== null && osTotal > 0 && Math.abs(memsize - osTotal) > osTotal * 0.01) memsize = null
  return {
    memsize,
    swapUsed: swap?.used ?? null,
    swapTotal: swap?.total ?? null,
    pressure: pressureOf(level),
    availablePercent: available !== null && available >= 0 && available <= 100 ? available : null
  }
}

/** The figures without rates (those need the previous reading), or null when the page counts
 *  cannot be right for this much memory (more pages than RAM: a wrong page size, say). */
export function macMemoryOf(vm: VmStat, sys: SysctlMemory, osTotal = 0) {
  const total = sys.memsize ?? (Number.isSafeInteger(osTotal) && osTotal >= 2 ** 26 ? osTotal : null)
  if (total === null) return null
  const ps = vm.pageSize
  const counted = (vm.free + vm.active + vm.inactive + vm.speculative + vm.wired + vm.compressor) * ps
  if (!Number.isFinite(counted) || counted > total * 1.02) return null
  const unaccounted = Math.max(0, total - counted)
  const app = vm.anonymous * ps
  const wired = vm.wired * ps + unaccounted
  const compressed = vm.compressor * ps
  return {
    total,
    used: Math.min(total, app + wired + compressed),
    app: Math.min(total, app),
    wired: Math.min(total, wired),
    compressed: Math.min(total, compressed),
    cached: Math.min(total, (vm.fileBacked + vm.purgeable) * ps),
    swapUsed: sys.swapUsed,
    swapTotal: sys.swapTotal,
    pressure: sys.pressure,
    availablePercent: sys.availablePercent,
    pageSize: ps
  }
}
export type PressureLevel = 'normal' | 'warning' | 'critical'
