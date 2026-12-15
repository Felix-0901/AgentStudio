// Adapted from brodesigns/orca-session-check @ bb2f77a243cbace5cd3ef120475c281a67b925ae (MIT, licenses/session-check.txt)
declare module 'node:child_process' {
  export function execFile(
    file: string, args: readonly string[],
    options: { signal: AbortSignal; env?: Record<string, string>; timeout: number; maxBuffer: number },
    callback: (error: (Error & { code?: number | string }) | null, stdout: string) => void
  ): unknown
}
declare module 'node:fs/promises' {
  export function readdir(path: string): Promise<string[]>
}
