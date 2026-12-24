import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { randomUUID } from 'node:crypto'
import { serverArgs } from './launch.mjs'
import { redact, verify } from './workspace.mjs'

const native = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
const policy = { sandbox: 'workspace-write', approvalPolicy: 'on-request', approvalsReviewer: 'user' }

export function launch(cwd) {
  const { HOME, PATH, TMPDIR, CODEX_HOME } = process.env
  const options = { cwd, env: { HOME, PATH, TMPDIR, CODEX_HOME }, encoding: 'utf8',
    timeout: 10000, stdio: ['ignore', 'pipe', 'ignore'] }
  const args = serverArgs(options)
  args.unshift('-c', 'sandbox_workspace_write.network_access=false',
    '-c', 'sandbox_workspace_write.exclude_slash_tmp=true',
    '-c', 'sandbox_workspace_write.exclude_tmpdir_env_var=true',
    '-c', 'sandbox_workspace_write.writable_roots=[]')
  return spawn('codex', args, { ...options, stdio: ['pipe', 'pipe', 'ignore'],
    timeout: 600000, killSignal: 'SIGKILL' })
}

export function checkPolicy(result, cwd, threadId) {
  const { thread, sandbox } = result
  if (!native.test(thread.id) || (threadId && threadId !== thread.id) ||
      thread.ephemeral !== false || thread.cwd !== cwd || result.cwd !== cwd ||
      result.modelProvider !== 'openai' || result.approvalPolicy !== policy.approvalPolicy ||
      result.approvalsReviewer !== policy.approvalsReviewer || sandbox.type !== 'workspaceWrite' ||
      sandbox.networkAccess !== false || !sandbox.excludeSlashTmp || !sandbox.excludeTmpdirEnvVar ||
      sandbox.writableRoots.some(root => root !== cwd)) throw Error('Unexpected Codex policy')
}

