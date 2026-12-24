import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { openSession, Rejected } from './src/session.mjs'
import { digest } from './src/workspace.mjs'

const files = new Map([['/', ['index.html', 'text/html']], ['/app.js', ['app.js', 'text/javascript']],
  ['/style.css', ['style.css', 'text/css']]])
const nonce = () => randomBytes(32).toString('hex')
const lives = 8 * 60 * 60 * 1000

async function body(req) {
  if (req.headers['content-type'] !== 'application/json') throw new Rejected('JSON required', 415)
  let buffer = ''
  req.setEncoding('utf8')
  for await (const part of req) {
    buffer += part
    if (buffer.length > 20000) throw new Rejected('Request too large', 413)
  }
  try {
    const value = JSON.parse(buffer)
    if (value && typeof value === 'object' && !Array.isArray(value)) return value
  } catch {}
  throw new Rejected('Invalid body', 400)
}

export function web(session, { key, origin, owner }) {
  if (typeof key !== 'string' || !/^[a-f0-9]{48,128}$/.test(key)) throw Error('Invalid key')
  const remote = !!origin
  if (remote !== !!owner || (remote && (!/^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.ts\.net$/.test(origin) ||
      !/^[^\s,]+$/.test(owner)))) throw Error('Invalid tailnet configuration')
  const logins = new Map(), streams = new Set()
  const cookie = remote ? '__Host-guild' : 'guild'
  const flags = '; Path=/; HttpOnly; SameSite=Strict' + (remote ? '; Secure' : '')
  let failures = 0, reset = 0
  const server = createServer({ requestTimeout: 15000, headersTimeout: 10000 }, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'")
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    const reply = (code, data) => {
      res.writeHead(code, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(data))
    }
    const deny = () => reply(403, { error: 'Forbidden' })
    try {
      const expected = origin || 'http://127.0.0.1:' + server.address().port
      const h = req.headers
      if (h.host !== new URL(expected).host || (remote && h['tailscale-user-login'] !== owner)) return deny()
      const url = new URL(req.url, expected)
      if (url.origin !== expected) return deny()
      const route = url.pathname
      // Android links can arrive from another app. Only the public shell can be navigated to.
      const navigation = req.method === 'GET' && req.url === '/' &&
        h['sec-fetch-mode'] === 'navigate' && h['sec-fetch-dest'] === 'document'
      if (!navigation && ((h.origin && h.origin !== expected) || h['sec-fetch-site'] === 'cross-site')) return deny()
      if (req.method === 'GET' && files.has(route)) {
        const [name, type] = files.get(route)
        const content = readFileSync(new URL('./public/' + name, import.meta.url))
        res.writeHead(200, { 'Content-Type': type + '; charset=utf-8' })
        return res.end(content)
      }
      const post = req.method === 'POST'
      if (post && h.origin !== expected) return deny()
      if (post && route === '/api/login') {
        if (Date.now() >= reset) { failures = 0; reset = Date.now() + 60000 }
        if (failures >= 10) return reply(429, { error: 'Wait one minute and retry.' })
        const input = await body(req)
        if (typeof input.key !== 'string' ||
            !timingSafeEqual(Buffer.from(digest(input.key)), Buffer.from(digest(key)))) {
          failures++
          return deny()
        }
        const id = nonce()
        if (logins.size >= 8) logins.delete(logins.keys().next().value)
        logins.set(id, { csrf: nonce(), expires: Date.now() + lives })
        res.setHeader('Set-Cookie', cookie + '=' + id + flags)
        return reply(200, {})
      }
      const id = h.cookie?.split(/; */).find(pair => pair.startsWith(cookie + '='))?.slice(cookie.length + 1)
      const valid = () => logins.get(id)?.expires > Date.now()
      if (!valid()) return reply(401, { error: 'Sign in again.' })
      const { csrf } = logins.get(id)
      if (post) {
        if (h['x-csrf-token'] !== csrf) return deny()
        if (route === '/api/logout') {
          logins.delete(id)
          for (const stream of streams) if (stream.id === id) stream.res.end()
          res.setHeader('Set-Cookie', cookie + '=' + flags + '; Max-Age=0')
          return reply(200, {})
        }
        if (route === '/api/command') {
          const input = await body(req)
          if (!valid()) return deny()
          return reply(200, session.command(input) || { accepted: true })
        }
      }
      if (req.method === 'GET' && route === '/api/state')
        return reply(200, { ...session.snapshot(), csrf, remote })
      const image = /^\/api\/preview\/([a-f0-9-]{36})\/((?:mobile|desktop)(?:-after)?)\.png$/.exec(route)
      if (req.method === 'GET' && image) {
        const png = session.screenshot(image[1], image[2])
        if (!png) return reply(404, { error: 'Capture unavailable' })
        res.writeHead(200, { 'Content-Type': 'image/png' })
        return res.end(png)
      }
      if (req.method === 'GET' && route === '/api/events') {
        if (streams.size >= 24) return reply(429, { error: 'Too many streams' })
        const since = Number(h['last-event-id'] ?? url.searchParams.get('after') ?? 0)
        if (!Number.isSafeInteger(since) || since < 0) return deny()
        const rows = session.replay(since)
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no' })
        const stream = { id, res }
        streams.add(stream)
        const write = data => {
          if (!valid() || res.writableLength > 256000) return res.end()
          res.write(data + '\n\n')
        }
        const emit = (seq, event) => write('id: ' + seq + '\ndata: ' + JSON.stringify(event))
        const pulse = () => write('event: pulse\ndata: ' + Date.now())
        res.on('close', () => {
          clearInterval(timer)
          session.changes.off('event', emit)
          streams.delete(stream)
        })
        const timer = setInterval(pulse, 12000)
        session.changes.on('event', emit)
        if (rows.length > 300) write('event: reset\ndata: refresh')
        else for (const row of rows) emit(row.seq, JSON.parse(row.json))
        pulse()
        return
      }
      reply(404, { error: 'Unknown route' })
    } catch (e) {
      if (res.headersSent) return res.end()
      if (e instanceof Rejected) return reply(e.status, { error: e.message })
      reply(500, { error: 'Request failed. Verify the workspace on the Mac.' })
    }
  })
  return server
}

if (import.meta.main) {
  process.umask(0o077)
  const { GUILD_KEY: key, GUILD_ORIGIN: origin, GUILD_OWNER: owner } = process.env
  delete process.env.GUILD_KEY
  if (process.argv.length !== 3 || !/^[a-f0-9]{48,128}$/.test(key || '')) {
    console.error('Set GUILD_KEY with openssl rand -hex 24 and run node server.mjs /canonical/trusted/repo')
    process.exit(1)
  }
  try {
    const session = openSession(process.argv[2])
    const server = web(session, { key, origin, owner })
    server.on('error', () => { console.error('Could not bind to loopback port 4731.'); process.exit(1) })
    server.listen(4731, '127.0.0.1', () => console.log('Guild-Navigator ready on loopback port 4731.'))
  } catch {
    console.error('Startup refused. Check the trusted Git root, tracked files, private storage, existing writer and tailnet settings.')
    process.exitCode = 1
  }
}
