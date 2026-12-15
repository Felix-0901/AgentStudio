// 共用（主管維護）：外掛背景程式呼叫 Orca CLI 時使用的執行檔路徑。
// Orca worker 的 PATH 不一定包含 Orca CLI，所以依序找常見安裝位置。
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const CANDIDATES = [
  '/Applications/Orca.app/Contents/Resources/bin/orca',
  join(homedir(), 'Applications/Orca.app/Contents/Resources/bin/orca'),
  '/opt/homebrew/bin/orca',
  '/usr/local/bin/orca'
]

/** 找到的第一個 Orca CLI 絕對路徑；都找不到時回傳 'orca'（交給 PATH）。 */
export const ORCA_CLI: string = CANDIDATES.find((path) => existsSync(path)) ?? 'orca'
