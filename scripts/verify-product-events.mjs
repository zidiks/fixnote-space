// node scripts/verify-product-events.mjs. Disposable Chrome and synthetic data only.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chromium } from 'playwright'

const root = new URL('../apps/web/', import.meta.url)
const requireWeb = createRequire(new URL('package.json', root))
const { createServer } = await import(pathToFileURL(requireWeb.resolve('vite')).href)
process.env.VITE_SUPABASE_URL = 'https://stub.invalid'
process.env.VITE_SUPABASE_ANON_KEY = 'test'
process.env.VITE_APP_METRICS_TEST = 'true'
const server = await createServer({
  root: fileURLToPath(root),
  server: { host: '127.0.0.1', port: 0, hmr: false },
})
const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  await server.listen()
  const origin = new URL(server.resolvedUrls.local[0]).origin
  const page = await browser.newPage({
    locale: 'en-US',
    viewport: { width: 1440, height: 900 },
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
  })
  const batches = []
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  page.on('requestfailed', (req) => {
    if (req.url().endsWith('/app-metrics')) errors.push(req.failure().errorText)
  })
  await page.route('**/*', (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin === origin) return route.continue()
    if (url.href !== 'https://stub.invalid/functions/v1/app-metrics') return route.abort()
    batches.push(request.postDataJSON())
    return route.fulfill({ status: 204 })
  })
  const events = () => batches.flatMap((b) => b.events).sort((a, b) => a.seq - b.seq)
  const waitForEvent = async (name) => {
    const until = Date.now() + 8000
    while (Date.now() < until) {
      if (events().some((event) => event.name === name)) return
      await page.waitForTimeout(100)
    }
    const state = await page.evaluate(async () => ({
      analytics: (await import('/src/lib/analytics.ts')).useAnalytics.getState(),
      page: (await import('/src/app/store.ts')).useUi.getState().route.kind,
    }))
    assert.fail(
      `Missing ${name} after ${events().map((e) => e.name)}, ${JSON.stringify({ state, errors })}`,
    )
  }
  await page.goto(`${origin}/?dev-backend`)
  const until = Date.now() + 12000
  while (
    !(await page.evaluate(
      async () => (await import('/src/lib/analytics.ts')).useAnalytics.getState().available,
    ))
  ) {
    if (Date.now() > until) assert.fail('Analytics unavailable on the simulated device')
    await page.waitForTimeout(100)
  }
  // The list automatically previews its first note. Neither that preview nor the
  // direct repository write is an explicit user action.
  const seed = await page.evaluate(async () => {
    const { useUi } = await import('/src/app/store.ts')
    const { chooseAnalytics } = await import('/src/lib/analytics.ts')
    chooseAnalytics('allow')
    const { repo } = await (await import('/src/lib/db.tsx')).openDb()
    const note = await repo.createNote({ content: 'SyntheticAutopreview' })
    useUi.getState().setLayout('notes')
    return note.id
  })
  await page.getByRole('button', { name: 'New note', exact: true }).last().click()
  await waitForEvent('note_opened')
  const id = await page.evaluate(
    async () => (await import('/src/app/store.ts')).useUi.getState().route.id,
  )
  assert.ok(id && id !== seed)
  await page.locator('.tiptap').click()
  for (const part of ['SyntheticPrivateText', ' SecondEdit']) {
    await page.keyboard.insertText(part)
    const until = Date.now() + 8000
    while (
      !(await page.evaluate(
        async ({ id, part }) => {
          const { repo } = await (await import('/src/lib/db.tsx')).openDb()
          return (await repo.getNote(id))?.content.includes(part)
        },
        { id, part },
      ))
    ) {
      if (Date.now() > until) assert.fail('Note edit did not persist')
      await page.waitForTimeout(100)
    }
    await waitForEvent('note_edited')
  }
  const search = page.getByLabel('Search in this list')
  await search.fill('SyntheticMissingResult')
  await waitForEvent('search_empty')
  await search.fill('SyntheticPrivateText')
  await page.locator(`[data-note-id="${id}"]`).click()
  await waitForEvent('search_result_opened')
  assert.deepEqual(errors, [])
  assert.deepEqual(
    events()
      .map((event) => event.name)
      .filter((name) => /^(note|search)_/.test(name)),
    [
      'note_created',
      'note_opened',
      'note_edited',
      'search_started',
      'search_empty',
      'search_result_opened',
    ],
  )
  for (const secret of [seed, id, 'Synthetic', 'SecondEdit']) {
    assert.ok(!JSON.stringify(batches).includes(secret), 'Private note or search data in analytics')
  }
  await page.evaluate(async () =>
    (await import('/src/app/store.ts')).useUi.getState().openSettings('data'),
  )
  await page.locator('[data-analytics-choice=decline]').click()
  await page.locator('[data-analytics-choice=allow]').waitFor()
  const count = batches.length
  await page.evaluate(async () => {
    const { useUi } = await import('/src/app/store.ts')
    useUi.getState().openSettings('general')
    useUi.getState().openSettings(null)
    useUi.getState().navigate({ kind: 'today' })
  })
  await page.waitForTimeout(1200)
  assert.equal(batches.length, count)
  assert.equal(await page.evaluate(() => localStorage.getItem('fixnote.usage.v2')), 'decline')
  console.log(
    'Creation, explicit open, deduplicated edits, empty search and result selection passed.',
  )
} finally {
  await browser.close()
  await server.close()
}
