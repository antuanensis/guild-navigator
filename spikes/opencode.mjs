import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync, mkdtempDisposableSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

// Probe the installed protocols without loading the owner's providers or prompting a model.
using home = mkdtempDisposableSync(join(tmpdir(), 'guild-opencode-'))
const HOME = realpathSync(home.path)
const cwd = join(HOME, 'repo')
const password = randomBytes(32).toString('hex')
const env = { HOME, TMPDIR: HOME, PATH: process.env.PATH, OPENCODE_SERVER_PASSWORD: password,
  OPENCODE_DISABLE_AUTOUPDATE: 'true', OPENCODE_DISABLE_MODELS_FETCH: 'true' }
mkdirSync(cwd)
execFileSync('git', ['init', '-q', '--template='], { cwd, env, stdio: 'ignore', timeout: 5000 })

async function probe(args, check) {
  const child = spawn('opencode', [...args, '--pure'], { cwd, env, stdio: ['pipe', 'pipe', 'ignore'],
    timeout: 30_000, killSignal: 'SIGKILL' })
  const closed = once(child, 'close')
  try {
    await check(createInterface({ input: child.stdout }), child.stdin)
  } finally {
    child.kill()
    await closed
  }
}

await probe(['acp', '--cwd', cwd], async (lines, input) => {
  const send = (id, method, params) => input.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
  send(1, 'initialize', { protocolVersion: 1, clientCapabilities: {} })
  for await (const line of lines) {
    const { id, result, error, method } = JSON.parse(line)
    if (id == null) continue
    assert(!error && !method, 'Unexpected ACP request or error')
    if (id === 1) {
      assert(result.agentInfo.version === '1.19.4' && result.protocolVersion === 1 && result.agentCapabilities.loadSession)
      console.log('ACP v1 loadSession', Object.keys(result.agentCapabilities.sessionCapabilities))
      send(2, 'session/new', { cwd, mcpServers: [] })
    } else if (id === 2) {
      assert(result.sessionId)
      console.log('session/new options', result.configOptions.map(o => o.id))
      send(3, 'session/load', { sessionId: result.sessionId, cwd, mcpServers: [] })
    } else if (id === 3 && result) return console.log('session/load OK')
  }
  assert.fail('ACP closed before session/load')
})

await probe(['serve', '--hostname', '127.0.0.1', '--port', '0'], async lines => {
  for await (const line of lines) {
    const base = line.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0]
    if (!base) continue
    const get = (path, headers) => fetch(base + path, { headers, redirect: 'error', signal: AbortSignal.timeout(3000) })
    assert((await get('/session')).status === 401, 'Missing HTTP authentication')
    const headers = { authorization: 'Basic ' + Buffer.from('opencode:' + password).toString('base64') }
    assert((await (await get('/global/health', headers)).json()).version === '1.19.4')
    const { paths, components } = await (await get('/doc', headers)).json()
    const session = '/api/session/{sessionID}/'
    assert(paths[session + 'event'].get.responses[200].content['text/event-stream'])
    assert(paths[session + 'history'].get && paths[session + 'interrupt'].post && paths[session + 'prompt'].post)
    assert(paths[session + 'permission/{requestID}/reply'].post && paths[session + 'model'].post)
    console.log('HTTP 401, authenticated health and OpenAPI OK', Object.keys(paths).length, 'paths')
    console.log('Permission replies', components.schemas.PermissionV2Reply.enum)
    console.log('Model fields', components.schemas.ModelRef.required)
    return
  }
  assert.fail('No loopback listener reported')
})
