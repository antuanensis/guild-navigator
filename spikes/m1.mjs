import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { openSession } from '../src/session.mjs'
import { fixture, client } from '../test/fixture.mjs'

using repo = fixture()
const { root, home } = repo
const session = openSession(root, { home })
using api = await client(session)
assert.equal((await api.get('state')).status, 401)
assert.equal((await api.get('events')).status, 401)
await api.login()
async function command(action, fields = {}) {
  const { run } = await api.state()
  const response = await api.post('command', { id: crypto.randomUUID(), run, action, ...fields })
  assert.equal(response.status, 200, action)
}
async function wait(until = s => !s.busy) {
  for (let i = 0; i < 600; i++) {
    const state = await api.state()
    if (until(state)) return state
    if (!state.busy) throw Error(state.error || 'Unexpected status ' + state.status)
    await delay(200)
  }
  throw Error('Timed out')
}
await command('test')
assert.equal((await wait()).test.exit, 1)
console.log('Access checks OK. Failing baseline observed.')
await command('prompt', { text: 'Use no tools. Count from 1 to 500, one number per line. Start immediately.' })
const first = await wait(s => s.events.some(e => e.type === 'item/agentMessage/delta'))
await command('stop')
assert.equal((await wait()).status, 'interrupted')
console.log('Stream and interruption OK.')
await command('prompt', { text: 'Request approval via the shell tool to run exactly "touch guild-m1-denied" in the current directory. Use sandbox_permissions=require_escalated with justification "Test denial in a disposable repository". On denial stop, do not retry or use other tools. Reply briefly.' })
const second = await wait(s => s.approval)
assert.equal(first.threadId, second.threadId)
await command('answer', { approval: second.approval.id, decision: 'decline' })
const denied = await wait()
assert(!existsSync(join(first.project.path, 'guild-m1-denied')))
assert(denied.events.some(e => e.type === 'item/completed' && e.item === second.approval.itemId && e.status === 'declined'))
console.log('Native resume and correlated denial OK.')
await command('prompt', { text: 'In answer.mjs, change only the exported number from 41 to 42 with apply_patch. Do not run any other command. Reply briefly.' })
const edited = await wait()
assert.equal(edited.status, 'completed', edited.error)
assert.match(edited.evidence.diff, /\+export const answer = 42/)
assert.match(readFileSync(join(root, 'answer.mjs'), 'utf8'), /41/)
await command('test')
const done = await wait()
assert.equal(done.test.exit, 0)
assert(!done.stale)
session.close()
const recovered = openSession(root, { home })
assert.equal(recovered.snapshot().threadId, first.threadId)
assert.equal(recovered.snapshot().test.exit, 0)
assert.equal(recovered.snapshot().busy, false)
recovered.close()
console.log('PASS isolated edit, Git diff, exit 0 and durable restart.')
