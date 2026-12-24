const $ = id => document.getElementById(id)
const show = (id, yes) => { $(id).hidden = !yes }
const text = (id, value) => { $(id).textContent = value }
const time = ms => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
const titles = { overview: 'Overview', session: 'Session', inbox: 'Inbox' }
const statuses = {
  ready: 'Ready', starting: 'Connecting', running: 'Running', finishing: 'Finishing', completed: 'Turn complete',
  validating: 'Testing', checked: 'Checked', inspecting: 'Capturing', inspected: 'Captured',
  stopping: 'Stopping', interrupted: 'Interrupted',
  awaiting_input: 'Decision needed', failed: 'Failed', unknown: 'Unknown', reconciled: 'Recovered'
}
let state, stream, pending, last, timer, errorTimer, syncing, dirty
let online = false
function notice(message) {
  clearTimeout(errorTimer)
  text('notice', message)
  show('notice', !!message)
  errorTimer = setTimeout(() => show('notice', false), 6000)
}
function lock() {
  stream?.close()
  stream = state = null
  online = false
  $('prompt').value = ''
  $('image').removeAttribute('src')
  $('zoom').removeAttribute('href')
  show('shell', false)
  show('login', true)
}
async function request(path, data) {
  const options = { signal: AbortSignal.timeout(15000) }
  if (data) Object.assign(options, { method: 'POST', headers: {
    'content-type': 'application/json', 'x-csrf-token': state?.csrf || ''
  }, body: JSON.stringify(data) })
  const response = await fetch('/api/' + path, options)
  if (response.status === 401) lock()
  const result = await response.json()
  if (!response.ok) throw Error(result.error)
  return result
}
function availability(connected) {
  online = connected
  if (connected) {
    last = Date.now()
    text('contact', time(last))
  }
  text('network', online ? 'Mac online' : 'Offline')
  $('network').classList.toggle('live', online)
  show('offline', !online)
  text('offline', 'Connection lost. Showing saved information. Work may still be running on the Mac.')
  controls()
}
function subscribe() {
  stream?.close()
  const source = stream = new EventSource('/api/events?after=' + state.cursor)
  source.addEventListener('pulse', () => availability(true))
  source.addEventListener('reset', () => { source.close(); stream = null; sync() })
  source.onmessage = () => {
    if (source !== stream) return
    availability(true)
    if (!timer) timer = setTimeout(() => { timer = null; sync() }, 100)
  }
  source.onerror = () => {
    availability(false)
    if (source.readyState === EventSource.CLOSED) {
      stream = null
      setTimeout(sync, 2000)
    }
  }
}
async function sync() {
  if (syncing) { dirty = true; return }
  syncing = true
  try {
    state = await request('state')
    show('login', false)
    show('shell', true)
    render()
    if (!stream) subscribe()
    availability(stream.readyState === EventSource.OPEN)
  } catch (e) {
    availability(false)
    if (!state) show('login', true)
    else notice(e.message)
  } finally {
    syncing = false
    if (dirty) { dirty = false; sync() }
  }
}
$('unlock').onsubmit = async e => {
  e.preventDefault()
  const key = $('key').value.trim()
  $('key').value = ''
  try {
    await request('login', { key })
    notice('')
    await sync()
  } catch (e) { notice(e.message) }
}
$('logout').onclick = async () => {
  try { await request('logout', {}); location.reload() }
  catch (e) { notice(e.message) }
}
async function act(action, extra = {}) {
  if (!online || pending || !state) return
  pending = true
  controls()
  try {
    await request('command', { id: crypto.randomUUID(), run: state.run, action, ...extra })
    if (action === 'prompt') $('prompt').value = ''
  } catch (e) {
    notice(e.name === 'Error' ? e.message : 'Outcome uncertain. Check activity before trying again.')
  } finally {
    await sync()
    pending = false
    controls()
  }
}
$('composer').onsubmit = e => { e.preventDefault(); act('prompt', { text: $('prompt').value }) }
$('prompt').onkeydown = e => {
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !$('send').disabled) $('composer').requestSubmit()
}
for (const name of ['stop', 'test', 'refresh', 'recover']) $(name).onclick = () => act(name)
$('deny').onclick = () => act('answer', { approval: state.approval.id, decision: 'decline' })
$('approve').onclick = () => {
  const { id, command } = state.approval
  if (confirm('Allow this command once, potentially outside the sandbox?\n\n' + command))
    act('answer', { approval: id, decision: 'accept' })
}

