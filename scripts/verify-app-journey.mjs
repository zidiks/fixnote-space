// node --experimental-strip-types scripts/verify-app-journey.mjs
// Synthetic landing, real app, isolated Chrome profiles. Only the local Vite origin is reachable.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import { measure } from '../apps/landing/src/scripts/measure.ts'

const root = new URL('../apps/web/', import.meta.url)
const requireWeb = createRequire(new URL('package.json', root))
const { createServer } = await import(pathToFileURL(requireWeb.resolve('vite')).href)
process.env.VITE_SUPABASE_URL = 'https://stub.invalid'
process.env.VITE_SUPABASE_ANON_KEY = 'test'
process.env.VITE_APP_METRICS_TEST = 'true'
const server = await createServer({
  root: fileURLToPath(root),
  server: { host: '127.0.0.1', port: 5197, strictPort: true, hmr: false },
})
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const uuidv7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

async function profile(origin, locale = 'en-US') {
  const context = await browser.newContext({
    locale,
    serviceWorkers: 'block',
    reducedMotion: 'reduce',
  })
  context.setDefaultTimeout(15000)
  const batches = []
  const clicks = []
  const errors = []
  const app = `${origin}/?dev-backend`
  await context.route('**/*', (route) => {
    const req = route.request()
    const url = new URL(req.url())
    if (url.origin === origin) return route.continue()
    if (url.origin === 'https://fixnote.space') {
      if (url.pathname === '/e') {
        const event = req.postDataJSON()
        if (event.event === 'open_web_app') clicks.push(event.properties)
        return route.fulfill({ status: 204 })
      }
      return route.fulfill({
        contentType: 'text/html',
        body: '<html lang="en" data-measure="yes"><body><a href="https://app.fixnote.space/">Open Fixnote</a></body></html>',
      })
    }
    // The browser keeps fragments out of HTTP. Forward exactly what it received in the tab.
    if (url.origin === 'https://app.fixnote.space' && url.pathname === '/')
      return route.fulfill({
        contentType: 'text/html',
        body: `<script>location.replace(${JSON.stringify(app)} + location.hash)</script>`,
      })
    if (url.href === 'https://stub.invalid/functions/v1/app-metrics') {
      if (req.method() === 'POST') {
        const headers = req.headers()
        if (headers.authorization !== 'Bearer test' || headers.referer || headers.cookie)
          errors.push('Expected only the test project key and no referer or cookies')
        batches.push(req.postDataJSON())
      }
      return route.fulfill({
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': origin,
          'Access-Control-Allow-Headers': 'Content-Type, Authorization',
          'Access-Control-Allow-Methods': 'POST, OPTIONS',
        },
      })
    }
    return route.abort()
  })
  const page = await context.newPage()
  page.on('pageerror', (err) => errors.push(err.message))
  const events = () => batches.flatMap((b) => b.events)
  const wait = async (label, check) => {
    const until = Date.now() + 15000
    while (!(await check())) {
      if (Date.now() > until)
        assert.fail(`${label} timed out. Events: ${events().map((e) => e.name)}. Errors: ${errors}`)
      await page.waitForTimeout(100)
    }
  }
  const ready = () =>
    wait('app preferences', () =>
      page.evaluate(
        async () => (await import('/src/lib/analytics.ts')).useAnalytics.getState().available,
      ),
    )
  return { context, page, batches, clicks, errors, events, wait, ready }
}

async function returningUser(origin) {
  const { context, page, batches, errors, ready } = await profile(origin, 'ru-RU')
  await page.addInitScript(() => {
    localStorage.setItem('fixnote.ui', JSON.stringify({ state: { layout: 'notes' }, version: 0 }))
  })
  await page.clock.install()
  await page.goto(`${origin}/?dev-backend`)
  await ready()
  const release = page.getByRole('dialog', { name: 'Что нового в Fixnote' })
  const card = page.getByRole('region', { name: 'Статистика использования' })
  await release.or(card).first().waitFor({ timeout: 8000 })
  if (await release.isVisible()) await page.keyboard.press('Escape')
  await card.getByRole('heading', { name: 'Помочь улучшить Fixnote?' }).waitFor({ timeout: 8000 })
  const checkChoice = async () => {
    const buttons = card.getByRole('button')
    await buttons.first().waitFor()
    assert.deepEqual(await buttons.allTextContents(), ['Нет, спасибо', 'Разрешить'])
    assert.doesNotMatch(await card.textContent(), /PostHog/i)
    assert.equal(
      await card.locator('p').textContent(),
      'Делитесь статистикой, чтобы мы быстрее находили ошибки и делали Fixnote удобнее. Без текста заметок. Что передаётся',
    )
  }
  await checkChoice()

  // Seeing the prompt once leaves the choice open in Settings without opting in.
  await page.reload()
  await ready()
  await page.clock.runFor(20_000)
  assert.equal(await release.count(), 0)
  assert.equal(await card.count(), 0)
  await page.evaluate(async () =>
    (await import('/src/app/store.ts')).useUi.getState().openSettings('data'),
  )
  await checkChoice()
  assert.equal(await page.evaluate(() => localStorage.getItem('fixnote.usage.v2')), null)
  assert.equal(batches.length, 0)
  assert.deepEqual(errors, [])
  await context.close()
}

