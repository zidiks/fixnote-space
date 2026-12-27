/** Render the shipped popup/options with local article fixtures. No network or account. */
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { zipSync } from 'fflate'
import { chromium } from 'playwright'
import sharp from 'sharp'

const here = import.meta.dirname
const release = join(here, '../releases')
const extension = join(release, 'chromium')
const landing = join(here, '../../landing')
const kit = join(release, 'store-kit')
const entries = {}
function put(file, data) {
  const path = join(kit, file)
  mkdirSync(join(path, '..'), { recursive: true })
  const bytes = typeof data === 'string' ? Buffer.from(data) : data
  entries[file] = bytes
  writeFileSync(path, bytes)
}
const origin = 'https://preview.invalid'
const articleSlugs = {
  en: 'how-to-take-notes-you-can-find',
  ru: 'how-to-take-notes-you-can-find',
  es: 'como-tomar-notas-que-encuentres',
}
const taskSlugs = {
  en: 'daily-note-and-recurring-tasks',
  ru: 'daily-note-and-recurring-tasks',
  es: 'nota-diaria-y-tareas-repetidas',
}
function article(lang, slug) {
  const raw = readFileSync(
    join(landing, 'src/content/blog', lang, `${slug}.md`),
    'utf8',
  ).replaceAll('\r', '')
  const title = raw.match(/^title: ['"](.+)['"]$/m)[1]
  const description = raw.match(/^description: ['"](.+)['"]$/m)[1]
  const text = raw.split('\n---\n')[1].trim().split('\n## 2.')[0].replace(/^## /gm, '')
  const selection =
    slug === articleSlugs[lang]
      ? `${raw.split('## 4.')[1].trim().split('\n\n')[1].split('. ')[0]}.`
      : ''
  const url = `https://fixnote.space/${lang === 'en' ? '' : `${lang}/`}blog/${slug}/`
  return { url, title, selection, text, description, site: 'Fixnote' }
}
const browser = await chromium.launch({
  channel: 'chromium',
  headless: true,
  args: ['--host-resolver-rules=MAP * ~NOTFOUND'],
})
const names = ['01-quote', '02-article', '03-link', '04-sites']
const images = ['voice-photo.jpg', 'closing-photo.jpg', 'privacy-photo.jpg']
const scene = `<!doctype html><meta charset="utf-8"><style>
@import "/fonts/inter.css";
*{box-sizing:border-box}
body{margin:0;font:400 16px "Inter Variable",sans-serif;color:#211f1c;letter-spacing:-.02em;background:#fdfcfb}
main{width:1280px;height:800px;position:relative;overflow:hidden}
header{display:flex;align-items:center;gap:21px;font-weight:450;font-size:23px}
header span{width:124px;aspect-ratio:339/80;background:currentColor;mask:url(/wordmark.svg) center/contain no-repeat}
header i{height:26px;width:1px;background:currentColor;opacity:.24}
main>section{position:absolute;inset:0 auto 0 0;width:566px;padding:70px 0 66px 72px;display:flex;flex-direction:column;justify-content:space-between}
article{width:474px;padding-bottom:24px}
h1{font-size:72px;line-height:1.04;font-weight:590;letter-spacing:-.058em;margin:0;white-space:pre-line;text-wrap:balance}
p{font-size:26px;line-height:1.4;letter-spacing:-.028em;max-width:437px;margin:26px 0 0;color:#59534c;text-wrap:pretty}
aside{position:absolute;inset:22px 22px 22px 576px;border-radius:32px;background:center/cover;display:grid;place-items:center;isolation:isolate}
aside:before{content:"";position:absolute;inset:0;z-index:-1;background:#19120917;border-radius:inherit}
iframe{border:0;display:block;width:368px;transform:scale(1.43);border-radius:16px;box-shadow:0 24px 64px #1c110b38,0 1px 5px #1c110b21;background:#fff}
footer{display:flex;gap:9px}
footer b{width:38px;height:5px;border-radius:4px;background:#e7e2db}
footer b.on{background:#ec6100}
.dark{color:#fdfcfb;background:#151312;color-scheme:dark}
.dark iframe,.opera.night iframe{color-scheme:dark}
.dark p{color:#c6c2bf}
.dark footer b:not(.on){background:#45413f}
main:not(.dark) aside{background-size:auto 125%;background-position:center top;background-repeat:no-repeat}
main.bookmark aside{background-size:auto 190%;background-position:left center}
.sites iframe{width:480px;transform:scale(1.31);box-shadow:none}
.sites aside{background:#f5f3f0}
.sites aside:before{display:none}
.opera{zoom:.478125;top:13px}
.opera aside{background:#f5f3f0!important}
.opera aside:before{display:none}
.opera iframe{box-shadow:0 10px 24px #211f1c1c}
</style><main><section><header><span></span><i></i>Web Clipper</header><article><h1></h1><p></p></article><footer><b></b><b></b><b></b><b></b></footer></section><aside><iframe title="Fixnote"></iframe></aside></main>`
async function shots(lang, copy, messages) {
  const reading = article(lang, articleSlugs[lang])
  const tasks = article(lang, taskSlugs[lang])
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    locale: lang,
    reducedMotion: 'reduce',
  })
  await ctx.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin !== origin) return route.abort()
    const file = url.pathname.slice(1)
    if (!file) return route.fulfill({ contentType: 'text/html; charset=utf-8', body: scene })
    const path = images.includes(file)
      ? join(landing, 'src/assets/landing', file)
      : join(extension, file)
    const type = {
      '.svg': 'image/svg+xml',
      '.jpg': 'image/jpeg',
      '.css': 'text/css',
      '.html': 'text/html; charset=utf-8',
      '.js': 'text/javascript; charset=utf-8',
      '.woff2': 'font/woff2',
    }[extname(path)]
    if (!type) return route.abort()
    return route.fulfill({ path, contentType: type })
  })
  await ctx.addInitScript(
    ({ lang, messages, reading, tasks }) => {
      if (window === window.top) return
      const index = Number(location.search.slice(1))
      const page = index === 2 ? tasks : reading
      const pairing = { label: 'Chromium · Windows', pro: true }
      Object.assign(window.chrome, {
        i18n: { getUILanguage: () => lang, getMessage: (key) => messages[key]?.message },
        storage: {
          onChanged: { addListener: () => {} },
          local: { get: async () => ({ pairing }) },
          sync: { get: async () => ({ social: {} }) },
        },
        runtime: { sendMessage: async () => ({ ok: true, pairing }) },
        tabs: { query: async () => [{ id: 1, url: page.url, title: page.title }] },
        scripting: {
          executeScript: async () => [
            { result: { ...page, selection: index === 0 ? reading.selection : '' } },
          ],
        },
      })
    },
    { lang, messages, reading, tasks },
  )
  const tab = await ctx.newPage()
  const errors = []
  tab.on('pageerror', (err) => errors.push(err.message))
  for (const [i, [heading, desc]] of copy.shots.entries()) {
    await tab.setViewportSize({ width: 1280, height: 800 })
    await tab.emulateMedia({ colorScheme: i === 1 ? 'dark' : 'light' })
    await tab.goto(origin)
    await tab.evaluate(
      ({ i, heading, desc, photo }) => {
        const main = document.querySelector('main')
        if (i === 1) main.className = 'dark'
        if (i === 2) main.className = 'bookmark'
        if (i === 3) main.className = 'sites'
        document.querySelector('h1').textContent = heading
        document.querySelector('p').textContent = desc
        document.querySelectorAll('footer b')[i].className = 'on'
        if (i !== 3) document.querySelector('aside').style.backgroundImage = `url(/${photo})`
        document.querySelector('iframe').src = `${i === 3 ? 'options' : 'popup'}.html?${i}`
      },
      { i, heading, desc, photo: images[i] },
    )
    const frame = tab.frameLocator('iframe')
    await frame
      .locator(i === 3 ? '#sites .site' : '#save')
      .first()
      .waitFor({ timeout: 8000 })
    if (i === 2) await frame.locator('#link').click()
    await tab.mouse.move(0, 0)
    await frame.locator('body').evaluate(async (el) => {
      await el.ownerDocument.fonts.ready
      const win = el.ownerDocument.defaultView
      const card = el.querySelector('#social-card')
      const height = Math.ceil(
        card ? card.getBoundingClientRect().height + 18 : el.getBoundingClientRect().height,
      )
      win.frameElement.height = String(height)
      if (card) win.scrollTo(0, card.getBoundingClientRect().top - 9)
    })
    await tab.evaluate(async () => {
      await document.fonts.ready
      const title = document.querySelector('h1')
      while (
        title.scrollWidth > title.clientWidth &&
        parseFloat(getComputedStyle(title).fontSize) > 54
      )
        title.style.fontSize = `${parseFloat(getComputedStyle(title).fontSize) - 2}px`
      const image = getComputedStyle(document.querySelector('aside')).backgroundImage
      if (image.startsWith('url')) {
        const img = new Image()
        img.src = image.slice(5, -2)
        await img.decode()
      }
    })
    if (i !== 3) {
      assert.equal(await frame.locator('input:checked').inputValue(), i === 2 ? 'link' : 'note')
      assert.equal(await frame.locator('#save').textContent(), messages.save.message)
    }
    const bounds = await tab.locator('iframe').boundingBox()
    assert.ok(bounds.y > 22 && bounds.y + bounds.height < 779, JSON.stringify({ lang, i, bounds }))
    const name = `${names[i]}.png`
    put(`${lang}/desktop/${name}`, await tab.screenshot())
    await tab.setViewportSize({ width: 612, height: 408 })
    await tab.evaluate(() => {
      const main = document.querySelector('main')
      main.classList.add('opera')
      main.classList.replace('dark', 'night')
    })
    put(`${lang}/opera/${name}`, await tab.screenshot())
  }
  assert.deepEqual(errors, [])
  await ctx.close()
}