// One stdio child per turn. Only a native terminal event confirms the outcome.
export function connect(child, workspace, previous, prompt, record, finish) {
  const cwd = workspace.path
  let threadId = previous.threadId, turnId, pending, outcome, expiry, closing
  let phase = 'initialize', stopped = false, message = '', item, flushed = 0, flushTimer
  let failure = 'Codex disconnected. Check login, version and native history.'
  const send = body => child.stdin.write(JSON.stringify(body) + '\n')
  const call = (method, params) => send({ id: method, method, params })
  const end = () => {
    if (closing) return
    clearTimeout(expiry)
    clearTimeout(flushTimer)
    if (pending) {
      record('withdrawn', { requestId: pending.requestId })
      pending = null
    }
    closing = setTimeout(() => child.kill('SIGKILL'), 3000)
    child.stdin.end()
  }
  function answer(decision) {
    clearTimeout(expiry)
    send({ id: pending.requestId, result: { decision } })
    pending = null
  }
  function stop() {
    stopped = true
    if (pending) answer('decline')
    if (turnId) call('turn/interrupt', { threadId, turnId })
    else if (phase !== 'turn/start') {
      if (prompt) outcome = 'interrupted'
      end()
    }
    clearTimeout(expiry)
    expiry = setTimeout(end, 12000)
  }
  function flush(final = false) {
    clearTimeout(flushTimer)
    flushTimer = null
    // Keep an incomplete line private until we can filter it as a whole.
    const safe = redact(message.slice(0, final ? message.length : message.lastIndexOf('\n') + 1))
    if (safe.length > flushed) {
      record('item/agentMessage/delta', { text: safe.slice(flushed), item })
      flushed = safe.length
    }
  }
  function receive({ id, result, error, method, params: p }) {
    if (error) {
      if (id === 'turn/interrupt') return
      failure = 'Codex rejected ' + phase + '. Check the native session.'
      return end()
    }
    if (!method) {
      if (id === 'turn/interrupt') return
      if (id !== phase) throw Error()
      if (id === 'initialize') {
        send({ method: 'initialized', params: {} })
        phase = threadId ? 'thread/resume' : 'thread/start'
        return call(phase, { ...policy, cwd, threadId: threadId || undefined })
      }
      if (id === 'thread/start' || id === 'thread/resume') {
        failure = 'Codex policy or workspace mismatch. No prompt sent.'
        checkPolicy(result, cwd, threadId)
        const turns = result.thread.turns
        if (turns.some(t => t.status === 'inProgress') ||
            ['active', 'systemError'].includes(result.thread.status?.type) ||
            (previous.turnId && !turns.some(t => t.id === previous.turnId))) {
          failure = 'Native history is incomplete or still active. Inspect Codex before recovery.'
          return end()
        }
        threadId = result.thread.id
        const last = turns.at(-1)
        record(id, { model: result.model, threadId, last: last?.status, lastId: last?.id })
        if (!prompt) {
          outcome = 'reconciled'
          return end()
        }
        verify(workspace)
        failure = 'Turn outcome unknown. Check native history before continuing.'
        phase = 'turn/start'
        return call(phase, { threadId, input: [{ type: 'text', text: prompt }] })
      }
      if (id !== 'turn/start' || !native.test(result.turn.id) || result.turn.id === previous.turnId) throw Error()
      turnId = result.turn.id
      phase = 'running'
      record('turn/start', { turnId })
      if (stopped) call('turn/interrupt', { threadId, turnId })
      return
    }
    if (id != null) {
      if (method !== 'item/commandExecution/requestApproval') {
        send({ id, error: { code: -32601, message: 'Unsupported request' } })
        failure = 'Unsupported native permission or tool request. Nothing granted.'
        return end()
      }
      if (!turnId || p.threadId !== threadId || p.turnId !== turnId || p.cwd !== cwd ||
          !p.itemId || pending || stopped || !p.command || p.command.length > 2000 ||
          p.networkApprovalContext || p.approvalId || p.environmentId !== 'local' || (p.kind && p.kind !== 'command') ||
          redact(p.command) !== p.command || /[\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(p.command)) {
        send({ id, result: { decision: 'decline' } })
        return record('unsupported', { text: 'Declined an unsupported command request.' })
      }
      pending = { id: randomUUID(), requestId: id, itemId: p.itemId, threadId, turnId,
        command: p.command, expires: Date.now() + 120000 }
      record(method, { approval: pending })
      expiry = setTimeout(() => {
        if (!pending) return
        record('expired', { requestId: pending.requestId })
        answer('decline')
      }, 120000)
      return
    }
    if (p?.threadId !== threadId || !turnId) return
    if (method === 'turn/completed' && p.turn?.id === turnId) {
      if (!['completed', 'failed', 'interrupted'].includes(p.turn.status)) throw Error()
      flush(true)
      outcome = p.turn.status
      pending = null
      record(method, { status: outcome })
      return end()
    }
    if (method === 'serverRequest/resolved') {
      if (pending?.requestId === p.requestId) {
        clearTimeout(expiry)
        pending = null
      }
      return record(method, { requestId: p.requestId })
    }
    if (p.turnId !== turnId) return
    if (method === 'item/agentMessage/delta') {
      if (p.itemId !== item) {
        flush(true)
        item = p.itemId
        message = ''
        flushed = 0
      }
      if (message.length < 64000) message += p.delta
      flushTimer ??= setTimeout(flush, 150)
    }
    if (method === 'item/completed') {
      if (p.item.type === 'agentMessage') flush(true)
      if (['commandExecution', 'fileChange'].includes(p.item.type)) {
        record(method, { item: p.item.id, kind: p.item.type, status: p.item.status, exit: p.item.exitCode })
      }
    }
  }
  child.on('error', end)
  child.stdin.on('error', end)
  child.once('close', () => {
    clearTimeout(closing)
    clearTimeout(expiry)
    clearTimeout(flushTimer)
    finish(outcome || 'unknown', outcome ? undefined : failure)
  })
  createInterface({ input: child.stdout }).on('line', line => {
    if (closing) return
    try { receive(JSON.parse(line)) } catch { end() }
  })
  call('initialize', { clientInfo: { name: 'guild_navigator', version: '0.1.0' } })
  return { answer, stop }
}
