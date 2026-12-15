// Orca's generated tsconfig doesn't include @types/node. Only declare the Node APIs used here.
declare module 'node:child_process' {
  export function execFile(file: string, args: string[],
    options: { signal: AbortSignal; encoding: 'utf8'; timeout: number; maxBuffer: number },
    callback: (error: { code?: string | number } | null, stdout: string) => void): unknown
}
declare module 'node:fs/promises' {
  export function realpath(path: string | URL): Promise<string>
  export function readFile(path: string): Promise<Uint8Array>
}
declare module 'node:url' {
  export function fileURLToPath(url: URL): string
}
declare module 'node:http' {
  interface StudioRequest {
    url?: string
    method?: string
    headers: { host?: string }
    headersDistinct: { host?: string[] }
  }
  interface StudioResponse {
    setHeader(key: string, value: string): void
    writeHead(status: number): StudioResponse
    write(chunk: string): boolean
    end(body?: string | Uint8Array): void
    destroy(): void
    once(event: 'close' | 'error', callback: () => void): void
  }
  export function createServer(handler: (req: StudioRequest, res: StudioResponse) => void): {
    listen(port: number, host: string, callback: () => void): void
    address(): { port: number; address: string } | string | null
    on(event: 'error', callback: (error: { code?: string }) => void): void
    close(callback: () => void): void
    closeAllConnections(): void
  }
  export function get(options: { hostname: string; port: number; path: string; headers?: { host: string } },
    callback: (res: { statusCode: number; resume(): void }) => void): { on(event: 'error', cb: (error: unknown) => void): void }
}
