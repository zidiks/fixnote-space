// Dev renderer only. Supply the geometry returned by the native bridge in logical points.
// Run with the Vite web app already running. No real device, account or telemetry required.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const origin = new URL(process.argv[2] || 'http://localhost:5173/')
if (!['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname))
  throw new Error('Localhost only')
const browser = await chromium.launch({ channel: 'chrome' })
try {
  const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1280, height: 820 } })
  await page.route('**/src/lib/platform.tsx*', async (route) => {
    const response = await route.fetch()
    await route.fulfill({
      response,
      body: `${await response.text()}\nplatform.chrome='mac-overlay';`,
    })
  })
  await page.goto(origin.href)
  await page.getByText('Continue', { exact: true }).click()
  await page.waitForTimeout(500)
  async function check(sidebar) {
    const row = page.locator(sidebar ? 'aside .fx-mac-inset' : 'header .fx-mac-inset')
    await row.waitFor({ state: 'visible', timeout: 5000 })
    for (const fullscreen of [false, true, false]) {
      const { x, y } = await row.evaluate((el, full) => {
        const root = document.documentElement
        root.toggleAttribute('data-mac-fullscreen', full)
        root.style.setProperty('--mac-inset', '92px')
        root.style.setProperty('--mac-offset', '0px')
        const r = el.querySelector('button').getBoundingClientRect()
        return { x: r.left, y: r.top + r.height / 2 }
      }, fullscreen)
      assert.ok(Math.abs(y - 22) <= 1, JSON.stringify({ sidebar, fullscreen, x, y }))
      if (!fullscreen) assert.ok(x >= 82)
      else if (!sidebar) assert.ok(x < 24)
    }
    await row.locator('button').last().click()
    await page.waitForTimeout(500)
  }
  await check(true)
  await check(false)
  await page.setViewportSize({ width: 560, height: 440 })
  await page.waitForTimeout(500)
  await check(false)
  await check(true)
  console.log('Passed docked, collapsed and drawer layouts, windowed/fullscreen/windowed.')
} finally {
  await browser.close()
}
