import { mkdtempDisposableSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { redact } from './workspace.mjs'

const url = 'https://artifact.invalid/'
const headers = {
  'Content-Type': 'text/html; charset=utf-8',
  'Content-Security-Policy': "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-DNS-Prefetch-Control': 'off',
  'Referrer-Policy': 'no-referrer'
}

async function capture(browser, html, view, width, height, images) {
  const mobile = view === 'mobile'
  const context = await browser.newContext({ viewport: { width, height }, isMobile: mobile, hasTouch: mobile,
    offline: true, serviceWorkers: 'block', acceptDownloads: false, permissions: [] })
  const errors = []
  function issue(kind, message = '') {
    if (errors.length < 6) errors.push({ kind, message: redact(message).slice(0, 180) })
  }
  try {
    let served = false
    await context.route('**/*', route => {
      if (!served && route.request().url() === url) {
        served = true
        return route.fulfill({ headers, body: html })
      }
      issue('Blocked request')
      return route.abort()
    })
    await context.routeWebSocket('**/*', socket => {
      issue('Blocked socket')
      return socket.close()
    })
    const page = await context.newPage()
    page.setDefaultTimeout(3000)
    page.on('pageerror', error => issue('JavaScript', error.message))
    page.on('console', msg => { if (msg.type() === 'error') issue('Console', msg.text()) })
    page.on('dialog', dialog => { issue('Dialog blocked'); void dialog.dismiss().catch(() => {}) })
    await page.goto(url, { waitUntil: 'load' })
    async function shot(key) {
      if (page.url() !== url) throw Error('Navigation blocked')
      const text = await page.locator('body').innerText()
      if (redact(text) !== text) throw Error('Sensitive text')
      images[key] = await page.screenshot({ animations: 'disabled', timeout: 5000 })
      return text
    }
    const before = await shot(view)
    const button = page.locator('button:visible:enabled').first()
    let interaction = 'skipped'
    if (await button.count()) {
      try {
        if (mobile) await button.tap()
        else await button.click()
        const after = await shot(view + '-after')
        interaction = before !== after ? 'changed' : 'unchanged'
      } catch {
        interaction = 'failed'
        issue('Interaction failed')
      }
    }
    return { view, width, height, interaction, errors }
  } finally { await context.close() }
}

export async function inspect(html, signal) {
  const { chromium } = await import('playwright-core')
  using home = mkdtempDisposableSync(join(tmpdir(), 'guild-browser-'))
  signal.throwIfAborted()
  const browser = await chromium.launch({
    chromiumSandbox: true, timeout: 10000,
    env: { HOME: home.path, TMPDIR: home.path, PATH: '/usr/bin:/bin' },
    args: ['--host-resolver-rules=MAP * ~NOTFOUND', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp']
  })
  const stop = () => { void browser.close().catch(() => {}) }
  signal.addEventListener('abort', stop, { once: true })
  try {
    signal.throwIfAborted()
    const images = {}
    const views = [await capture(browser, html, 'mobile', 390, 844, images),
      await capture(browser, html, 'desktop', 1280, 800, images)]
    return { version: browser.version(), views, images }
  } finally {
    signal.removeEventListener('abort', stop)
    await browser.close()
  }
}
