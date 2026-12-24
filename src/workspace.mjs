import { execFileSync, spawn } from 'node:child_process'
import { lstatSync, realpathSync, readFileSync, existsSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'

export const digest = value => createHash('sha256').update(value).digest('hex')

export function redact(text) {
  return text.replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*/gi, '[private key withheld]')
    .replace(/(?:authorization|cookie|password|passwd|secret|token|api[_-]?key|access[_-]?key|guild_key)["']?\s*[:=].*/gi, '[credential withheld]')
    .replace(/(?:bearer\s+|gh[pousr]_|github_pat_|sk-|AKIA|xox[baprs]-)[\w./+=-]{8,}|\b[\w/+=-]{42,}|:\/\/[^/\s]+@/gi, '[redacted]')
}

function git(cwd, ...args) {
  return execFileSync('git', ['--literal-pathspecs', '-c', 'core.hooksPath=/dev/null', '-c',
    'core.fsmonitor=false', '-c', 'submodule.recurse=false', ...args], {
    cwd, env: { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' },
    timeout: 10000, maxBuffer: 512 * 1024, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']
  })
}

function directory(path) {
  const stat = lstatSync(path)
  if (realpathSync(path) !== path || !stat.isDirectory()) throw Error('Invalid directory')
  return stat.dev + ':' + stat.ino
}

export function project(path) {
  const root = resolve(path)
  const repo = directory(root)
  const gitId = directory(join(root, '.git'))
  if (git(root, 'rev-parse', '--show-toplevel').trimEnd() !== root || /[\r\n]/.test(root))
    throw Error('Expected canonical Git root')
  return { root, repo, gitId }
}

const sensitive = /(^|\/)(\.env($|\.)|\.npmrc$|\.netrc$|\.ssh\/|\.aws\/|\.codex($|\/)|id_(rsa|ed25519)|credentials|secrets?\.)|\.(key|pem|p12|pfx)$/i
const paths = text => text.split('\0').filter(Boolean)

export function createWorkspace(source, path) {
  if (lstatSync(path, { throwIfNoEntry: false })) throw Error('Workspace already exists')
  const base = git(source.root, 'rev-parse', '--verify', 'HEAD^{commit}').trim()
  if (paths(git(source.root, 'ls-tree', '-rz', '--name-only', base)).some(name => sensitive.test(name)))
    throw Error('Sensitive tracked files')
  const branch = 'guild/m1-' + randomUUID().slice(0, 12)
  git(source.root, 'worktree', 'add', '-q', '-b', branch, path, base)
  const admin = git(path, 'rev-parse', '--absolute-git-dir').trim()
  if (!admin.startsWith(join(source.root, '.git/worktrees/'))) throw Error('Unexpected Git metadata')
  return { ...source, path, base, branch, name: basename(source.root), admin,
    tree: directory(path), adminId: directory(admin) }
}

export function verify(w) {
  const source = project(w.root)
  if (source.repo !== w.repo || source.gitId !== w.gitId || directory(w.path) !== w.tree ||
      directory(w.admin) !== w.adminId || !lstatSync(join(w.path, '.git')).isFile() ||
      readFileSync(join(w.path, '.git'), 'utf8').trimEnd() !== 'gitdir: ' + w.admin ||
      git(w.path, 'rev-parse', '--path-format=absolute', '--git-common-dir').trim() !== join(w.root, '.git') ||
      git(w.path, 'symbolic-ref', '--short', 'HEAD').trim() !== w.branch ||
      existsSync(join(w.path, '.codex'))) throw Error('Workspace identity changed')
}

export function observe(w) {
  verify(w)
  const run = (...args) => git(w.path, ...args)
  const head = run('rev-parse', 'HEAD').trim()
  const tracked = paths(run('diff', '--no-renames', '--name-only', '-z', w.base, '--'))
  const added = paths(run('ls-files', '-z', '--others', '--exclude-standard'))
  let diff = ''
  const names = [...new Set([...tracked, ...added])]
  let incomplete = names.length > 50
  for (const name of names.slice(0, 50)) {
    const file = join(w.path, name)
    if (diff.length > 64000 || sensitive.test(name) || /[\x00-\x1f]/.test(name)) {
      incomplete = true
      continue
    }
    try {
      const info = lstatSync(file, { throwIfNoEntry: false })
      if (info && (realpathSync(file) !== file || !info.isFile() || info.size > 64000)) throw Error()
      const args = ['diff', '--no-ext-diff', '--no-textconv', '--no-renames']
      if (added.includes(name)) {
        try {
          run(...args, '--no-index', '--', '/dev/null', name)
        } catch (e) {
          if (e.status !== 1 || !e.stdout || e.error) throw e
          diff += e.stdout
        }
      } else diff += run(...args, w.base, '--', name)
    } catch {
      incomplete = true
    }
  }
  const clean = redact(diff)
  return { at: Date.now(), head, count: names.length,
    diff: clean.slice(0, 64000), incomplete: incomplete || clean !== diff || clean.length > 64000 || diff.includes('Binary files '),
    fingerprint: digest(head + diff) }
}

// The browser has no say in the executable, flags, environment or working directory.
export function runTests(w) {
  verify(w)
  return spawn('/usr/bin/sandbox-exec', ['-p', '(version 1)(allow default)(deny file-write*)(deny network*)',
    process.execPath, '--permission', '--allow-fs-read=.', '--test', '--test-isolation=none'],
  { cwd: w.path, env: {}, stdio: 'ignore', timeout: 60000, killSignal: 'SIGKILL' })
}
