/** Offline smoke test of the actual Chromium extension. Build dist first. */
import assert from 'node:assert/strict'
import { cpSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import sodium from 'libsodium-wrappers'
import { chromium } from 'playwright'
import { pages } from './verify-pages.mjs'

// A background tab has no temporary activeTab grant. Give only the offline test
// copy access to the fixture hosts. Never change dist or the store archives.
const dir = join(import.meta.dirname, 'releases', 'test-profile-extension')
cpSync(join(import.meta.dirname, 'dist'), dir, { recursive: true })
const file = join(dir, 'manifest.json')
const manifest = JSON.parse(readFileSync(file, 'utf8'))
manifest.host_permissions.push(
  ...new Set(pages.map((fixture) => `https://${fixture.path.split('/')[0]}/*`)),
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
  // X's article reader on /status/ uses semantic markup, without test ids or a <time>.
  // Use the media order of a long article. Each player also paints a thumbnail and controls.
  const mediaOrder = 'IIVIVVVVVVIVVVVVVIIVVVIVVVIVIIIIIVIVIIIVVIV'
  const reader = `<div class="x-article-body">
    <div style="display:contents"><p>First <em>paragraph</em></p></div>
    ${[...mediaOrder]
      .map(
        (kind, i) => `<figure>${
          kind === 'I'
            ? `<a href="/writer/article/123/media/${i}"><img src="https://pbs.twimg.com/media/${i}.jpg"></a>`
            : `<div><video src="https://video.twimg.com/amplify_video/${i}.mp4" poster="https://pbs.twimg.com/amplify_video_thumb/${i}.jpg"></video>
        <div><img src="https://pbs.twimg.com/amplify_video_thumb/${i}?format=webp"><span>02:45</span></div></div>`
        }</figure>
        <p>Paragraph ${i}</p>`,
      )
      .join('')}
    <div class="x-article-code"><div>javascript<button>Copy</button></div>
      <div class="x-article-code-body"><pre><code>const value = 42</code></pre></div></div>
    <h2>Section</h2><ol><li>Example</li></ol><p>Last paragraph</p>
    <div contenteditable>Draft reply</div>
  </div>`
  await ctx.route('https://**/*', (route) => {
    const url = new URL(route.request().url())
    const example = pages.find((fixture) => url.href === `https://${fixture.path}`)
    if (example)
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body: example.html })
    if (url.pathname.endsWith('/request')) return route.fulfill({ json: request })
    if (url.pathname.endsWith('/poll'))
      return route.fulfill({ json: approved ? auth : { status: 'pending' } })
    if (url.hostname === 'x.com' && url.pathname === '/writer/status/123')
      return route.fulfill({
        contentType: 'text/html',
        body: `<title>Writer on X</title><meta property="og:title" content="Long article">
        <main><article><a href="/other/status/999"><time>Now</time></a>
          <div class="x-article-body"><p>Unrelated reply</p></div></article>
        <article><a href="/writer"><img src="https://pbs.twimg.com/profile_images/avatar.jpg"></a>
          <a href="/writer">Writer</a><a href="/writer">@writer</a>
          <a href="/writer/article/123/media/456"><img src="https://pbs.twimg.com/media/cover.jpg"></a>
          <h1 class="font-article">Long article</h1><span>23 min read</span>
          <div id="body">${url.search ? '' : reader}</div>
          <a href="/writer/status/123">Today</a><a href="/writer/status/123">Views</a>
        </article></main><aside>Trends</aside>`,
      })
    if (url.hostname === 'x.com' && url.pathname === '/i/article/777')
      return route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: `<article data-testid="tweet">
          <a href="/abc/status/777"><time datetime="2026-02-01">Yesterday</time></a>
          <div data-testid="User-Name">Writer @abc</div>
          <div data-testid="twitterArticleReadView">
            <img src="https://pbs.twimg.com/media/cover?format=png&amp;name=small" alt="Cover">
            <h1 data-testid="twitter-article-title">My article</h1>
            <div data-testid="twitterArticleRichTextView">
              <div class="longform-header-two">Section</div>
              <p>Hello <strong>world</strong> <a href="/abc">author</a></p>
              <img src="https://pbs.twimg.com/media/photo" alt="Photo">
              <video src="blob:https://x.com/clip" poster="https://pbs.twimg.com/media/still"></video>
              <p>End</p>
            </div>
          </div>
        </article><article>Not related</article>`,
      })
    if (url.hostname === 'x.com' && url.pathname === '/abc/status/100')
      return route.fulfill({
        contentType: 'text/html',
        body: `<article><a href="/abc/status/100"><time>Now</time></a>
          <div data-testid="tweetText">Visible beginning<a data-testid="tweet-text-show-more-link">Show more</a></div>
        </article><article><div data-testid="tweetText">Unrelated reply</div></article>`,
      })
    if (url.hostname === 'fixture.example' && url.pathname === '/story')
      return route.fulfill({
        contentType: 'text/html',
        body: `<title>Story</title><article>
          <header><span class="byline"><img itemprop="image" src="/avatar.png">Writer</span></header>
          <figure><img src="/cover.png" alt="Cover"><figcaption>Photo credit</figcaption></figure>
          <div itemprop="articleBody">
          <p>Intro</p><img data-src="/figure.png" alt="Chart">
          <blockquote><p>Quote</p></blockquote>
          <video src="/movie.mp4"></video><p>Finally</p>
          <div class="comments"><img src="/private.png">Comments</div>
          <form><textarea>Secret</textarea></form>
          </div></article>`,
      })
    if (url.hostname === 'x.com')
      return route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: `<title>Зачем городу нужны деревья</title>
      <article data-testid="tweet"><a href="/abc/status/1"><time>1</time></a><div data-testid="tweetText">Other post</div><div data-testid="tweetPhoto"><img src="https://pbs.twimg.com/media/post" alt="Post photo"></div><button data-testid="bookmark">Bookmark</button></article>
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
    globalThis.parts = {}
    globalThis.downloads = []
    globalThis.fetch = async (url, init) => {
      if (globalThis.offline) throw new TypeError('Offline test')
      if (url.endsWith('/key')) return Response.json({ pro: !globalThis.freePlan })
      if (url.endsWith('/part')) {
        const id = crypto.randomUUID()
        globalThis.parts[id] = JSON.parse(init.body).sealed
        return Response.json({ id })
      }
      if (init?.credentials === 'omit') {
        globalThis.downloads.push(url)
        const video = url.endsWith('.mp4')
        return new Response(
          video
            ? new Uint8Array([0, 0, 0, 16, 102, 116, 121, 112, 105, 115, 111, 109, 0, 0, 0, 0])
            : new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
          { headers: { 'Content-Type': video ? 'video/mp4' : 'image/png' } },
        )
      }
      if (url.endsWith('/save')) {
        globalThis.requests.push(JSON.parse(init.body))
        globalThis.onSave?.()
      }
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
  // The badge is shared with the last toolbar save. Wait for this specific encrypted request.
  const social = open(
    await bg.evaluate(async () => {
      if (!globalThis.requests[2])
        await new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('Missing X bookmark')), 7500)
          globalThis.onSave = () => {
            clearTimeout(timer)
            delete globalThis.onSave
            resolve()
          }
        })
      return globalThis.requests[2]
    }),
  )
  assert.equal(social.url, 'https://x.com/abc/status/1')
  assert.equal(social.source, 'x')
  assert.equal(social.article.blocks[0].runs[0].text, 'Other post')
  assert.equal(social.article.blocks[1].file.mime, 'image/png')
  assert.equal(social.article.blocks.length, 2)

  await page.goto('https://x.com/i/article/777')
  const longform = await popup()
  await longform.locator('#link').click()
  assert.equal(await longform.locator('#excerpt').textContent(), page.url())
  await longform.locator('#note').click()
  assert.equal(await longform.locator('#title').inputValue(), 'My article')
  assert.match(await longform.locator('#excerpt').textContent(), /Hello world/)
  assert.deepEqual(await bg.evaluate(() => globalThis.downloads), [
    'https://pbs.twimg.com/media/post',
  ])
  await longform.locator('#save').click()
  await longform.locator('#open').waitFor()
  const rich = await bg.evaluate(() => globalThis.requests[3])
  const clip = open(rich)
  assert.equal(clip.v, 2)
  assert.equal(clip.article.author, 'Writer @abc')
  assert.equal(clip.article.date, '2026-02-01')
  assert.deepEqual(
    clip.article.blocks.map((b) => b.type),
    ['image', 'heading', 'paragraph', 'image', 'video', 'paragraph'],
  )
  assert.ok(clip.article.blocks[2].runs.some((r) => r.bold && r.text === 'world'))
  assert.ok(clip.article.blocks[2].runs.some((r) => r.href === 'https://x.com/abc'))
  assert.equal(clip.article.blocks[4].thumbnail.mime, 'image/png')
  assert.equal(clip.article.blocks[4].url, page.url())
  assert.equal(rich.parts.length, 3)
  assert.ok(
    (await bg.evaluate(() => globalThis.downloads)).some((url) => url.endsWith('name=orig')),
  )
  assert.doesNotMatch(JSON.stringify(rich), /Writer|twimg|article/)
  await longform.close()

  await page.goto('https://fixture.example/story')
  const story = await popup()
  await story.locator('#save').click()
  await story.locator('#open').waitFor()
  const saved = open(await bg.evaluate(() => globalThis.requests[4]))
  assert.deepEqual(
    saved.article.blocks.map((b) => b.type),
    ['image', 'paragraph', 'paragraph', 'image', 'quote', 'video', 'paragraph'],
  )
  assert.equal(saved.article.blocks[0].url, 'https://fixture.example/cover.png')
  assert.equal(saved.article.blocks[1].runs[0].text, 'Photo credit')
  assert.equal(saved.article.blocks[5].file.mime, 'video/mp4')
  assert.equal(saved.article.blocks[3].url, 'https://fixture.example/figure.png')
  assert.doesNotMatch(JSON.stringify(saved), /Secret|Comments|private.png|avatar.png/)
  assert.ok(
    !(await bg.evaluate(() => globalThis.downloads)).some((url) => url.includes('private.png')),
  )
  await story.close()

  await page.goto('https://x.com/abc/status/100')
  const collapsed = await popup()
  assert.equal(await collapsed.locator('#excerpt').textContent(), 'Visible beginning')
  assert.ok(await collapsed.locator('#trimmed').isVisible())
  await collapsed.locator('#link').click()
  assert.ok(await collapsed.locator('#trimmed').isHidden())
  await collapsed.close()

  await page.goto('https://x.com/writer/status/123')
  const modern = await popup()
  const preview = await modern.locator('#excerpt').textContent()
  assert.match(preview, /First paragraph.*Paragraph 42.*Last paragraph/s)
  assert.doesNotMatch(preview, /Trends|Unrelated|Draft|02:45|javascript|Views|min read/)
  assert.equal(await modern.locator('#title').inputValue(), 'Long article')
  await modern.locator('#save').click()
  await modern.locator('#open').waitFor()
  const latest = async () => open(await bg.evaluate(() => globalThis.requests.at(-1)))
  const posted = await latest()
  assert.equal(posted.v, 2)
  const blocks = posted.article.blocks
  assert.equal(blocks[0].url, 'https://pbs.twimg.com/media/cover.jpg')
  assert.equal(blocks.filter((b) => b.type === 'image' && b.file).length, 19)
  assert.equal(blocks.filter((b) => b.type === 'video' && b.file).length, 25)
  assert.equal(
    blocks
      .filter((b) => b.url)
      .map((b) => b.type[0].toUpperCase())
      .join(''),
    `I${mediaOrder}`,
  )
  assert.deepEqual(
    blocks.slice(-4).map((b) => b.type),
    ['code', 'heading', 'list', 'paragraph'],
  )
  assert.ok(!posted.article.truncated)
  await modern.close()

  // Mounted MediaSource players expose a blob, while a public variant is on the
  // component. Picks the right public clip, not an adjacent player or a signed URL.
  await page.evaluate(() => {
    const video = document.querySelector('.x-article-body video')
    video.src = 'blob:https://x.com/clip'
    video.poster = 'https://pbs.twimg.com/amplify_video_thumb/321/img/poster.jpg'
    video.__reactProps$fixture = {
      video_info: {
        variants: [
          { url: 'https://video.twimg.com/amplify_video/654/vid/other.mp4' },
          { url: 'https://video.twimg.com/amplify_video/321/vid/secret.mp4?token=private' },
          { url: 'https://video.twimg.com/amplify_video/321/vid/1280x720/right.mp4' },
        ],
      },
    }
  })
  const blobPopup = await popup()
  await blobPopup.locator('#save').click()
  await blobPopup.locator('#open').waitFor()
  const matched = (await latest()).article.blocks.find((b) => b.type === 'video')
  assert.equal(matched.url, 'https://video.twimg.com/amplify_video/321/vid/1280x720/right.mp4')
  assert.equal(matched.file.mime, 'video/mp4')
  assert.equal(matched.thumbnail.mime, 'image/png')
  await blobPopup.close()

  await page.goto('https://x.com/writer/status/123?loading')
  const loading = await popup()
  const count = await bg.evaluate(() => globalThis.requests.length)
  await loading.locator('#title').fill('Edited article')
  await loading.locator('#save').click()
  await loading.locator('#status[data-kind=error]').waitFor()
  assert.equal(await bg.evaluate(() => globalThis.requests.length), count)
  await loading.locator('#link').click()
  assert.equal(await loading.locator('#excerpt').textContent(), page.url())
  await loading.locator('#note').click()
  await page.locator('#body').evaluate((node, html) => {
    node.innerHTML = html
  }, reader)
  await loading.locator('#save').click()
  await loading.locator('#open').waitFor()
  assert.equal((await latest()).title, 'Edited article')
  assert.deepEqual((await latest()).article.blocks.at(-1).runs, [{ text: 'Last paragraph' }])
  await loading.close()
  for (const fixture of pages) {
    await page.goto(`https://${fixture.path}`)
    const reader = await popup()
    const text = await reader.locator('#excerpt').textContent()
    if (fixture.empty) {
      assert.equal(text, page.url())
      assert.ok(await reader.locator('#status[data-kind=error]').isVisible())
    } else {
      assert.match(text, fixture.match, fixture.path)
      assert.doesNotMatch(text, fixture.exclude, fixture.path)
      assert.equal(text.match(/\[[^\]\n]+\]/g)?.length ?? 0, fixture.media ?? 0, fixture.path)
    }
    await reader.close()
  }
  // Downgrade the connected account. Preview and delivery must agree, even with
  // previously enabled social switches and a media-heavy article in the tab.
  const downloadsBefore = await bg.evaluate(() => {
    globalThis.freePlan = true
    return globalThis.downloads.length
  })
  await page.goto('https://x.com/writer/status/123')
  const free = await popup()
  await free.locator('#free-text').waitFor()
  assert.doesNotMatch(await free.locator('#excerpt').textContent(), /\[(Image|Video)\]/)
  await options.locator('#not-pro').waitFor()
  assert.equal(await options.locator('#social-card').isVisible(), false)
  await free.locator('#save').click()
  await free.locator('#open').waitFor()
  const requestFree = await bg.evaluate(() => globalThis.requests.at(-1))
  assert.equal(requestFree.mode, 'manual-text')
  assert.deepEqual(requestFree.parts, [])
  assert.equal(await bg.evaluate(() => globalThis.downloads.length), downloadsBefore)
  const textBlocks = open(requestFree).article.blocks
  assert.ok(textBlocks.length > 10 && textBlocks.every((b) => b.runs))
  await free.close()
  const before = await bg.evaluate(() => globalThis.requests.length)
  await page.goto('https://x.com/abc/status/42')
  await page.locator('button').click()
  await page.waitForTimeout(300)
  assert.equal(await bg.evaluate(() => globalThis.requests.length), before)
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