async function exercise(origin, declineFirst) {
  const { context, page, batches, clicks, errors, events, wait, ready } = await profile(origin)
  const arrivals = () => events().filter((e) => e.name === 'landing_arrived')
  const stored = (key) => page.evaluate((k) => localStorage.getItem(k), key)
  const data = async () => {
    await page.evaluate(async () => {
      const { useUi } = await import('/src/app/store.ts')
      useUi.getState().setLayout('notes')
      useUi.getState().openSettings('data')
    })
  }
  const choose = async (decision) => {
    await page.locator(`[data-analytics-choice="${decision}"]`).click()
    assert.equal(await stored('fixnote.usage.v2'), decision)
  }
  const off = async () => {
    await choose('decline')
    assert.equal(await stored('fixnote.journey.v2'), null)
    const count = batches.length
    await page.evaluate(async () =>
      (await import('/src/app/store.ts')).useUi.getState().openSettings('general'),
    )
    await page.waitForTimeout(1100)
    assert.equal(batches.length, count)
    await data()
  }

  await page.goto('https://fixnote.space/?utm_source=test&utm_campaign=synthetic')
  await page.evaluate(measure, '/')
  await page.getByRole('link', { name: 'Open Fixnote' }).click()
  await page.waitForURL((u) => u.origin === origin)
  await ready()
  await data()
  await wait('landing click', () => clicks.length > 0)
  assert.equal(clicks.length, 1)
  const { handoff, session: tab, visitor, view } = clicks[0]
  assert.match(handoff, uuid)
  assert.match(visitor, uuid)
  assert.equal(new URL(page.url()).hash, '')
  assert.equal(new URL(page.url()).search, '?dev-backend')
  assert.equal(await stored('fixnote.journey.v2'), null)
  assert.ok(
    !(await page.evaluate(
      (token) => JSON.stringify([localStorage, sessionStorage]).includes(token),
      handoff,
    )),
  )
  await page.waitForTimeout(1100)
  assert.equal(batches.length, 0)
  if (declineFirst) await off()
  await choose('allow')
  await wait('first opt-in batch', () => batches.length > 0)
  const first = batches[0]
  assert.match(first.journey, uuid)
  assert.match(first.session, uuidv7)
  assert.notEqual(first.journey, first.session)
  assert.notEqual(first.journey, handoff)
  assert.ok((await stored('fixnote.journey.v2')).includes(first.journey))
  if (declineFirst) {
    assert.equal(arrivals().length, 0)
    assert.notEqual(first.journey, visitor)
    assert.ok(!JSON.stringify(batches).includes(handoff))
  } else {
    // Fresh user adopts landing visitor ID as journey so site + app live on one PostHog Person.
    assert.equal(first.journey, visitor)
    assert.deepEqual(
      arrivals().map((e) => e.handoff),
      [handoff],
    )
    await page.reload()
    await wait('returning session', () => batches.some((b) => b.session !== first.session))
    const returned = batches.at(-1)
    assert.equal(returned.journey, first.journey)
    assert.match(returned.session, uuidv7)
    assert.notEqual(returned.session, first.session)
    assert.deepEqual(
      arrivals().map((e) => e.handoff),
      [handoff],
    )
    await data()
    await off()
    const previousCount = batches.length
    await choose('allow')
    await wait('renewed consent', () => batches.length > previousCount)
    assert.match(batches.at(-1).journey, uuid)
    assert.notEqual(batches.at(-1).journey, first.journey)
    assert.deepEqual(
      arrivals().map((e) => e.handoff),
      [handoff],
    )
    assert.ok(events().every((e) => e.handoff === undefined || e.name === 'landing_arrived'))
  }
  for (const secret of [tab, view, 'synthetic'])
    assert.ok(!JSON.stringify(batches).includes(secret))
  assert.deepEqual(errors, [])
  await context.close()
}

try {
  await server.listen()
  const origin = new URL(server.resolvedUrls.local[0]).origin
  await exercise(origin, false)
  await exercise(origin, true)
  await returningUser(origin)
  console.log('Landing to app, opt-in, reload, withdrawal, refusal and returning user passed.')
} finally {
  await browser.close()
  await server.close()
}
