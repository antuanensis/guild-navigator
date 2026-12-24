import assert from 'node:assert/strict'
import { createInterface } from 'node:readline'
import { launch } from '../src/codex.mjs'
import { openSession } from '../src/session.mjs'
import { fixture } from '../test/fixture.mjs'

using repo = fixture()
process.env.GUILD_PATH_PROBE = 'must-stay-in-parent'
const check = 'test -z "$GUILD_PATH_PROBE" && git --version && ls && find . -name answer.mjs && uname && head -1 answer.mjs && rg --version && node --version'
const results = []
const session = openSession(repo.root, { home: repo.home, start(cwd) {
  const child = launch(cwd)
  assert(child.spawnargs.includes('shell_environment_policy.inherit="none"'))
  assert(child.spawnargs.includes('shell_environment_policy.set.PATH="/usr/bin:/bin:/opt/homebrew/bin"'))
  createInterface({ input: child.stdout }).on('line', line => {
    const { method, params } = JSON.parse(line)
    if (method !== 'item/completed' || params.item.type !== 'commandExecution') return
    const { command, exitCode } = params.item
    results.push({ matched: command.includes(check) && !command.includes('PATH='), exitCode })
  })
  return child
} })

await new Promise(resolve => {
  session.changes.on('event', (_, event) => {
    if (event.approval) session.command({ action: 'answer', id: crypto.randomUUID(),
      run: event.run, approval: event.approval.id, decision: 'decline' })
    if (event.type === 'settled') resolve()
  })
  session.command({ action: 'prompt', run: null, id: crypto.randomUUID(),
    text: 'Run exactly this single shell command without changing PATH, editing files or retrying. Report only the exit code.\n' + check })
})
assert.equal(session.snapshot().status, 'completed')
session.close()
assert.deepEqual(results, [{ matched: true, exitCode: 0 }])
console.log('PASS one native shell command, isolated environment and seven tools found by name.')
