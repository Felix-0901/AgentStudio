declare module 'node:fs' {
  export const constants: { O_RDONLY: number; O_NONBLOCK: number; O_NOFOLLOW: number }
}
declare module 'node:fs/promises' {
  export function lstat(path: string): Promise<{ isSymbolicLink(): boolean }>
  export function symlink(target: string, path: string): Promise<void>
  export function open(
    path: string,
    flags: number
  ): Promise<{
    stat(): Promise<{ isFile(): boolean; size: number; mtimeMs: number; ino: number }>
    read(buffer: Uint8Array, offset: number, length: number, position: number): Promise<{ bytesRead: number }>
    close(): Promise<void>
  }>
  export function mkdtemp(prefix: string): Promise<string>
  export function mkdir(path: string, options: { recursive: true }): Promise<unknown>
  export function writeFile(path: string, data: string): Promise<void>
  export function rm(path: string, options: { recursive: true; force: true }): Promise<void>
}
declare module 'node:path' {
  export function basename(path: string): string
}
declare module 'node:os' {
  export function tmpdir(): string
}
