// node scripts/verify-gift-flow.mjs — a disposable browser profile and a local
// dev backend. The browser never contacts Supabase or sends a real sign-in email.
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
const id = '11111111-2222-4333-8444-555555555555'
const email = 'gift-flow@example.invalid'
const greeting = 'A private message'
const code = '123456'
const directLink = `fixnote://gift#gift=${id}`
const alias = 'b8332ef0-0ca9-4ce8-9d0d-827f14652736'
let lookups = 0
const events = []
const errors = []
const visits = new Set()
async function desktopClick(page) {
  const link = page.locator('.gift-app-link')
  assert.equal(await link.getAttribute('href'), directLink)
  const href = await link.evaluate((el) => {
    // Capture the navigation target without launching a real installed app.
    el.addEventListener('click', (event) => event.preventDefault(), { once: true })
    el.click()
    return el.getAttribute('href')
  })
  await page.waitForFunction(
    (expected) => document.querySelector('.gift-app-link')?.getAttribute('href') === expected,
    directLink,
  )
  return href
}
const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  await server.listen()
  const origin = new URL(server.resolvedUrls.local[0]).origin
  const open = async (kind) => {
    const paid = kind === 'paid'
    const campaign = paid || kind === 'public'
    const page = await browser.newPage({
      locale: 'en-US',
      viewport: { width: 1280, height: 720 },
      reducedMotion: 'reduce',
      serviceWorkers: 'block',
    })
    page.on('pageerror', (err) => errors.push(err.message))
    await page.route('**/*', (route) => {
      const request = route.request()
      const url = new URL(request.url())
      if (url.origin === origin) return route.continue()
      if (url.origin !== 'https://stub.invalid') return route.abort()
      if (url.pathname === '/functions/v1/app-metrics') {
        const headers = request.headers()
        if (headers.authorization !== 'Bearer test' || headers.cookie || headers.referer)
          errors.push('Request headers')
        const body = request.postDataJSON()
        for (const value of [email, id, greeting, 'secret-click', 'private-error', ...visits]) {
          if (JSON.stringify(body).includes(value)) errors.push('Private data in analytics')
        }
        events.push(...body.events)
        return route.fulfill({ status: 204 })
      }
      if (url.pathname === '/rest/v1/rpc/app_metrics_link') {
        lookups++
        return route.fulfill({ json: { alias, period: Math.floor(Date.now() / (90 * 86400000)) } })
      }
      if (url.pathname === '/rest/v1/rpc/pro_gift_x' || url.pathname === '/rest/v1/rpc/pro_gift') {
        const args = request.postDataJSON()
        if (args.p_visit) visits.add(args.p_visit)
        return route.fulfill({
          json: args.p_claim
            ? { state: 'success', until: '2030-01-31' }
            : {
                state: kind === 'personal' ? 'login' : 'ready',
                months: 1,
                public_campaign: campaign,
                friend: kind === 'friend',
                message: kind === 'friend' || kind === 'private' ? greeting : null,
              },
        })
      }
      return route.abort()
    })
    const tags = paid
      ? '&utm_source=x&utm_medium=paid_social&utm_content=ny27_b&twclid=secret-click'
      : ''
    await page.goto(`${origin}/?dev-backend${tags}#gift=${id}`)
    await page.locator('.gift-account [type=email]').waitFor()
    return page
  }
  for (const kind of ['private', 'personal', 'public']) {
    const plain = await open(kind)
    const message = await plain.locator('.gift-message').textContent()
    const recipient = await plain.locator('.gift-recipient-primary').textContent()
    if (kind === 'public') {
      assert.match(message, /ChatGPT and Claude/)
      assert.match(recipient, /email.*code/)
    } else if (kind === 'personal') {
      assert.doesNotMatch(message, /ChatGPT and Claude/)
      assert.equal(recipient, 'Use the email address that received this gift.')
    } else {
      assert.equal(message, greeting)
    }
    assert.equal(await desktopClick(plain), directLink)
    await plain.close()
  }
  assert.equal(visits.size, 0)
  const page = await open('friend')
  assert.equal(await page.locator('.gift-message').textContent(), greeting)
  await page.locator('.gift-body [data-analytics-choice=decline]').click()
  assert.equal(await desktopClick(page), directLink)
  await page.locator('.gift-account [type=email]').fill(email)
  await page.getByRole('button', { name: 'Send code', exact: true }).click()
  await page.locator('.gift-account [autocomplete=one-time-code]').waitFor()
  await page.close()

  const ad = await open('paid')
  const modal = ad.locator('.gift-body')
  assert.match(await modal.locator('.gift-message').textContent(), /ChatGPT and Claude/)
  assert.match(await modal.locator('.gift-recipient-primary').textContent(), /email.*code/)
  const allow = modal.locator('[data-analytics-choice=allow]')
  await allow.waitFor()
  const decline = modal.locator('[data-analytics-choice=decline]')
  const checkChoice = async (dark) => {
    await ad.emulateMedia({ colorScheme: dark ? 'dark' : 'light' })
    const black = 'rgb(0, 0, 0)'
    const white = 'rgb(255, 255, 255)'
    await ad.waitForFunction(
      ([background, color]) => {
        const el = document.querySelector('.gift-analytics [data-analytics-choice=allow]')
        return (
          el &&
          getComputedStyle(el).backgroundColor === background &&
          getComputedStyle(el).color === color
        )
      },
      dark ? [white, black] : [black, white],
      { timeout: 4000 },
    )
    assert.equal((await allow.boundingBox()).width, (await decline.boundingBox()).width)
    const card = await ad.locator('.gift-analytics').boundingBox()
    const submit = await modal.locator('[type=submit]').boundingBox()
    assert.ok(card.x + card.width <= submit.x || card.y >= submit.y + submit.height)
  }
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 1280, height: 720 },
  ]) {
    await ad.setViewportSize(viewport)
    await checkChoice(true)
    await checkChoice(false)
    assert.ok(await allow.evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight))
    assert.ok(await modal.evaluate((el) => el.scrollWidth <= el.clientWidth))
  }
  assert.equal(events.length, 0)
  assert.equal(lookups, 0)
  await allow.click()
  const handoffs = []
  for (let i = 0; i < 2; i++) {
    const href = await desktopClick(ad)
    const token = new URL(href).searchParams.get('fn_visit')
    assert.match(token, /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/)
    assert.equal(href, `fixnote://gift?fn_visit=${token}#gift=${id}`)
    assert.ok(!visits.has(token))
    handoffs.push(token)
  }
  assert.notEqual(handoffs[0], handoffs[1])

  // Closing and reopening from Settings keeps the same ad visit. Login will
  // subsequently remount the inner letter twice, without counting extra views.
  await ad.locator('.gift-toolbar button').click()
  await ad.evaluate(async () =>
    (await import('/src/app/store.ts')).useUi.getState().openSettings('account'),
  )
  await ad.getByRole('button', { name: 'Open gift', exact: true }).click()
  const address = modal.locator('[type=email]')
  await address.focus()
  await address.fill('invalid')
  await modal.getByRole('button', { name: 'Send code' }).click()
  await address.clear()
  await address.fill(email)
  await ad.evaluate(async () => {
    const { devBackend } = await import('/src/lib/account/dev-backend.ts')
    const send = devBackend.sendCode
    devBackend.sendCode = async () => {
      devBackend.sendCode = send
      throw new Error('private-error')
    }
  })
  await address.press('Enter')
  await modal.getByRole('alert').waitFor()
  await address.press('Enter')
  const otp = modal.locator('[autocomplete=one-time-code]')
  await otp.fill('000000')
  await otp.press('Enter')
  await modal.getByRole('alert').waitFor()
  await otp.fill(code)
  await otp.press('Enter')
  const list = modal.locator('[aria-label="recovery phrase"]')
  await list.waitFor()
  const words = await list
    .locator('li')
    .evaluateAll((items) => items.map((li) => li.lastChild.textContent))
  await modal.getByRole('button', { name: 'I wrote it down' }).click()
  const answers = modal.locator('[aria-label^="Word "]')
  for (let i = 0; i < 3; i++) await answers.nth(i).fill('incorrect-answer')
  await modal.locator('button[type=submit]').click()
  await modal.getByRole('alert').waitFor()
  for (let i = 0; i < 3; i++) {
    const input = answers.nth(i)
    const index = Number((await input.getAttribute('aria-label')).split(' ')[1])
    await input.fill(words[index - 1])
  }
  await modal.locator('button[type=submit]').click()
  await modal.getByRole('button', { name: 'Accept gift' }).click()
  const flush = ad.waitForResponse(
    (r) =>
      r.url().endsWith('/app-metrics') &&
      r
        .request()
        .postDataJSON()
        .events.some((e) => e.name === 'gift_closed' && e.step === 'done'),
  )
  await modal.getByRole('button', { name: 'Open Fixnote' }).click()
  await flush
  assert.deepEqual(errors, [])
  assert.equal(visits.size, 1)
  assert.equal(lookups, 1)
  assert.deepEqual(
    events.filter((e) => e.name === 'account_linked').map((e) => e.account_alias),
    [alias],
  )
  assert.deepEqual(
    events
      .filter((event) => event.name === 'gift_open_app')
      .sort((a, b) => a.seq - b.seq)
      .map((event) => event.handoff),
    handoffs,
  )
  const funnel = events
    .filter(
      (event) =>
        event.flow === 'gift' && event.name !== 'action_repeated' && event.name !== 'gift_open_app',
    )
    .sort((a, b) => a.seq - b.seq)
  assert.deepEqual(
    funnel.map((event) => event.name),
    [
      'gift_viewed',
      'gift_ready',
      'gift_closed',
      'gift_reopened',
      'gift_viewed',
      'gift_ready',
      'email_started',
      'send_code_clicked',
      'email_invalid',
      'send_code_clicked',
      'send_code_failed',
      'send_code_clicked',
      'code_sent',
      'code_started',
      'verify_code_clicked',
      'verify_code_failed',
      'verify_code_clicked',
      'code_verified',
      'setup_started',
      'setup_continue',
      'setup_invalid',
      'account_created',
      'gift_claim_clicked',
      'gift_claimed',
      'gift_closed',
    ],
  )
  assert.deepEqual(
    funnel.filter((e) => e.name === 'gift_closed').map((e) => e.step),
    ['email', 'done'],
  )
  assert.ok(funnel.every((e) => e.channel === 'x_paid' && e.creative === 'ny27_b'))
  assert.ok(!events.some((event) => Object.values(event).includes(code)))
  // A subscriber can keep a friend's invitation for later or remove the local
  // reminder. Opening it from Settings must never consume the invite.
  const friend = '22222222-2222-4333-8444-555555555555'
  let claims = 0
  let available = false
  await ad.route('**/rest/v1/rpc/pro_gift', (route) => {
    const request = route.request().postDataJSON()
    assert.equal(request.p_id, friend)
    if (request.p_claim) claims++
    return route.fulfill({
      json: available ? { state: 'ready', friend: true, days: 14 } : { state: 'paid' },
    })
  })
  const receive = () =>
    ad.evaluate(async (id) => {
      const { receiveGift } = await import('/src/lib/gifts.ts')
      receiveGift(`#gift=${id}`)
    }, friend)
  await receive()
  await modal.getByText(/still have a subscription/).waitFor()
  assert.equal(await modal.getByRole('button', { name: 'Accept gift' }).count(), 0)
  await ad.locator('.gift-toolbar button').click()
  await ad.evaluate(async () => {
    const { usePlan } = await import('/src/lib/plan.ts')
    usePlan.setState({ info: { ...usePlan.getState().info, plan: 'pro', status: 'active' } })
    const { useUi } = await import('/src/app/store.ts')
    useUi.getState().openSettings('account')
  })
  await ad.getByText(/while your Pro subscription is active/).waitFor()
  await ad.getByRole('button', { name: 'Open gift', exact: true }).click()
  await modal.getByRole('button', { name: 'Remove from list' }).click()
  await modal.waitFor({ state: 'hidden' })
  assert.equal(
    await ad.evaluate((id) => localStorage.getItem('fixnote.pending-gifts')?.includes(id), friend),
    false,
  )
  available = true
  await receive()
  await modal.getByRole('button', { name: 'Accept gift' }).waitFor()
  assert.equal(claims, 0)
  assert.deepEqual(errors, [])
  console.log(
    'Gift copy, sign-in, claim, X attribution, paid previews and reminder removal passed.',
  )
} finally {
  await browser.close()
  await server.close()
}
