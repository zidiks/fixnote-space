// Real editor in a disposable profile. Uses ffmpeg for a deterministic silent WebM.
// Offline unless given a public X test clip as the second argument.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright'

const base = new URL(process.argv[2] ?? 'http://127.0.0.1:5173')
assert.ok(['localhost', '127.0.0.1'].includes(base.hostname))
const live = process.argv[3]
if (live)
  assert.match(
    live,
    /^https:\/\/video\.twimg\.com\/(?:amplify_video|ext_tw_video)\/\d+\/vid\/[\w/-]+\.mp4(?:\?tag=\d+)?$/,
  )
const fixture = execFileSync(
  'ffmpeg',
  [
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    'color=c=navy:s=480x270:r=10:d=2',
    '-an',
    '-c:v',
    'libvpx',
    '-f',
    'webm',
    'pipe:1',
  ],
  { windowsHide: true },
)
const browser = await chromium.launch({ channel: live ? 'chrome' : 'chromium', headless: true })
try {
  const page = await browser.newPage()
  const errors = []
  const calls = []
  const headers = readFileSync(new URL('../apps/web/public/_headers', import.meta.url), 'utf8')
  const policy = headers.match(/Content-Security-Policy: (.+)/)[1]
  page.on('pageerror', (err) => errors.push(err.message))
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.origin === base.origin) return route.continue()
    calls.push({ url: url.href, headers: await route.request().allHeaders() })
    if (live && url.href === live) return route.continue()
    return route.fulfill({ contentType: 'text/html', body: '<p>Test player</p>' })
  })
  await page.goto(`${base.origin}/?dev-backend`)
  // Use the same Vite module instances as the app after HMR, including ?t=.
  await page.waitForFunction(() =>
    performance.getEntriesByType('resource').some((r) => r.name.includes('/src/lib/db.tsx')),
  )
  await page.evaluate(
    async ({ policy, live, fixture }) => {
      window.testModule = (path) =>
        import(
          performance.getEntriesByType('resource').find((r) => new URL(r.name).pathname === path)
            ?.name ?? path
        )
      const { repo, attachments } = await (await window.testModule('/src/lib/db.tsx')).openDb()
      const { useUi } = await window.testModule('/src/app/store.ts')
      // Keep Vite's inline development scripts, enforce production frame/media policy.
      const csp = document.createElement('meta')
      csp.httpEquiv = 'Content-Security-Policy'
      csp.content = policy
        .split(';')
        .filter((p) => /^\s*(media|frame)-src/.test(p))
        .join(';')
      document.head.append(csp)
      const canvas = document.createElement('canvas')
      canvas.width = 480
      canvas.height = 270
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = 'navy'
      ctx.fillRect(0, 0, 480, 270)
      const file = await attachments.add(
        new Blob([new Uint8Array(fixture)], { type: 'video/webm' }),
        'video/webm',
      )
      const thumb = await attachments.add(
        await new Promise((resolve) => canvas.toBlob(resolve)),
        'image/png',
      )
      const lines = [
        '# Video check',
        `![](attachment:${thumb.id}) [video.webm](attachment:${file.id})`,
        '[Video](https://www.youtube.com/watch?v=abcdefghijk "fixnote-video")',
        '[Video](https://vimeo.com/1234 "fixnote-video")',
        `[Video](${live ?? 'https://video.twimg.com/ext_tw_video/34/vid/avc1/900x600/test.mp4?tag=29'} "fixnote-video")`,
        '[Video](https://example.net/story "fixnote-video")',
        '[video.mp4](attachment:missing)',
      ]
      const note = await repo.createNote({ content: lines.join('\n\n') })
      useUi.getState().setLayout('notes')
      useUi.getState().navigate({ kind: 'note', id: note.id })
    },
    { policy, live, fixture: [...fixture] },
  )
  const cards = page.locator('.tiptap .fixnote-video')
  await page.evaluate(() => {
    document.addEventListener(
      'error',
      (e) => {
        if (e.target instanceof HTMLVideoElement && e.target.currentSrc.startsWith('blob:'))
          window.mediaError = e.target.error?.message
      },
      true,
    )
  })
  const cover = (i) => cards.nth(i).locator('.fixnote-video-cover')
  await page
    .locator('.tiptap .fixnote-video-cover.has-poster')
    .waitFor({ timeout: 10000 })
    .catch(async (e) => {
      console.log(
        errors,
        await cards.count(),
        await page
          .locator('body')
          .innerText()
          .then((s) => s.slice(-240)),
        await cards
          .first()
          .locator('img')
          .evaluateAll((imgs) => imgs.map((img) => [img.complete, img.naturalWidth])),
      )
      throw e
    })
  assert.equal(await cards.count(), 6)
  assert.equal(await page.locator('.fixnote-video :is(iframe,video)').count(), 0)
  await cover(1).hover()
  await cover(0).click()
  const player = cards.nth(0).locator('video')
  await player.waitFor()
  await page
    .waitForFunction(
      () => document.querySelector('.fixnote-video video')?.currentTime > 0,
      undefined,
      { timeout: 8000 },
    )
    .catch(async (e) => {
      console.log(
        errors,
        await cards.first().evaluate((el) => {
          const v = el.querySelector('video')
          return {
            text: el.textContent,
            time: v?.currentTime,
            duration: v?.duration,
            error: v?.error?.message ?? window.mediaError,
            ready: v?.readyState,
            paused: v?.paused,
            dimensions: [v?.videoWidth, v?.videoHeight],
          }
        }),
      )
      throw e
    })
  assert.match(await player.getAttribute('src'), /^blob:/)
  const providers = () =>
    calls.filter((c) => /youtube|vimeo|twimg|example\.net|\/unfurl/.test(c.url))
  assert.deepEqual(providers(), [])
  for (const [index, domain] of [
    [1, 'www.youtube-nocookie.com'],
    [2, 'player.vimeo.com'],
  ]) {
    const requested = page.waitForRequest((r) => new URL(r.url()).hostname === domain)
    await cover(index).click()
    const sent = await (await requested).allHeaders()
    assert.equal(sent.referer, index === 1 ? `${base.origin}/` : undefined)
    assert.equal(await page.locator('.fixnote-video :is(iframe,video)').count(), 1)
    const frame = cards.nth(index).locator('iframe')
    assert.doesNotMatch(await frame.getAttribute('sandbox'), /popups|navigation|forms/)
    assert.equal(await frame.getAttribute('referrerpolicy'), index === 1 ? 'origin' : 'no-referrer')
  }
  await page.evaluate(async () => {
    ;(await window.testModule('/src/lib/assistant/llm.ts')).useLlm.setState({ localOnly: true })
  })
  assert.equal(await page.locator('.fixnote-video iframe').count(), 0)
  await cover(3).click()
  assert.equal(await page.locator('.fixnote-video video').count(), 0)
  await page.evaluate(async () => {
    ;(await window.testModule('/src/lib/assistant/llm.ts')).useLlm.setState({ localOnly: false })
  })
  const request = page.waitForRequest('https://video.twimg.com/**')
  await cover(3).click()
  const videoRequest = await request
  const outbound = await videoRequest.allHeaders()
  assert.equal(outbound.cookie, undefined)
  assert.equal(outbound.authorization, undefined)
  assert.equal(outbound.referer, undefined)
  if (live) {
    await page.waitForFunction(
      () => document.querySelector('.fixnote-video video')?.currentTime > 0,
      undefined,
      { timeout: 15000 },
    )
    console.log(
      'Online X MP4 decoded',
      await cards
        .nth(3)
        .locator('video')
        .evaluate((v) => ({ width: v.videoWidth, height: v.videoHeight, seconds: v.duration })),
    )
  }
  await cover(5).click()
  await cards.nth(5).locator('[role=status]').waitFor()
  assert.equal(await cards.nth(5).locator('video').count(), 0)
  assert.deepEqual(errors, [])
  console.log(
    'Video: local WebM playback, local poster, click-only external requests, provider isolation, local-only and missing file verified.',
  )
} finally {
  await browser.close()
}