function controls() {
  if (!state) return
  const blocked = !online || pending
  const ready = !blocked && !state.busy && state.status !== 'unknown'
  for (const id of ['test', 'refresh', 'send', 'verify', 'feedback', 'artifact']) $(id).disabled = !ready
  text('verify', state.status === 'inspecting' ? 'Capturing…' : 'Verify page')
  $('recover').disabled = blocked || state.busy
  const stopping = ['stopping','finishing'].includes(state.status)
  show('stop', state.busy)
  show('send', !state.busy)
  $('stop').disabled = blocked || stopping
  if (state.approval) {
    const seconds = Math.ceil((state.approval.expires - Date.now()) / 1000)
    text('expiry', seconds > 0 ? 'Expires in ' + seconds + 's' : 'Expired')
    $('deny').disabled = $('approve').disabled = blocked || seconds <= 0
  }
}
function entry(parent, title, body, at, kind) {
  const item = document.createElement('article')
  item.className = 'entry ' + (kind || '')
  const line = document.createElement('div')
  const name = document.createElement('strong')
  name.textContent = title
  line.append(name)
  if (at) {
    const clock = document.createElement('time')
    clock.dateTime = new Date(at).toISOString()
    clock.textContent = time(at)
    line.append(clock)
  }
  item.append(line)
  if (body) {
    const p = document.createElement('p')
    p.textContent = body
    item.append(p)
  }
  parent.append(item)
}
function activity(page) {
  const timeline = $('timeline')
  const follow = timeline.scrollHeight - timeline.scrollTop - timeline.clientHeight < 50
  const list = []
  for (const e of state.events) {
    const prev = list.at(-1)
    if (e.type === 'item/agentMessage/delta' && prev?.type === e.type && prev.item === e.item)
      prev.text += e.text
    else list.push({ ...e })
  }
  timeline.replaceChildren()
  $('history').replaceChildren()
  for (const e of list) {
    let title, body, kind
    switch (e.type) {
      case 'prompt': title = 'You'; body = e.text; kind = 'owner'; break
      case 'item/agentMessage/delta': title = 'Codex'; body = e.text; kind = 'agent'; break
      case 'item/completed':
        title = (e.kind === 'fileChange' ? 'File change' : 'Command') + ' · ' + e.status
        if (e.exit != null) body = 'Reported exit ' + e.exit
        break
      case 'answer': title = e.decision === 'accept' ? 'Approved once' : 'Denied by owner'; break
      case 'expired': title = 'Request expired · denied'; break
      case 'unsupported': title = e.text; break
      case 'stop': title = 'Stop requested'; break
      case 'preview': title = 'Browser check'; body = e.file; break
      case 'thread/resume': title = 'Resumed thread'; body = e.last && 'Previous turn · ' + e.last; break
      case 'settled':
        title = statuses[e.status]
        body = e.test ? 'Test exit ' + (e.test.exit ?? 'unavailable') : e.error || e.preview?.file
        break
      default: continue
    }
    entry(timeline, title, body, e.time, kind)
    if (['answer','settled','expired','unsupported'].includes(e.type)) {
      entry($('history'), title, body, e.time)
      $('history').prepend($('history').lastChild)
    }
  }
  if (!timeline.childElementCount) entry(timeline, 'Ready for your first task', 'Codex will work on a separate branch. Keep secrets out of prompts.')
  if (!$('history').childElementCount) entry($('history'), 'No past decisions or results', 'Approvals, failures and completed turns will appear here.')
  if (page === 'session' && follow) timeline.scrollTop = timeline.scrollHeight
}
function evidence() {
  const { evidence: e, test, stale, busy } = state
  text('base', state.project.base.slice(0, 10))
  text('head', e?.head.slice(0, 10) || 'Unknown')
  text('captured', e ? time(e.at) + (busy ? ' · before run' : '') : 'Unavailable')
  text('files', e ? e.count + ' changed file' + (e.count === 1 ? '' : 's') : 'Diff unavailable')
  show('partial', e?.incomplete)
  if ($('diff').dataset.at !== String(e?.at)) {
    $('diff').dataset.at = String(e?.at)
    $('diff').replaceChildren()
    for (const line of (e?.diff || 'No visible changes').split('\n')) {
      const span = document.createElement('span')
      span.className = line.startsWith('+') ? 'plus' : line.startsWith('-') ? 'minus' : ''
      span.textContent = line + '\n'
      $('diff').append(span)
    }
  }
  text('result', test ? (stale ? 'Stale · ' : '') + (test.exit != null ? 'Exit ' + test.exit : 'Stopped') :
    state.status === 'validating' ? 'Running…' : 'No result')
  $('result').className = test && !stale ? (test.exit === 0 ? 'pass' : 'fail') : ''
  text('checked', test ? 'Observed at ' + time(test.at) + ' · ' + test.head.slice(0, 10) :
    'Run the fixed Node check in this worktree.')
}
let viewport = 'mobile', after = false
$('verifyPage').onsubmit = event => {
  event.preventDefault()
  const file = $('artifact').value
  const artifact = state.evidence.artifacts.find(a => a.name === file)
  if (artifact) act('preview', { file, hash: artifact.hash })
}
for (const name of ['mobile', 'desktop']) $(name).onclick = () => {
  viewport = name
  after = false
  visual()
}
$('compare').onclick = () => { after = !after; visual() }
$('image').onerror = () => notice('Screenshot unavailable. Refresh or sign in again.')
$('feedback').onclick = () => {
  const input = $('prompt')
  if (!input.value) input.value = 'For ' + state.preview.file + ' at ' + viewport + ' size, '
  location.hash = 'session'
  render()
  input.focus()
}
function visual() {
  const { preview, previewStale } = state
  const files = state.evidence?.artifacts || []
  show('noHtml', !files.length)
  show('verifyPage', files.length)
  const select = $('artifact')
  const names = files.map(a => a.name)
  if (select.dataset.list !== names.join(',')) {
    select.dataset.list = names.join(',')
    const current = select.value || preview?.file
    select.replaceChildren(...names.map(name => new Option(name, name)))
    if (names.includes(current)) select.value = current
  }
  show('capture', preview)
  show('report', preview)
  if (!preview) return
  if ($('report').dataset.run !== preview.run) {
    $('report').dataset.run = preview.run
    after = false
    viewport = preview.views.find(v => v.errors.length)?.view || 'mobile'
  }
  const result = preview.views.find(v => v.view === viewport)
  text('capturedFile', preview.file)
  text('source', new Date(preview.at).toLocaleString() + ' · Chromium ' + preview.version +
    ' · HEAD ' + preview.head.slice(0, 10) + ' · SHA-256 ' + preview.hash.slice(0, 12))
  show('outdated', previewStale)
  for (const v of preview.views) {
    $(v.view).setAttribute('aria-pressed', String(v === result))
    text(v.view, (v.view === 'mobile' ? 'Mobile' : 'Desktop') + (v.errors.length ? ' ⚠' : ''))
  }
  const labels = { skipped: 'No visible enabled button. Interaction skipped.', changed: 'Button changed visible text.',
    unchanged: 'Button pressed. No visible text change.', failed: 'Button check failed.' }
  text('interaction', labels[result.interaction])
  const errors = $('errors')
  errors.className = result.errors.length ? 'warning' : ''
  errors.replaceChildren()
  for (const issue of result.errors) entry(errors, issue.kind, issue.message)
  if (!result.errors.length) text('errors', 'No browser errors recorded.')
  const paired = ['changed','unchanged'].includes(result.interaction)
  show('compare', paired)
  text('compare', after ? 'Show before' : 'Show after')
  text('stage', result.width + ' × ' + result.height + (paired ? (after ? ' · After' : ' · Before') : ''))
  const url = '/api/preview/' + preview.run + '/' + viewport + (after ? '-after' : '') + '.png'
  if ($('image').getAttribute('src') !== url) {
    $('image').src = $('zoom').href = url
    $('image').alt = preview.file + ' · ' + viewport + (after ? ' after press' : ' initial view')
  }
}
function render() {
  if (!state) return
  const route = location.hash.slice(1)
  const page = Object.hasOwn(titles, route) ? route : 'overview'
  for (const name of Object.keys(titles)) show(name, name === page)
  for (const a of document.querySelectorAll('nav a')) {
    if (a.hash === '#' + page) a.setAttribute('aria-current','page')
    else a.removeAttribute('aria-current')
  }
  const { project, status, approval, model, objective, threadId, error, test } = state
  const problem = error || status === 'failed' || status === 'unknown'
  text('eyebrow', page === 'overview' ? 'Workspace' : project.name)
  text('page', titles[page])
  text('status', statuses[status])
  $('status').className = 'status ' + (approval || problem ? 'attention' : state.busy ? 'active' : '')
  text('project', project.name)
  text('branch', project.branch)
  text('objective', objective || 'Start a task in the dedicated worktree. Review changes here before accepting them on your Mac.')
  text('open', objective ? 'Open session →' : 'Start a task →')
  text('access', state.remote ? 'Private HTTPS' : 'Local only')
  text('model', model || 'Pending first turn')
  show('activity', page !== 'overview' || approval || problem)
  show('decision', approval)
  show('badge', approval || problem)
  if (approval) {
    text('command', approval.command)
    text('directory', project.path)
  }
  show('problem', problem)
  text('problemTitle', status === 'unknown' ? 'Review before continuing' : 'Action failed')
  text('failure', error || (test ? 'Check the observed test result below.' : 'Inspect Codex on the Mac.'))
  show('recover', status === 'unknown')
  text('contextLabel', 'Codex · ' + (model || 'New session'))
  $('metadata').replaceChildren()
  for (const [label, value] of [['Branch', project.branch], ['Worktree', project.path], ['Thread', threadId || 'New'], ['Latest turn', state.turnId || '—'],
    ['Permissions', 'One command at a time. Other requests fail closed.']]) {
    const dt = document.createElement('dt'), dd = document.createElement('dd')
    dt.textContent = label
    dd.textContent = value
    $('metadata').append(dt, dd)
  }
  text('promptLabel', threadId ? 'Follow-up' : 'Task for Codex')
  $('send').firstElementChild.textContent = threadId ? 'Resume' : 'Start task'
  text('hint', state.busy ? statuses[status] : 'Workspace writes')
  activity(page)
  evidence()
  visual()
  controls()
}
window.onhashchange = () => { render(); window.scrollTo(0, 0) }
window.onoffline = () => availability(false)
window.ononline = sync
document.onvisibilitychange = () => { if (!document.hidden && state) sync() }
setInterval(() => {
  if (online && Date.now() - last > 30000) {
    availability(false)
    stream?.close()
    stream = null
  }
  if (!online && state && !stream) sync()
  controls()
}, 1000)
sync()
