// node --experimental-strip-types scripts/verify-landing-handoff.mjs
// A synthetic landing page with real browser link activation. All requests are intercepted.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { measure } from '../apps/landing/src/scripts/measure.ts'

const landing = 'https://fixnote.space/'
const app = 'https://app.fixnote.space/'
const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  const context = await browser.newContext({ serviceWorkers: 'block' })
  context.setDefaultTimeout(5000)
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin === new URL(landing).origin)
      return route.fulfill({
        contentType: 'text/html',
        body: `<html lang="en"><body><a id="open" data-analytics="hero-web" href="${app}" target="_blank"><span>Try</span></a></body></html>`,
      })
    if (url.origin === new URL(app).origin)
      return route.fulfill({ contentType: 'text/html', body: '<p>App</p>' })
    return route.abort()
  })
  const page = await context.newPage()
  await page.goto(`${landing}?utm_source=x&utm_campaign=test`)
  await page.evaluate(() => {
    window.events = []
    navigator.sendBeacon = (_, data) => {
      window.events.push(JSON.parse(data))
      return true
    }
  })
  await page.evaluate(measure, '/')
  const setConsent = async (allowed) =>
    page.evaluate((on) => {
      document.documentElement.dataset.measure = on ? 'yes' : 'no'
      dispatchEvent(new Event('site-consent'))
    }, allowed)
  const link = page.locator('#open')
  const clicks = async () =>
    page.evaluate(() => window.events.filter((e) => e.event === 'open_web_app'))
  const open = async (href, options = {}) => {
    await link.evaluate((a, url) => {
      a.href = url
    }, href)
    await link.evaluate(
      (a, modified) => {
        if (modified) a.removeAttribute('target')
        else a.target = '_blank'
      },
      !!(options.button || options.modifiers),
    )
    const next = context.waitForEvent('page')
    await link.locator('span').click(options)
    const tab = await next
    await tab.waitForURL('https://app.fixnote.space/**')
    const url = tab.url()
    await tab.close()
    await page.waitForFunction((url) => document.getElementById('open').href === url, href)
    return url
  }
  assert.equal(await open(app), app)
  assert.equal((await clicks()).length, 0)
  await setConsent(true)
  const tokens = new Set()
  for (const options of [{}, { button: 'middle' }, { modifiers: ['ControlOrMeta'] }]) {
    const url = new URL(await open(app, options))
    assert.match(
      url.hash,
      /^#fn_visit=[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    )
    assert.equal(url.search, '')
    const { handoff, session, visitor, view, cta_id } = (await clicks()).at(-1).properties
    assert.equal(url.hash, `#fn_visit=${handoff}.${visitor}`)
    assert.equal(cta_id, 'hero-web')
    assert.notEqual(handoff, session)
    assert.notEqual(handoff, visitor)
    assert.notEqual(handoff, view)
    tokens.add(handoff)
    const storage = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))
    assert.ok(!storage.includes(handoff))
  }
  assert.equal(tokens.size, 3)
  for (const path of ['#gift=demo', '?utm_source=x#gift=demo', '#invites']) {
    assert.equal(await open(app + path), app + path)
    assert.equal((await clicks()).at(-1).properties.handoff, undefined)
  }
  for (const path of ['?open=1', 'notes/']) {
    const opened = new URL(await open(app + path))
    const { handoff, visitor } = (await clicks()).at(-1).properties
    assert.equal(opened.hash, `#fn_visit=${handoff}.${visitor}`)
    assert.equal(
      opened.pathname + opened.search,
      new URL(app + path).pathname + new URL(app + path).search,
    )
  }
  const total = (await clicks()).length
  await link.evaluate((a, url) => {
    a.href = url
    a.addEventListener('click', (e) => e.preventDefault(), { once: true })
  }, app)
  await link.click()
  assert.equal((await clicks()).length, total)
  assert.equal(await link.getAttribute('href'), app)
  await setConsent(false)
  assert.equal(await open(app), app)
  assert.equal((await clicks()).length, total)
  // The actual hero link has no target and must stay a same-tab link, including on Enter.
  await setConsent(true)
  await link.evaluate((a) => a.removeAttribute('target'))
  await link.press('Enter')
  await page.waitForURL(`${app}#fn_visit=*`)
  assert.equal(context.pages().length, 1)
  assert.ok(!tokens.has(new URL(page.url()).hash.slice('#fn_visit='.length)))
  console.log(
    'Landing consent, fresh handoffs, native clicks, preserved links and withdrawal passed.',
  )
} finally {
  await browser.close()
}
