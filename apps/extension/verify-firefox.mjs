/** Temporarily install the packaged extension in a fresh headless Firefox profile (WebDriver BiDi). */
import { strict as assert } from 'node:assert'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const profile = mkdtempSync(join(tmpdir(), 'fixnote-firefox-'))
writeFileSync(
  join(profile, 'user.js'),
  'user_pref("network.dns.localDomains", "fixnote.space,nsteehqbmljuczxgkvae.supabase.co");\n',
)
const binary =
  process.env.FIREFOX_BIN ??
  (process.platform === 'win32' ? 'C:/Program Files/Mozilla Firefox/firefox.exe' : 'firefox')
const firefox = spawn(
  binary,
  ['-headless', '-no-remote', '-profile', profile, '--remote-debugging-port', '0', 'about:blank'],
  { windowsHide: true },
)
const timeout = setTimeout(() => firefox.kill(), 25000)
try {
  let endpoint
  for await (const data of firefox.stderr) {
    endpoint = String(data).match(/WebDriver BiDi listening on (ws:\/\/[^\s]+)/)?.[1]
    if (endpoint) break
  }
  assert.ok(endpoint, 'No Firefox WebDriver endpoint')
  const socket = new WebSocket(`${endpoint}/session`)
  await once(socket, 'open')
  let id = 0
  async function send(method, params = {}) {
    socket.send(JSON.stringify({ id: ++id, method, params }))
    const [event] = await once(socket, 'message', { signal: AbortSignal.timeout(6000) })
    const answer = JSON.parse(event.data)
    if (answer.error) throw new Error(JSON.stringify(answer))
    return answer.result
  }
  try {
    const { capabilities } = await send('session.new', { capabilities: {} })
    const { extension } = await send('webExtension.install', {
      extensionData: { type: 'path', path: join(import.meta.dirname, 'releases', 'firefox') },
    })
    assert.equal(extension, 'clipper@fixnote.space')
    let options
    for (let i = 0; i < 30 && !options; i++) {
      await delay(250)
      const { contexts } = await send('browsingContext.getTree')
      options = contexts.find(
        (c) => c.url.startsWith('moz-extension://') && c.url.endsWith('/options.html'),
      )
    }
    assert.ok(options, 'No onboarding page from installed extension')
    console.log(
      'Firefox',
      capabilities.browserVersion,
      'installed',
      extension,
      'and opened onboarding.',
    )
    await send('webExtension.uninstall', { extension })
  } finally {
    socket.close()
  }
} finally {
  clearTimeout(timeout)
  firefox.kill()
}
