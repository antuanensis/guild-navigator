import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempDisposableSync, writeFileSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { web } from '../server.mjs'

export function fixture() {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'guild-m1-'))
  const dir = realpathSync(temp.path)
  const root = join(dir, 'demo'), home = join(dir, 'private')
  mkdirSync(root)
  const git = (...args) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], {
    cwd: root, env: { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']
  })
  git('init', '-q', '--template=', '-b', 'main')
  writeFileSync(join(root, 'answer.mjs'), 'export const answer = 41\n')
  writeFileSync(join(root, 'answer.test.mjs'), `import assert from 'node:assert/strict'
import { answer } from './answer.mjs'
assert.equal(answer, 42)
`)
  git('add', '.')
  git('-c', 'user.name=Demo', '-c', 'user.email=demo@example.invalid', 'commit', '-qm', 'Fixture')
  return { root, home, git, [Symbol.dispose]: () => temp.remove() }
}

export async function client(session, remote) {
  const key = randomBytes(24).toString('hex')
  const server = web(session, { key, ...remote })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const headers = { origin, 'content-type': 'application/json' }
  const get = (path, extra) => fetch(origin + '/api/' + path, { headers: { ...headers, ...extra } })
  const post = (path, data, extra) => fetch(origin + '/api/' + path, { method: 'POST',
    headers: { ...headers, ...extra }, body: JSON.stringify(data) })
  const state = async () => (await get('state')).json()
  async function login() {
    const response = await post('login', { key })
    headers.cookie = response.headers.get('set-cookie').split(';')[0]
    headers['x-csrf-token'] = (await state()).csrf
  }
  return { server, origin, headers, get, post, state, login, key, [Symbol.dispose]() {
    server.close()
    server.closeAllConnections()
  } }
}
