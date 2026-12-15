// Adapted from brodesigns/orca-session-check @ bb2f77a243cbace5cd3ef120475c281a67b925ae (MIT, licenses/session-check.txt)
import { execFile } from 'node:child_process'
import { readdir } from 'node:fs/promises'
import { inspect, operationFrom, reasons } from './git'

declare const process: { env: Record<string, string | undefined> }
/**
 * Flags for every git call. A repository is not trusted: its config can start programs
 * (core.fsmonitor), so this plugin switches that off. filter.<name>.clean/smudge/process
 * cannot be switched off with a fixed flag, see `filterOverrides`.
 */
export const GIT_FLAGS: readonly string[] = [
  '--no-optional-locks',
  '-c', 'core.fsmonitor=false',
  '-c', 'core.hooksPath=/dev/null',
  '-c', 'core.untrackedCache=false',
  // .gitattributes of the worktree must not pick a filter (see GIT_ATTR_SOURCE in gitEnv)
  '-c', 'core.attributesFile=/dev/null',
  '-c', 'status.showUntrackedFiles=normal',
  // A signature check starts gpg.program of the repository (log, stash list)
  '-c', 'log.showSignature=false',
  // A partial clone fetches missing objects by itself: that starts uploadpack or ssh commands and is network
  '-c', 'protocol.allow=never',
  '-c', 'protocol.file.allow=never',
  '-c', 'protocol.ssh.allow=never',
  '-c', 'protocol.git.allow=never',
  '-c', 'protocol.http.allow=never',
  '-c', 'protocol.https.allow=never',
  '-c', 'protocol.ext.allow=never'
]

/** Arguments of `git config` that list the names of all filter drivers (reads only) */
export const FILTER_LIST_ARGS: readonly string[] = [
  'config', '-z', '--name-only', '--get-regexp',
  '^(filter\\..*\\.(clean|smudge|process)|extensions\\.partialclone|remote\\..*\\.(promisor|partialclonefilter))$'
]

const FILTER_KEY = /^filter\.(.+)\.(clean|smudge|process)$/i
// The key goes into `-c key=`: no "=", no control characters, no spaces
const SAFE_KEY = /^[\x21-\x3c\x3e-\x7e]+$/

const PARTIAL_KEY = /^(extensions\.partialclone|remote\..+\.(promisor|partialclonefilter))$/i

export type FilterOverrides = {
  /** A partial clone (missing objects are fetched on demand): such a repository is not scanned */
  partial: boolean
  /** `-c` pairs that empty every filter command and the "required" flag */
  args: string[]
  /** A driver name that cannot be passed safely: the repository must not be scanned */
  unsafe: boolean
}

/** Turns the output of FILTER_LIST_ARGS into `-c filter.x.clean=` style overrides */
export function filterOverrides(listOutput: string): FilterOverrides {
  const drivers = new Set<string>()
  let unsafe = false
  let partial = false
  for (const key of listOutput.split(/[\0\n]/)) {
    if (!key) continue
    if (PARTIAL_KEY.test(key)) partial = true
    const m = FILTER_KEY.exec(key)
    if (!m) continue
    if (!SAFE_KEY.test(key)) {
      unsafe = true
      continue
    }
    drivers.add(m[1])
  }
  const args: string[] = []
  for (const name of drivers) {
    for (const part of ['clean', 'smudge', 'process']) args.push('-c', `filter.${name}.${part}=`)
    args.push('-c', `filter.${name}.required=false`)
  }
  return { args, unsafe, partial }
}

/** Full argument list for one git call in `path` */
export function gitArgs(path: string, overrides: readonly string[], sub: readonly string[]): string[] {
  return [...GIT_FLAGS, ...overrides, '-C', path, ...sub]
}

/** A workspace path must be absolute, plain and must not look like an option */
export function isSafePath(path: unknown): path is string {
  return typeof path === 'string' && path.length > 0 && path.length < 4096 && path.startsWith('/') && !path.includes('\0')
}
/** Only what git needs. Nothing else of the environment (GIT_EXTERNAL_DIFF, GIT_PAGER, GIT_DIR, GIT_SSH, ...) is passed on. */
export function gitEnv(source: Record<string, string | undefined> = process.env): Record<string, string> {
  const env: Record<string, string> = {
    GIT_OPTIONAL_LOCKS: '0',
    GIT_TERMINAL_PROMPT: '0',
    LC_ALL: 'C',
    // git 2.44 and newer: never fetch missing objects by itself (older ones rely on the protocol flags)
    GIT_NO_LAZY_FETCH: '1',
    // git 2.40 and newer: read attributes from the empty tree, not from the worktree or the index. A checkout
    // during a scan could otherwise bring a .gitattributes that names a filter the override list did not know.
    GIT_ATTR_SOURCE: '4b825dc642cb6eb9a060e54bf8d69288fbee4904'
  }
  for (const key of ['PATH', 'HOME', 'USER', 'LOGNAME', 'TMPDIR', 'SystemRoot']) {
    const v = source[key]
    if (typeof v === 'string') env[key] = v
  }
  return env
}

export async function scan(path: string, signal: AbortSignal) {
  if (!isSafePath(path)) throw new Error('工作區路徑無效')
  const overrides: string[] = []
  const run = (args: readonly string[], allowMissing = false) => new Promise<string>((resolve, reject) => {
    execFile('/usr/bin/git', gitArgs(path, overrides, args),
      { signal, env: gitEnv(), timeout: 8000, maxBuffer: 16 * 1024 * 1024 }, (error, stdout) => {
        if (error && !(allowMissing && error.code === 1)) return reject(error)
        resolve(stdout)
      })
  })
  const filters = filterOverrides(await run(FILTER_LIST_ARGS, true))
  if (filters.unsafe || filters.partial) throw new Error('不支援的 Git 設定')
  overrides.push(...filters.args)
  const status = await run(['status', '--porcelain=v2', '--branch', '--ahead-behind', '--show-stash',
    '-z', '--untracked-files=all', '--ignore-submodules=dirty'])
  const info = inspect(status, await run(['ls-files', '--stage', '-z']))
  const dir = (await run(['rev-parse', '--absolute-git-dir'])).trimEnd()
  if (!isSafePath(dir)) throw new Error('Git 目錄無效')
  return { reasons: reasons(info, operationFrom(await readdir(dir))), secrets: info.secrets.slice(0, 3) }
}
