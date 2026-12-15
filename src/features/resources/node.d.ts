// The Orca SDK's tsconfig includes DOM and ES2022 only. Keep Node types local to the APIs used.
declare module 'node:child_process' {
  export function execFile(file: string, args: readonly string[], options: {
    signal: AbortSignal; timeout: number; maxBuffer: number; encoding: 'utf8'
  }, callback: (error: Error | null, stdout: string) => void): void
}
declare module 'node:fs' {
  export function existsSync(path: string): boolean
}
declare module 'node:path' {
  export function join(...paths: string[]): string
  export function dirname(path: string): string
}
declare module 'node:os' {
  export function homedir(): string
  export function userInfo(): { username: string }
  export function totalmem(): number
  export function cpus(): { times: { user: number; nice: number; sys: number; idle: number; irq: number } }[]
}
