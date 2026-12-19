/** Offline smoke test of the actual Chromium extension. Build dist first. */
import assert from 'node:assert/strict'
import { cpSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import sodium from 'libsodium-wrappers'
import { chromium } from 'playwright'

// A background tab has no temporary activeTab grant. Give only the offline test
// copy access to the fixture hosts. Never change dist or the store archives.
const dir = join(import.meta.dirname, 'releases', 'test-profile-extension')
cpSync(join(import.meta.dirname, 'dist'), dir, { recursive: true })
const file = join(dir, 'manifest.json')
const manifest = JSON.parse(readFileSync(file, 'utf8'))
manifest.host_permissions.push(
  'https://x.com/*',
  'https://fixture.example/*',
  'https://www.youtube.com/*',
  'https://mail.google.com/*',
  'https://github.com/*',
)
writeFileSync(file, JSON.stringify(manifest))
await sodium.ready
const variant = sodium.base64_variants.URLSAFE_NO_PADDING
const keys = sodium.crypto_box_keypair()
const publicKey = sodium.to_base64(keys.publicKey, variant)
const ctx = await chromium.launchPersistentContext('', {
  channel: 'chromium',
  headless: true,
  args: [
    '--host-resolver-rules=MAP * ~NOTFOUND',
    `--disable-extensions-except=${dir}`,
    `--load-extension=${dir}`,
  ],
})
ctx.setDefaultTimeout(7500)
try {
  const bg = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent('serviceworker'))
  const base = new URL('.', bg.url()).href
  const request = {
    id: '11111111-1111-1111-1111-111111111111',
    secret: 'local-only-test-secret',
    code: 'AB42',
  }
  const auth = {
    status: 'approved',
    publicKey,
    token: 'test-only-pairing-token',
    pro: true,
    label: 'Test browser',
  }
  let approved = false
  const fixtures = {
    'fixture.example':
      '<article><p>Article body</p><nav>Ignore</nav><div contenteditable>Draft</div><div style="display:none">Hidden</div></article>',
    'www.youtube.com':
      '<ytd-watch-metadata><h1>Video</h1><div id="description">Description</div></ytd-watch-metadata><article>Related</article>',
    'mail.google.com': '<main>Private inbox</main>',
    'github.com': '<section id="readme"><article>README</article></section><footer>Footer</footer>',
  }
  await ctx.route('https://**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.pathname.endsWith('/request')) return route.fulfill({ json: request })
    if (url.pathname.endsWith('/poll'))
      return route.fulfill({ json: approved ? auth : { status: 'pending' } })
    if (url.hostname === 'x.com')
      return route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: `<title>Зачем городу нужны деревья</title>
      <article data-testid="tweet"><a href="/abc/status/1"><time>1</time></a><div data-testid="tweetText">Other post</div><button data-testid="bookmark">Bookmark</button></article>
      <article><a href="/abc/status/42"><time>2</time></a><div data-testid="tweetText"><p>Тень деревьев снижает температуру тротуара в жаркий день.</p><p>Чем шире крона, тем больше прохладных мест для отдыха.</p><form>Private</form><div hidden>Secret</div></div></article>`,
      })
    if (fixtures[url.hostname])
      return route.fulfill({
        contentType: 'text/html',
        body: `<title>Test</title>${fixtures[url.hostname]}`,
      })
    return route.abort()
  })
  // Only test data leaves the extension, captured in this worker's memory.
  await bg.evaluate(() => {
    globalThis.requests = []
    globalThis.fetch = async (url, init) => {
      if (globalThis.offline) throw new TypeError('Offline test')
      if (url.endsWith('/save')) globalThis.requests.push(JSON.parse(init.body))
      return Response.json({ ok: true })
    }
  })
  await bg.evaluate(() => chrome.runtime.openOptionsPage())
  const options = await Promise.any(
    ctx.pages().map(async (p) => {
      await p.waitForURL(`${base}options.html`)
      return p
    }),
  )
  options.on('pageerror', (err) => console.error(err))
  await options.locator('#connect').click()
  await options.locator('#code span').first().waitFor()
  await options
    .locator('main')
    .screenshot({ path: join(import.meta.dirname, 'releases', 'connect.png') })
  assert.equal(await options.locator('#code').textContent(), request.code)
  assert.equal(
    await options.locator('#open-desktop').getAttribute('href'),
    `fixnote://extension?id=${request.id}`,
  )
  await options.reload()
  await options.locator('#code span').first().waitFor()
  approved = true
  await options.locator('#view-connected').waitFor()
  const page = await ctx.newPage()
  await page.goto('https://x.com/abc/status/42')
  await page.locator('p').first().selectText()
  // Keep the fixture active, as when a user opens the toolbar popup.
  async function popup() {
    await page.bringToFront()
    const opened = ctx.waitForEvent('page')
    await bg.evaluate(() =>
      chrome.tabs.create({ url: chrome.runtime.getURL('popup.html'), active: false }),
    )
    const ui = await opened
    await ui.waitForLoadState()
    await ui.locator('form').waitFor()
    return ui
  }
  async function checkSelectedIcon(tab) {
    const strokes = await tab
      .locator('label:has(:checked) svg [stroke]')
      .evaluateAll((paths) => paths.map((path) => getComputedStyle(path).stroke))
    const brand = await tab.locator('#save').evaluate((el) => getComputedStyle(el).backgroundColor)
    assert.ok(strokes.length > 0)
    for (const stroke of strokes) assert.equal(stroke, brand)
  }
  const ui = await popup()
  await ui.emulateMedia({ colorScheme: 'light' })
  await ui.evaluate(() => document.fonts.ready)
  assert.ok(
    await ui.evaluate(() =>
      Array.from(document.fonts).some(
        (face) => face.family.includes('Inter Variable') && face.status === 'loaded',
      ),
    ),
  )
  assert.equal(await ui.locator('input[name=mode]').count(), 2)
  assert.equal(await ui.locator('svg').count(), 3)
  assert.equal(
    await ui.locator('#save').evaluate((el) => getComputedStyle(el).color),
    'rgb(255, 255, 255)',
  )
  await ui.locator('body').screenshot({ path: join(import.meta.dirname, 'releases', 'quote.png') })
  assert.equal(await ui.locator('input:checked').inputValue(), 'note')
  await checkSelectedIcon(ui)
  const quote = await ui.locator('#excerpt').textContent()
  assert.match(quote, /Тень/)
  assert.doesNotMatch(quote, /крона/)
  await ui.locator('#link').click()
  await checkSelectedIcon(ui)
  assert.equal(await ui.locator('#excerpt').textContent(), page.url())
  await ui.locator('body').screenshot({ path: join(import.meta.dirname, 'releases', 'link.png') })
  await ui.locator('#note').click()
  await ui.locator('#title').fill('Edited title')
  await ui.locator('#save').click()
  await ui.locator('#open').waitFor()
  const sent = await bg.evaluate(() => globalThis.requests)
  assert.equal(sent.length, 1)
  assert.deepEqual(Object.keys(sent[0]), ['sealed'])
  const open = (item) =>
    JSON.parse(
      sodium.to_string(
        sodium.crypto_box_seal_open(
          sodium.from_base64(item.sealed, variant),
          keys.publicKey,
          keys.privateKey,
        ),
      ),
    )
  const payload = open(sent[0])
  assert.deepEqual(payload, {
    v: 1,
    kind: 'link',
    receivedAt: payload.receivedAt,
    clip: 'note',
    url: page.url(),
    title: 'Edited title',
    selection: quote,
  })
  await ui.close()
  await page.evaluate(() => window.getSelection().removeAllRanges())
  const article = await popup()
  await article.emulateMedia({ colorScheme: 'dark' })
  await checkSelectedIcon(article)
  assert.equal(
    await article.locator('#save').evaluate((el) => getComputedStyle(el).color),
    'rgb(255, 255, 255)',
  )
  await article
    .locator('body')
    .screenshot({ path: join(import.meta.dirname, 'releases', 'page.png') })
  const text = await article.locator('#excerpt').textContent()
  assert.match(text, /крона/)
  assert.doesNotMatch(text, /Private|Secret|Other post/)
  await article.locator('#link').click()
  await checkSelectedIcon(article)
  await bg.evaluate(() => {
    globalThis.offline = true
  })
  await article.locator('#save').click()
  await article.locator('#status[data-kind=error]').waitFor()
  assert.equal(await article.locator('input:checked').inputValue(), 'link')
  await bg.evaluate(() => {
    globalThis.offline = false
  })
  await article.locator('#save').click()
  await article.locator('#open').waitFor()
  const bookmark = open(await bg.evaluate(() => globalThis.requests[1]))
  assert.deepEqual(bookmark, {
    v: 1,
    kind: 'link',
    receivedAt: bookmark.receivedAt,
    clip: 'link',
    url: page.url(),
    title: 'Зачем городу нужны деревья',
  })
  await article.close()
  for (const [path, expected] of [
    ['fixture.example/post#section', 'Article body'],
    ['fixture.example/post.pdf#page=7', null],
    ['www.youtube.com/watch?v=42&t=60', 'Description'],
    ['github.com/example/repo', 'README'],
    ['mail.google.com/mail/u/0/', null],
    ['x.com/home', null],
  ]) {
    await page.goto(`https://${path}`)
    const preview = await popup()
    assert.equal(await preview.locator('#excerpt').textContent(), expected ?? page.url())
    assert.equal(await preview.locator('input:checked').inputValue(), 'note')
    await preview.close()
  }
  await page.locator('button').click()
  assert.equal(await bg.evaluate(() => globalThis.requests.length), 2)
  await options.locator('.site').first().click()
  await options.waitForFunction(async () => (await chrome.storage.sync.get('social')).social?.x)
  await bg.evaluate(() => chrome.action.setBadgeText({ text: '' }))
  await page.reload()
  await page.locator('button').click()
  await options.waitForFunction(async () => (await chrome.action.getBadgeText({})) === '✓')
  const social = open(await bg.evaluate(() => globalThis.requests[2]))
  assert.equal(social.url, 'https://x.com/abc/status/1')
  assert.equal(social.source, 'x')
  assert.equal(social.text, 'Other post')
  await bg.evaluate(() => {
    globalThis.offline = true
  })
  await options.locator('#unpair').click()
  await options.locator('#disconnect-error').waitFor()
  await bg.evaluate(() => {
    globalThis.offline = false
  })
  await options.locator('#unpair').click()
  await options.locator('#view-start').waitFor()
  console.log(
    'Chromium: paired, resumed, previewed notes and links, verified sealed quote, bookmark, social opt-in, offline retry, site fixtures and disconnect.',
  )
} finally {
  await ctx.close()
}
