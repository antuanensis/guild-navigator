import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { get as httpGet } from 'node:http'
import { writeFileSync, symlinkSync, linkSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { openSession } from '../src/session.mjs'
import { inspect } from '../src/preview.mjs'
import { fixture, client } from './fixture.mjs'

const pageHtml = `<!doctype html><meta name="viewport" content="width=device-width">
  <button onclick="this.textContent='After'">Before</button>`
const action = (s, fields) => ({ id: crypto.randomUUID(), run: s.snapshot().run, ...fields })
const settled = s => new Promise(resolve => {
  function listener(_, e) {
    if (e.type !== 'settled') return
    s.changes.off('event', listener)
    resolve(e)
  }
  s.changes.on('event', listener)
})

test('rejects unsafe and changed inputs before launching a browser', () => {
  using f = fixture()
  const s = openSession(f.root, f)
  const { path } = s.snapshot().project
  const files = ['.hidden.html', 'secrets.html', 'large.html', 'key.html', 'example.html']
  for (const name of files) writeFileSync(join(path, name), pageHtml)
  writeFileSync(join(path, 'large.html'), 'x'.repeat(262145))
  writeFileSync(join(path, 'key.html'), 'password=demo-value')
  symlinkSync(join(f.root, 'answer.mjs'), join(path, 'symlink.html'))
  linkSync(join(f.root, 'answer.mjs'), join(path, 'link.html'))
  s.command(action(s, { action: 'refresh' }))
  const { artifacts } = s.snapshot().evidence
  assert.deepEqual(artifacts.map(a => a.name), ['example.html'])
  const check = { action: 'preview', file: 'example.html', hash: artifacts[0].hash }
  for (const file of ['../example.html', '/tmp/example.html', 'https://example.invalid/', 'symlink.html'])
    assert.throws(() => s.command(action(s, { ...check, file })), /unavailable/)
  writeFileSync(join(path, 'example.html'), 'Changed')
  assert.throws(() => s.command(action(s, check)), /changed/)
  assert(!s.snapshot().busy)
  s.close()
})

test('anonymous shell navigation is allowed only for a top-level document', async () => {
  using f = fixture()
  const s = openSession(f.root, f)
  using api = await client(s)
  const nav = { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' }
  // Node fetch rewrites Sec-Fetch-Mode to cors.
  const get = (headers, path = '/') => new Promise((resolve, reject) => {
    httpGet(api.origin + path, { headers }, res => {
      res.resume()
      resolve(res.statusCode)
    }).on('error', reject)
  })
  assert.equal(await get(nav), 200)
  assert.equal(await get({ ...nav, 'sec-fetch-dest': 'iframe' }), 403)
  assert.equal(await get({ ...nav, 'sec-fetch-mode': 'cors' }), 403)
  assert.equal((await api.post('login', { key: api.key }, nav)).status, 403)
  await api.login()
  for (const route of ['events', 'state', 'preview/' + crypto.randomUUID() + '/mobile.png'])
    assert.equal(await get({ ...nav, cookie: api.headers.cookie }, '/api/' + route), 403)
  assert.equal((await api.post('command', action(s, { action: 'refresh' }), nav)).status, 403)
  s.close()
})

test('mobile review, authenticated PNGs, persistence and freshness', { timeout: 45000 }, async () => {
  using f = fixture()
  const s = openSession(f.root, f)
  using api = await client(s)
  const file = join(s.snapshot().project.path, 'example.html')
  writeFileSync(file, pageHtml)
  s.command(action(s, { action: 'refresh' }))
  const browser = await chromium.launch({ chromiumSandbox: true })
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
    const errors = []
    page.on('pageerror', e => errors.push(e.name))
    await page.route('https://launcher.invalid/', route => route.fulfill({
      contentType: 'text/html', body: '<a href="' + api.origin + '/">Open Navigator</a>'
    }))
    await page.goto('https://launcher.invalid/')
    await page.click('a')
    await page.waitForSelector('#key', { timeout: 5000 })
    await page.fill('#key', api.key)
    await page.click('#unlock button')
    await page.click('#verify')
    await page.waitForSelector('#capture')
    const { preview } = s.snapshot()
    assert.deepEqual(preview.views.map(v => v.interaction), ['changed', 'changed'])
    assert.equal(s.snapshot().status, 'inspected')
    assert(!s.snapshot().previewStale)
    await page.waitForFunction(() => document.getElementById('image').naturalWidth === 390)
    await page.click('#compare')
    assert.match(await page.getAttribute('#image', 'src'), /mobile-after\.png$/)
    await page.click('#desktop')
    await page.waitForFunction(() => document.getElementById('image').naturalWidth === 1280)
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.click('#feedback')
    assert.match(await page.inputValue('#prompt'), /example.html at desktop/)
    assert.deepEqual(errors, [])
    const url = 'preview/' + preview.run + '/mobile.png'
    assert.equal((await api.get(url)).status, 401)
    await api.login()
    assert.equal((await api.get('example.html')).status, 404)
    const image = await api.get(url)
    assert.equal(image.headers.get('content-type'), 'image/png')
    assert.equal(image.headers.get('cache-control'), 'no-store')
    const png = Buffer.from(await image.arrayBuffer())
    assert.equal(png.readUInt32BE(16), 390)
    assert.equal(png.readUInt32BE(20), 844)
    assert.equal((await api.get('preview/' + crypto.randomUUID() + '/mobile.png')).status, 404)
    await api.post('logout', {})
    assert.equal((await api.get(url)).status, 401)
    writeFileSync(file, '<p>new revision</p>')
    s.command(action(s, { action: 'refresh' }))
    assert(s.snapshot().previewStale)
    s.close()
    const reopened = openSession(f.root, f)
    assert(reopened.snapshot().previewStale)
    assert.deepEqual(Buffer.from(reopened.screenshot(preview.run, 'mobile')), png)
    const revision = reopened.snapshot().evidence.artifacts[0]
    assert.notEqual(revision.hash, preview.hash)
    const captured = settled(reopened)
    reopened.command(action(reopened, { action: 'preview', file: revision.name, hash: revision.hash }))
    const next = await captured
    assert.equal(next.status, 'inspected')
    assert.equal(next.preview.hash, revision.hash)
    assert(!reopened.snapshot().previewStale)
    assert(reopened.screenshot(next.run, 'desktop'))
    assert(!reopened.screenshot(preview.run, 'mobile'))
    assert(!reopened.screenshot(preview.run, 'desktop-after'))
    reopened.close()
  } finally { await browser.close() }
})

test('opaque browser context blocks app requests and records errors without disclosing secrets', async () => {
  using f = fixture()
  const s = openSession(f.root, f)
  using api = await client(s)
  let reached = false
  api.server.on('request', () => { reached = true })
  const { views } = await inspect(`<p>Isolation check</p>
    <script>
    try { document.cookie; console.error('cookie accessible') } catch { console.error('cookie denied') }
    try { localStorage.length; console.error('storage accessible') } catch { console.error('storage denied') }
    console.error('password=must-not-appear')
    throw Error('demo exception')
    </script><script>fetch('${api.origin}/api/state').catch(()=>{})</script>`,
  AbortSignal.timeout(30000))
  for (const v of views) {
    assert.equal(v.interaction, 'skipped')
    const report = JSON.stringify(v.errors)
    assert.match(report, /cookie denied/)
    assert.match(report, /storage denied/)
    assert.match(report, /demo exception/)
    assert.doesNotMatch(report, /must-not-appear|accessible/)
    assert.match(report, /Content Security Policy|Blocked request/)
  }
  assert(!reached)
  s.close()
})

test('one verification at a time, idempotent retry, stop and recorded script error', async () => {
  using f = fixture()
  const s = openSession(f.root, f)
  const file = 'broken.html'
  writeFileSync(join(s.snapshot().project.path, file),
    '<button onclick="throw Error(\'Broken button\')">Press</button>')
  s.command(action(s, { action: 'refresh' }))
  const check = { action: 'preview', file, hash: s.snapshot().evidence.artifacts[0].hash }
  const first = action(s, check)
  s.command(first)
  assert(s.command(first).duplicate)
  assert.throws(() => s.command(action(s, check)), /active/)
  const interrupted = settled(s)
  s.command(action(s, { action: 'stop' }))
  assert.equal((await interrupted).status, 'interrupted')
  assert(!s.snapshot().preview)
  const completed = settled(s)
  s.command(action(s, check))
  const result = await completed
  assert.equal(result.status, 'failed')
  for (const view of result.preview.views) {
    assert.equal(view.interaction, 'unchanged')
    assert(view.errors.some(e => e.message.includes('Broken button')))
    assert(s.screenshot(result.run, view.view))
  }
  s.close()
})
