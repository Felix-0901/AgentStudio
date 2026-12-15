// Adapted from brodesigns/orca-session-check @ bb2f77a243cbace5cd3ef120475c281a67b925ae (MIT, licenses/session-check.txt)
import { isSensitive } from './sensitive'

export function inspect(status: string, index: string) {
  let ahead: number | null = null
  let upstream = false
  let dirty = 0
  let stash = 0
  let submodules = false
  const secrets = new Set<string>()
  const check = (path: string) => {
    if (isSensitive(path)) secrets.add(path.replace(/[\x00-\x1f]/g, ' ').slice(0, 160))
  }
  // Porcelain v2 with -z keeps spaces and newlines in filenames intact. Git excludes ignored untracked files.
  const parts = status.split('\0')
  for (let i = 0; i < parts.length; i++) {
    const line = parts[i]
    if (line.startsWith('# branch.upstream ')) upstream = true
    const ab = /^# branch\.ab \+(\d+) -\d+$/.exec(line)
    if (ab) ahead = Number(ab[1])
    if (line.startsWith('# stash ')) stash = Number(line.slice(8))
    if (/^[12u?] /.test(line)) dirty++
    if (line.startsWith('? ')) check(line.slice(2))
    if (line.startsWith('2 ')) i++
  }
  // Tracked files stay exposed even after adding an ignore rule.
  for (const record of index.split('\0')) {
    if (record.startsWith('160000 ')) submodules = true
    if (record) check(record.slice(record.indexOf('\t') + 1))
  }
  return { dirty, ahead: upstream ? ahead : null, stash, secrets: [...secrets], submodules }
}

export function reasons(info: ReturnType<typeof inspect>, operation: string | null) {
  const out = []
  if (info.dirty) out.push(info.dirty + ' 個檔案未提交')
  if (info.ahead === null) out.push('未推送數未知')
  else if (info.ahead) out.push(info.ahead + ' 筆未推送')
  if (info.stash) out.push('儲存庫共 ' + info.stash + ' 筆 stash')
  if (operation) out.push(operation + ' 進行中')
  if (info.submodules) out.push('子模組需另查')
  if (info.secrets.length) out.push('疑似機密檔案 ' + info.secrets.length + ' 個')
  return out
}

/** Marker files in the git dir (a worktree has its own) that tell an operation is running */
export function operationFrom(entries: readonly string[]): string | null {
  const has = (n: string) => entries.includes(n)
  if (has('rebase-merge') || has('rebase-apply')) return 'rebase'
  if (has('MERGE_HEAD')) return 'merge'
  if (has('CHERRY_PICK_HEAD')) return 'cherry-pick'
  if (has('REVERT_HEAD')) return 'revert'
  if (has('BISECT_LOG')) return 'bisect'
  return null
}
