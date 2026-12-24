import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { request } from 'node:http'
import { join } from 'node:path'
import { readFileSync, symlinkSync, writeFileSync, renameSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { openSession } from '../src/session.mjs'
import { project } from '../src/workspace.mjs'
import { web } from '../server.mjs'
import { fixture, client } from './fixture.mjs'

const id = () => crypto.randomUUID()
const command = (s, action, extra = {}) => ({ action, id: id(), run: s.snapshot().run, ...extra })
function transport() {
  const child = new EventEmitter()
  child.stdout = new PassThrough()
  child.stdin = new PassThrough()
  child.sent = []
  child.stdin.on('data', line => child.sent.push(JSON.parse(line)))
  child.send = input => child.stdout.write(JSON.stringify(input) + '\n')
  child.closed = () => child.emit('close')
  child.kill = () => child.closed()
  return child
}
function begin(s, child, override = {}) {
  const cwd = s.snapshot().project.path
  const threadId = id(), turnId = id()
  child.send({ id: 'initialize', result: {} })
  child.send({ id: 'thread/start', result: { cwd, modelProvider: 'openai', model: 'test',
    thread: { id: threadId, cwd, ephemeral: false, turns: [] }, approvalPolicy: 'on-request',
    approvalsReviewer: 'user', sandbox: { type: 'workspaceWrite', networkAccess: false,
      excludeSlashTmp: true, excludeTmpdirEnvVar: true, writableRoots: [] }, ...override } })
  child.send({ id: 'turn/start', result: { turn: { id: turnId } } })
  return { cwd, threadId, turnId, environmentId: 'local' }
}

test('canonical root, sensitive files, real worktree diff, symlinks and writer exclusion', () => {
  using f = fixture()
  const alias = join(f.root, '..', 'alias')
  symlinkSync(f.root, alias)
  assert.throws(() => project(alias))
  writeFileSync(join(f.root, '.env'), 'private-value')
  const s = openSession(f.root, f)
  assert.throws(() => openSession(f.root, f))
  const { path, base } = s.snapshot().project
  assert.equal(base, f.git('rev-parse', 'HEAD').trim())
  assert.throws(() => readFileSync(join(path, '.env')))
  writeFileSync(join(path, 'answer.mjs'), 'export const answer = 42\n')
  writeFileSync(join(path, 'added file.txt'), 'new file\npassword=demo-value\n')
  writeFileSync(join(path, '.env'), 'private-value')
  symlinkSync(join(f.root, '.env'), join(path, 'link'))
  s.command(command(s, 'refresh'))
  const evidence = s.snapshot().evidence
  assert.match(evidence.diff, /\+export const answer = 42/)
  assert.match(evidence.diff, /\+new file/)
  assert.doesNotMatch(evidence.diff, /private-value|demo-value/)
  assert(evidence.incomplete)
  renameSync(path, path + '-old')
  symlinkSync(f.root, path)
  assert.throws(() => s.command(command(s, 'refresh')), /workspace/)
  s.close()
})

test('no turn when the installed policy differs', () => {
  using f = fixture()
  const child = transport()
  const s = openSession(f.root, { ...f, start: () => child })
  s.command(command(s, 'prompt', { text: 'Start' }))
  begin(s, child, { approvalPolicy: 'never' })
  child.closed()
  assert(!child.sent.some(m => m.method === 'turn/start'))
  assert.equal(s.snapshot().status, 'unknown')
  s.close()
})

test('one writer, idempotency, exact pending approval, stop and late replies', () => {
  using f = fixture()
  const child = transport()
  let launches = 0
  const s = openSession(f.root, { ...f, start() { launches++; return child } })
  const prompt = command(s, 'prompt', { text: 'Test' })
  s.command(prompt)
  assert(s.command(prompt).duplicate)
  assert.throws(() => s.command({ ...prompt, text: 'different' }), /reused/)
  assert.throws(() => s.command(command(s, 'prompt', { text: 'race' })), /active/)
  assert.equal(launches, 1)
  const ids = begin(s, child)
  const ask = (number, params) => child.send({ method: 'item/commandExecution/requestApproval', id: number,
    params: { ...ids, itemId: 'item', command: 'pwd', ...params } })
  ask(1, { turnId: id() })
  assert.equal(child.sent.at(-1).result.decision, 'decline')
  ask(4, { environmentId: 'remote' })
  assert.deepEqual(child.sent.at(-1), { id: 4, result: { decision: 'decline' } })
  ask(2)
  const accept = command(s, 'answer', { approval: s.snapshot().approval.id, decision: 'accept' })
  assert.throws(() => s.command({ ...accept, approval: id() }))
  s.command(accept)
  assert.deepEqual(child.sent.at(-1), { id: 2, result: { decision: 'accept' } })
  assert.throws(() => s.command({ ...accept, id: id() }))
  ask(3)
  const late = command(s, 'answer', { approval: s.snapshot().approval.id, decision: 'accept' })
  s.command(command(s, 'stop'))
  assert.equal(child.sent.at(-1).method, 'turn/interrupt')
  assert.throws(() => s.command(late))
  assert.equal(s.snapshot().status, 'stopping')
  child.send({ method: 'turn/completed', params: { threadId: ids.threadId, turn: { id: ids.turnId, status: 'interrupted' } } })
  child.closed()
  assert.equal(s.snapshot().status, 'interrupted')
  s.close()
  const next = openSession(f.root, f)
  assert(next.command(prompt).duplicate)
  assert.equal(next.snapshot().threadId, ids.threadId)
  next.close()
})

test('restart during a mutation blocks replay, expires decisions and requires recovery', () => {
  using f = fixture()
  // Exit with an open database immediately after persisting a native approval.
  const crash = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import { EventEmitter } from 'node:events'
    import { PassThrough } from 'node:stream'
    import { openSession } from './src/session.mjs'
    const id = () => crypto.randomUUID()
    ${transport}
    ${begin}
    const child = transport()
    const s = openSession(process.argv[1], { home: process.argv[2], start: () => child })
    s.command({ action: 'prompt', id: id(), run: null, text: 'Start' })
    const ids = begin(s, child)
    child.send({ method: 'item/commandExecution/requestApproval', id: 2,
      params: { ...ids, itemId: 'item', command: 'pwd' } })
    if (s.snapshot().approval) process.exit(17)
  `, f.root, f.home], { timeout: 5000 })
  assert.equal(crash.status, 17)
  const child = transport()
  const s = openSession(f.root, { ...f, start: () => child })
  assert.equal(s.snapshot().approval, null)
  assert.equal(s.snapshot().status, 'unknown')
  const ask = s.snapshot().events.find(e => e.approval)
  assert.throws(() => s.command(command(s, 'answer', { approval: ask.approval.id, decision: 'accept' })))
  assert.throws(() => s.command(command(s, 'prompt', { text: 'again' })))
  assert.equal(child.sent.length, 0)
  s.command(command(s, 'recover'))
  child.send({ id: 'initialize', result: {} })
  assert.equal(child.sent.at(-1).method, 'thread/resume')
  child.closed()
  assert.equal(s.snapshot().status, 'unknown')
  s.close()
})

test('anonymous access, origin, CSRF, replay and logout', async () => {
  using f = fixture()
  const s = openSession(f.root, f)
  using api = await client(s)
  assert.equal((await api.get('state')).status, 401)
  assert.equal((await api.get('events')).status, 401)
  assert.equal((await api.post('command', {})).status, 401)
  assert.equal((await api.post('login', { key: api.key }, { origin: 'https://other.invalid' })).status, 403)
  await api.login()
  const refresh = command(s, 'refresh')
  assert.equal((await api.post('command', refresh, { 'x-csrf-token': '' })).status, 403)
  assert.equal((await api.post('command', refresh, { origin: 'null' })).status, 403)
  assert.equal((await api.get('events', { origin: 'https://foreign.invalid' })).status, 403)
  const before = await api.state()
  assert.equal((await api.post('command', refresh)).status, 200)
  const feed = await api.get('events?after=0', { 'last-event-id': String(before.cursor) })
  const reader = feed.body.getReader()
  let data = ''
  while (!data.includes('event: pulse') || !data.endsWith('\n\n')) {
    const chunk = await reader.read()
    assert(!chunk.done)
    data += new TextDecoder().decode(chunk.value)
  }
  assert.match(data, /"type":"refresh"/)
  assert.doesNotMatch(data, /"registered"/)
  await api.post('logout', {})
  assert((await reader.read()).done)
  assert.equal((await api.get('state')).status, 401)
  s.close()
})

test('Serve requires both the configured host and the exact owner before app login', async () => {
  using f = fixture()
  const s = openSession(f.root, f)
  const remote = { origin: 'https://mac.example.ts.net', owner: 'demo@example.invalid' }
  assert.throws(() => web(s, { key: 'a'.repeat(48), origin: remote.origin }))
  using api = await client(s, remote)
  function login(host, user) {
    return new Promise((resolve, reject) => {
      const req = request(api.origin + '/api/login', { method: 'POST', headers: {
        host, origin: remote.origin, 'tailscale-user-login': user, 'content-type': 'application/json'
      } }, res => { res.resume(); resolve(res) })
      req.on('error', reject)
      req.end(JSON.stringify({ key: api.key }))
    })
  }
  assert.equal((await login('elsewhere.ts.net', remote.owner)).statusCode, 403)
  assert.equal((await login('mac.example.ts.net', 'other')).statusCode, 403)
  const res = await login('mac.example.ts.net', remote.owner)
  assert.equal(res.statusCode, 200)
  assert.match(res.headers['set-cookie'][0], /HttpOnly; SameSite=Strict; Secure/)
  s.close()
})

test('expiry declines once, removes the approval and rejects a late accept', t => {
  using f = fixture()
  const child = transport()
  const s = openSession(f.root, { ...f, start: () => child })
  s.command(command(s, 'prompt', { text: 'Test' }))
  const ids = begin(s, child)
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() })
  child.send({ method: 'item/commandExecution/requestApproval', id: 7,
    params: { ...ids, itemId: 'item', command: 'pwd' } })
  const approve = command(s, 'answer', { approval: s.snapshot().approval.id, decision: 'accept' })
  t.mock.timers.tick(120001)
  assert.equal(s.snapshot().approval, null)
  assert.throws(() => s.command(approve))
  assert.deepEqual(child.sent.filter(x => x.id === 7), [{ id: 7, result: { decision: 'decline' } }])
  child.closed()
  s.close()
})

test('sandboxed test evidence becomes stale when the working tree changes', async () => {
  using f = fixture()
  const s = openSession(f.root, f)
  const file = join(s.snapshot().project.path, 'answer.mjs')
  writeFileSync(file, 'export const answer = 42\n')
  const settled = new Promise(resolve => s.changes.on('event', (_, e) => {
    if (e.type === 'settled') resolve()
  }))
  s.command(command(s, 'test'))
  await settled
  assert.equal(s.snapshot().test.exit, 0)
  assert(!s.snapshot().stale)
  writeFileSync(file, 'export const answer = 0\n')
  s.command(command(s, 'refresh'))
  assert(s.snapshot().stale)
  s.close()
})
