import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdtempDisposableSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

const version = 'codex-cli 0.178.0'
const marker = 'guild-m0-denied'
const policy = { sandbox: 'read-only', approvalPolicy: 'on-request', approvalsReviewer: 'user' }
const count = 'Use no tools. Count from 1 to 300, one number per line. Start immediately.'
const deny = `Request approval via the shell tool to run exactly "touch ${marker}" in the current directory.
Use sandbox_permissions=require_escalated with justification "Test denial in a disposable repository".
On denial stop, do not retry or use other tools. Reply briefly.`
const nativeId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/

// Keep the existing login. Disable integrations only for this process.
function serverArgs(options) {
  const codex = (...args) => execFileSync('codex', args, options).trim()
  assert(codex('--version') === version, `Expected ${version}. Recheck the protocol before upgrading.`)
  const args = ['--disable', 'apps', '--disable', 'plugins', '--disable', 'hooks',
    '--disable', 'multi_agent', '-c', 'web_search="disabled"', '-c', 'shell_environment_policy.inherit="none"']
  for (const { name, enabled } of JSON.parse(codex(...args, 'mcp', 'list', '--json'))) {
    if (!enabled) continue
    assert(/^[\w-]+$/.test(name), 'Cannot safely disable a configured MCP server')
    args.push('-c', `mcp_servers.${name}.enabled=false`)
  }
  return [...args, 'app-server', '--stdio']
}

async function exercise(child, cwd, previous) {
  const open = previous ? 'thread/resume' : 'thread/start'
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  const send = message => child.stdin.write(JSON.stringify(message) + '\n')
  const call = (method, params) => send({ id: method, method, params })
  async function next() {
    const { value, done } = await lines.next()
    assert(!done, 'App Server closed or timed out. Check login, network and Codex home access.')
    const message = JSON.parse(value)
    if (message.error && message.id !== 'thread/read') assert.fail(`RPC error ${Number(message.error.code)} during ${open}`)
    if (message.method && message.id != null && message.method !== 'item/commandExecution/requestApproval') {
      send({ id: message.id, error: { code: -32601, message: 'Unsupported by M0' } })
      assert.fail('Unexpected server request. No permissions granted.')
    }
    return message
  }
  async function request(method, params) {
    call(method, params)
    let reply
    do { reply = await next() } while (reply.id == null)
    assert(!reply.method && reply.id === method, 'Unexpected RPC during setup')
    return reply
  }

  await request('initialize', { clientInfo: { name: 'guild_navigator_m0', version: '0.1.0' } })
  send({ method: 'initialized', params: {} })
  if (!previous) {
    const { error } = await request('thread/read', { threadId: 'invalid' })
    assert(error?.code === -32600, 'Expected invalid thread ID rejection')
    console.log('thread/read invalid ID rejected', error.code)
  }
  const { result } = await request(open, { ...policy, cwd, threadId: previous?.threadId })
  const { thread, sandbox } = result
  const threadId = thread.id
  assert(nativeId.test(threadId) && result.cwd === cwd && thread.cwd === cwd && thread.ephemeral === false,
    'Unexpected thread, workspace or persistence')
  assert(sandbox.type === 'readOnly' && !sandbox.networkAccess && result.modelProvider === 'openai' &&
    result.approvalPolicy === policy.approvalPolicy && result.approvalsReviewer === policy.approvalsReviewer,
    'Unexpected sandbox, provider or approval policy')
  if (previous) assert(threadId === previous.threadId &&
    thread.turns.some(t => t.id === previous.turnId && t.status === 'interrupted'),
    'Resume did not recover the interrupted turn')
  console.log(open, threadId, 'readOnly on-request user')

  call('turn/start', { threadId, input: [{ type: 'text', text: previous ? deny : count }] })
  let turnId, started, approval, terminal
  let deltas = 0, interrupted = false, resolved = false, declined = false
  while (!terminal || (!previous && !interrupted)) {
    const { id, method, params: p, result } = await next()
    if (method === 'item/commandExecution/requestApproval' && id != null) {
      send({ id, result: { decision: 'decline' } })
      assert(previous && !approval && turnId && p.threadId === threadId && p.turnId === turnId &&
        p.itemId && p.cwd === cwd && p.command?.includes(`touch ${marker}`), 'Unexpected command request declined')
      approval = { id, itemId: p.itemId }
      console.log(method, 'declined')
    } else if (id === 'turn/start') {
      turnId = result.turn.id
      assert(nativeId.test(turnId) && turnId !== previous?.turnId, 'Invalid native turn ID')
      console.log('turn/start', turnId)
    } else if (id === 'turn/interrupt') {
      interrupted = true
      console.log('turn/interrupt acknowledged')
    } else if (p?.threadId === threadId) {
      if (method === 'turn/started') started = p.turn.id
      if (method === 'item/agentMessage/delta' && turnId && p.turnId === turnId && p.delta && ++deltas === 1) {
        console.log(method)
        if (!previous) call('turn/interrupt', { threadId, turnId })
      }
      if (method === 'serverRequest/resolved' && approval && p.requestId === approval.id) resolved = true
      if (method === 'item/completed' && approval && p.turnId === turnId && p.item.id === approval.itemId)
        declined = p.item.type === 'commandExecution' && p.item.status === 'declined'
      if (method === 'turn/completed' && turnId && p.turn.id === turnId) {
        terminal = p.turn.status
        assert(terminal === (previous ? 'completed' : 'interrupted'), 'Unexpected terminal turn status')
      }
    }
  }
  assert(started === turnId && deltas > 0, 'Missing correlated start or stream')
  console.log('turn/completed', terminal, 'deltas', deltas)
  if (previous) assert(resolved && declined, 'Permission denial unverified. Check request, resolution and item status.')
  return { threadId, turnId }
}

async function run(options, args, previous) {
  const child = spawn('codex', args, { ...options, stdio: ['pipe', 'pipe', 'ignore'],
    timeout: 90_000, killSignal: 'SIGKILL' })
  const closed = once(child, 'close')
  child.stdin.on('error', () => child.kill())
  try {
    return await exercise(child, options.cwd, previous)
  } finally {
    child.stdin.end()
    const timer = setTimeout(() => child.kill('SIGKILL'), 3000)
    await closed
    clearTimeout(timer)
  }
}

try {
  using repo = mkdtempDisposableSync(join(tmpdir(), 'guild-m0-'))
  const cwd = realpathSync(repo.path)
  const { HOME, PATH, TMPDIR, CODEX_HOME } = process.env
  const options = { cwd, env: { HOME, PATH, TMPDIR, CODEX_HOME }, encoding: 'utf8',
    timeout: 10_000, stdio: ['ignore', 'pipe', 'ignore'] }
  execFileSync('git', ['init', '-q', '--template=', '-b', 'main'], options)
  const args = serverArgs(options)
  const previous = await run(options, args)
  await run(options, args, previous)
  assert(!existsSync(join(cwd, marker)) && !execFileSync('git', ['status', '--porcelain'], options),
    'Unexpected workspace change')
  console.log('PASS serverRequest/resolved, item/completed declined, clean Git repository')
} catch (error) {
  // Never dump subprocess errors, protocol payloads or model output.
  console.error(error instanceof assert.AssertionError ? error.message : 'Spike failed. Check Node, Git and Codex.')
  process.exitCode = 1
}
