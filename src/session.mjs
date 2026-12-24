import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, lstatSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { project, createWorkspace, digest, observe, verify, runTests, redact, readArtifact } from './workspace.mjs'
import { connect, launch } from './codex.mjs'
import { inspect } from './preview.mjs'

export class Rejected extends Error {
  constructor(message, status = 409) {
    super(message)
    this.status = status
  }
}

function privateDir(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const info = lstatSync(dir)
  if (realpathSync(dir) !== dir || info.uid !== process.getuid() || (info.mode & 0o077))
    throw Error('Unsafe state directory')
}

function alive(pid) {
  if (!pid) return false
  try { process.kill(pid, 0); return true } catch (e) { return e.code !== 'ESRCH' }
}

export function openSession(root, { home = join(homedir(), '.guild-navigator'), start = launch } = {}) {
  const source = project(root)
  if (home === source.root || home.startsWith(source.root + '/')) throw Error('State inside project')
  privateDir(home)
  const dir = join(home, digest(source.root).slice(0, 20))
  privateDir(dir)
  const file = join(dir, 'session.sqlite')
  const info = lstatSync(file, { throwIfNoEntry: false })
  if (info && (!info.isFile() || info.nlink !== 1)) throw Error('Invalid state file')
  const db = new DatabaseSync(file)
  const changes = new EventEmitter()
  changes.setMaxListeners(32)
  let control, state, workspace, cursor
  try {
    db.exec(`PRAGMA locking_mode=EXCLUSIVE;
      BEGIN EXCLUSIVE;
      CREATE TABLE IF NOT EXISTS session(id INTEGER PRIMARY KEY, workspace TEXT, state TEXT);
      CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY, json TEXT);
      CREATE TABLE IF NOT EXISTS commands(id TEXT PRIMARY KEY, hash TEXT);
      CREATE TABLE IF NOT EXISTS screenshots(run TEXT, view TEXT PRIMARY KEY, png BLOB);
      COMMIT;`)
    const row = db.prepare('SELECT * FROM session WHERE id=1').get()
    workspace = row ? JSON.parse(row.workspace) : createWorkspace(source, join(dir, 'worktree'))
    if (workspace.root !== source.root || workspace.path !== join(dir, 'worktree')) throw Error()
    verify(workspace)
    state = row ? JSON.parse(row.state) : { status: 'ready', run: null, approval: null }
    cursor = db.prepare('SELECT coalesce(max(seq),0) AS seq FROM events').get().seq
    if (!row) {
      db.prepare('INSERT INTO session VALUES(1,?,?)').run(JSON.stringify(workspace), JSON.stringify(state))
      save('registered', {}, { evidence: observe(workspace) })
    } else {
      const wasBusy = state.busy
      save('restart', {}, { busy: false, approval: null, evidence: observe(workspace),
        ...(wasBusy && { status: 'unknown', error: 'Service restarted during work. Inspect the worktree and recover before continuing.' }) })
    }
  } catch (e) {
    db.close()
    throw e
  }

  function save(type, detail = {}, patch = {}, command, images) {
    const next = { ...state, ...patch }
    const event = { type, time: Date.now(), run: next.run, threadId: next.threadId, turnId: next.turnId, ...detail }
    db.exec('BEGIN IMMEDIATE')
    try {
      if (command) db.prepare('INSERT INTO commands VALUES(?,?)').run(command.id, command.hash)
      if (images) {
        db.exec('DELETE FROM screenshots')
        const insert = db.prepare('INSERT INTO screenshots VALUES(?,?,?)')
        for (const [view, png] of Object.entries(images)) insert.run(next.run, view, png)
      }
      db.prepare('UPDATE session SET state=? WHERE id=1').run(JSON.stringify(next))
      const result = db.prepare('INSERT INTO events(json) VALUES(?)').run(JSON.stringify(event))
      db.exec('COMMIT')
      state = next
      cursor = result.lastInsertRowid
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
    changes.emit('event', cursor, event)
  }

  function record(type, detail) {
    const patch = {}
    if (type === 'thread/start' || type === 'thread/resume') Object.assign(patch, detail)
    if (type === 'turn/start') {
      patch.turnId = detail.turnId
      if (state.status !== 'stopping') patch.status = 'running'
    }
    if (detail.approval) Object.assign(patch, { approval: detail.approval, status: 'awaiting_input' })
    if (type === 'expired' || type === 'withdrawn' ||
        (type === 'serverRequest/resolved' && state.approval && state.approval.requestId === detail.requestId))
      Object.assign(patch, { approval: null, status: 'running' })
    if (type === 'turn/completed') Object.assign(patch, { approval: null, status: 'finishing' })
    save(type, detail, patch)
  }

  function finish(status, error, { test, preview, images } = {}) {
    control = null
    let evidence
    try { evidence = observe(workspace) } catch {
      status = 'unknown'
      error = 'Could not verify workspace. Inspect the paths and Git state on the Mac.'
    }
    const patch = { busy: false, status, error, approval: null, pid: null, evidence }
    if (test) patch.test = test
    if (preview) patch.preview = preview
    save('settled', { status, error, test, preview, head: evidence?.head, count: evidence?.count }, patch, null, images)
  }

  function checkPage(file, artifact, head) {
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30000)])
    control = { stop: () => controller.abort() }
    inspect(artifact.html, signal).then(({ version, views, images }) => {
      signal.throwIfAborted()
      const preview = { file, hash: artifact.hash, head, run: state.run, at: Date.now(), version, views }
      const errors = views.some(v => v.errors.length)
      finish(errors ? 'failed' : 'inspected', errors ? 'Review the browser errors below.' : undefined,
        { preview, images })
    }).catch(() => {
      if (controller.signal.aborted) finish('interrupted')
      else finish('failed', signal.aborted ? 'Browser verification timed out.' :
        'Could not capture the page. Check the HTML and Chromium installation on the Mac.')
    })
  }

  function command(input) {
    const { id, action, text, run, approval, decision } = input
    if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) throw new Rejected('Invalid command ID', 400)
    const hash = digest(JSON.stringify(input))
    const prior = db.prepare('SELECT hash FROM commands WHERE id=?').get(id)
    if (prior) {
      if (prior.hash !== hash) throw new Rejected('Command ID reused')
      return { duplicate: true }
    }
    const ticket = { id, hash }
    if (run !== state.run) throw new Rejected('Session changed. Refresh first.')
    if (action === 'stop') {
      if (!control || !state.busy || ['stopping', 'finishing'].includes(state.status)) throw new Rejected('No active operation')
      save('stop', {}, { status: 'stopping', approval: null }, ticket)
      control.stop()
      return
    }
    if (action === 'answer') {
      const a = state.approval
      if (!control || !a || a.id !== approval || a.expires <= Date.now() ||
          a.turnId !== state.turnId || a.threadId !== state.threadId || !['decline','accept'].includes(decision))
        throw new Rejected('Approval is no longer valid')
      if (decision === 'accept') {
        try { verify(workspace) } catch { throw new Rejected('Workspace changed') }
      }
      save('answer', { decision, requestId: a.requestId, item: a.itemId }, { approval: null, status: 'running' }, ticket)
      control.answer(decision)
      return
    }
    if (!['prompt', 'recover', 'test', 'refresh', 'preview'].includes(action)) throw new Rejected('Invalid action', 400)
    if (state.busy || control || alive(state.pid)) throw new Rejected('A process may still be active')
    if ((state.status === 'unknown') !== (action === 'recover')) throw new Rejected('Check recovery status')
    if (action === 'prompt' && (typeof text !== 'string' || !text.trim() || text.length > 8000 || redact(text) !== text))
      throw new Rejected('Use a shorter, secret-free prompt', 400)
    let evidence
    try { evidence = observe(workspace) } catch { throw new Rejected('Check the workspace on the Mac') }
    if (action === 'refresh') {
      save('refresh', { head: evidence.head }, { evidence }, ticket)
      return
    }
    if (action === 'preview') {
      const { file, hash } = input
      if (!evidence.artifacts.some(a => a.name === file && a.hash === hash))
        throw new Rejected('Artifact unavailable or changed. Refresh first.')
      let artifact
      try { artifact = readArtifact(workspace, file) } catch { throw new Rejected('Artifact unavailable') }
      if (hash !== artifact.hash) throw new Rejected('Artifact changed. Refresh first.')
      save(action, { file, hash, head: evidence.head }, { run: randomUUID(), busy: true,
        status: 'inspecting', error: null, pid: null, evidence }, ticket)
      checkPage(file, artifact, evidence.head)
      return
    }
    const previous = state
    const prompt = action === 'prompt' ? text.trim() : null
    const test = action === 'test'
    save(action, { text: prompt }, { busy: true, run: randomUUID(), evidence, error: null,
      status: test ? 'validating' : 'starting', pid: null,
      objective: state.objective || prompt, ...(action !== 'recover' && { test: null }) }, ticket)
    try {
      if (test) {
        const child = runTests(workspace)
        control = { stop: () => child.kill('SIGKILL') }
        child.once('error', () => {})
        child.once('close', (exit, signal) => {
          const result = { exit, signal, head: evidence.head, fingerprint: evidence.fingerprint, at: Date.now() }
          finish(exit === 0 ? 'checked' : 'failed', signal ? 'Test stopped or timed out.' : undefined, { test: result })
        })
        save('process', {}, { pid: child.pid })
      } else if (action === 'recover' && !state.threadId) {
        finish('reconciled')
      } else {
        const child = start(workspace.path)
        control = connect(child, workspace, previous, prompt, record, finish)
        save('process', {}, { pid: child.pid })
      }
    } catch {
      if (control) throw new Rejected('Unable to record process. Verify the operation on the Mac.', 500)
      finish(action === 'recover' ? 'unknown' : 'failed', 'Could not launch. Check the installed tools and login on the Mac.')
    }
  }

  function snapshot() {
    const { pid, ...session } = state
    const { name, branch, base, path } = workspace
    const events = db.prepare('SELECT seq,json FROM events ORDER BY seq DESC LIMIT 300').all()
      .reverse().map(({ seq, json }) => ({ seq, ...JSON.parse(json) }))
    const stale = state.test && (state.test.fingerprint !== state.evidence?.fingerprint || state.evidence?.incomplete)
    const { preview, evidence } = state
    const previewStale = preview && (state.busy || preview.head !== evidence?.head ||
      !evidence?.artifacts.some(a => a.name === preview.file && a.hash === preview.hash))
    return { ...session, stale, previewStale, cursor, events, project: { name, branch, base, path } }
  }

  function screenshot(run, view) {
    return db.prepare('SELECT png FROM screenshots WHERE run=? AND view=?').get(run, view)?.png
  }
  function replay(since) {
    return db.prepare('SELECT seq,json FROM events WHERE seq>? ORDER BY seq LIMIT 301').all(since)
  }
  return { snapshot, command, changes, replay, screenshot, close() {
    if (control) throw new Rejected('Still active')
    db.close()
  } }
}
