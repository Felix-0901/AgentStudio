import { readFile, realpath } from 'node:fs/promises'
import { createServer, type StudioResponse } from 'node:http'
import { fileURLToPath } from 'node:url'
import type { PublicSnapshot } from '../contracts/public-snapshot'

const viewer = fileURLToPath(new URL('../../viewer/', import.meta.url))
const types = new Map([
  ['html', 'text/html; charset=utf-8'], ['js', 'text/javascript'], ['mjs', 'text/javascript'],
  ['css', 'text/css'], ['json', 'application/json'], ['png', 'image/png'], ['webp', 'image/webp'],
  ['svg', 'image/svg+xml'], ['woff2', 'font/woff2']
])

async function serveFile(path: string, res: StudioResponse) {
  try {
    // Inspect the original path before URL normalization can erase traversal segments.
    const parts = decodeURIComponent(path).slice(1).split('/')
    if (parts.some(p => !p || p.startsWith('.') || /[\\\x00-\x1f:]/.test(p))) throw Error()
    const type = types.get(/\.([a-z0-9]+)$/.exec(parts.at(-1)!)?.[1] ?? '')
    if (!type) throw Error()
    const file = viewer + parts.join('/')
    // Reject symlinks, including a symlink replacing viewer itself.
    if (await realpath(file) !== file) throw Error()
    const bytes = await readFile(file)
    res.setHeader('Content-Type', type)
    res.end(bytes)
  } catch {
    res.writeHead(404).end()
  }
}

export async function listen(port: number, snapshot: PublicSnapshot, onError: () => void) {
  let data = JSON.stringify(snapshot)
  const streams = new Set<StudioResponse>()
  const event = () => 'event: snapshot\ndata: ' + data + '\n\n'
  function broadcast(chunk: string) {
    for (const res of streams) {
      // Do not buffer an unbounded history for a stalled browser.
      if (!res.write(chunk)) res.destroy()
    }
  }

  const server = createServer((req, res) => {
    res.once('error', () => res.destroy())
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Content-Security-Policy', "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'")
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    if (req.method !== 'GET') return res.writeHead(405).end()
    if (req.headersDistinct.host?.length !== 1 ||
        (req.headers.host !== '127.0.0.1:' + port && req.headers.host !== 'localhost:' + port)) {
      return res.writeHead(403).end()
    }
    const path = req.url?.split('?', 1)[0]
    if (!path?.startsWith('/')) return res.writeHead(400).end()
    if (path === '/api/snapshot') {
      res.setHeader('Content-Type', 'application/json')
      res.end(data)
    } else if (path === '/api/events') {
      res.setHeader('Content-Type', 'text/event-stream')
      streams.add(res)
      res.once('close', () => streams.delete(res))
      res.write(event())
    } else {
      void serveFile(path === '/' ? '/index.html' : path, res)
    }
  })
  await new Promise<void>((resolve, reject) => {
    let ready = false
    server.on('error', error => {
      if (ready) onError()
      else reject(new Error(error.code === 'EADDRINUSE' ? 'port busy' : 'listen failed'))
    })
    server.listen(port, '127.0.0.1', () => {
      ready = true
      resolve()
    })
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw Error('no address')
  port = address.port
  const heartbeat = setInterval(() => broadcast(': heartbeat\n\n'), 15_000)
  return {
    address,
    publish(next: PublicSnapshot) {
      data = JSON.stringify(next)
      broadcast(event())
    },
    close() {
      clearInterval(heartbeat)
      for (const res of streams) res.end()
      streams.clear()
      return new Promise<void>(resolve => {
        server.close(resolve)
        server.closeAllConnections()
      })
    }
  }
}