async function policy(lang) {
  const path = join(landing, 'dist', lang === 'en' ? '' : lang, 'privacy/index.html')
  const page = await browser.newPage({ javaScriptEnabled: false })
  await page.route('**/*', (route) => route.abort())
  await page.setContent(readFileSync(path, 'utf8'))
  const clipper = await page.locator('article #web-clipper p').allTextContents()
  assert.equal(clipper.length, 7)
  assert.ok(clipper.some((p) => p.includes('Free') && p.includes('Pro')))
  const blocks = await page.locator('article :is(h1,h2,p)').allTextContents()
  const text = blocks
    .slice(blocks.indexOf(await page.locator('article h1').textContent()))
    .map((s) => s.trim())
    .join('\n\n')
  assert.ok(text.includes('privacy@fixnote.space') && text.includes('Fixnote Web Clipper'))
  put(`${lang}/privacy.txt`, text)
  await page.close()
}

try {
  for (const file of ['README.ru.md', 'review-instructions.txt'])
    put(file, readFileSync(join(here, file)))
  for (const lang of ['en', 'ru', 'es']) {
    const copy = JSON.parse(readFileSync(join(here, `${lang}.json`), 'utf8'))
    const messages = JSON.parse(
      readFileSync(join(extension, '_locales', lang, 'messages.json'), 'utf8'),
    )
    assert.ok(messages.extDescription.message.length <= 132 && copy.subtitle.length <= 30)
    const url = `https://fixnote.space/${lang === 'en' ? '' : `${lang}/`}privacy/#web-clipper`
    put(`${lang}/name.txt`, messages.extName.message)
    put(`${lang}/subtitle.txt`, copy.subtitle)
    put(`${lang}/short.txt`, messages.extDescription.message)
    put(`${lang}/description.txt`, copy.description)
    put(`${lang}/captions.txt`, copy.shots.map((s, i) => `${names[i]}\n${s[2]}`).join('\n\n'))
    put(`${lang}/privacy-url.txt`, url)
    await policy(lang)
    await shots(lang, copy, messages)
    console.log(lang, 'OK')
  }
  const icon = join(extension, 'icons/icon.svg')
  for (const size of [128, 300, 512])
    put(`art/icon-${size}.png`, await sharp(icon).resize(size, size).png().toBuffer())
  const promo = await browser.newPage({ viewport: { width: 440, height: 280 } })
  const mark = readFileSync(join(here, '../../../brand/fixnote-mark.svg'), 'utf8')
  await promo.setContent(`<!doctype html><style>
    body{margin:0;background:#f5f3f0;display:grid;place-items:center;height:100vh;overflow:hidden}
    div{grid-area:1/1;width:126px;height:156px;border-radius:14px;background:white;box-shadow:0 8px 18px #3f221625,0 0 1px #211f1c22;transform-origin:50% 88%}
    div:first-child{transform:rotate(-25deg);background:#feed8c}
    div:nth-child(2){transform:rotate(25deg)}
    div:last-child{background:#ec6100;color:white;display:grid;place-items:center;position:relative;z-index:1}
    svg{width:74px;height:74px}
    </style><div></div><div></div><div>${mark}</div>`)
  put('art/promo-440x280.png', await promo.screenshot())
  console.log('Store kit', kit)
  writeFileSync(join(release, 'fixnote-store-kit.zip'), zipSync(entries))
} finally {
  await browser.close()
}
