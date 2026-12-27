import type { Pairing } from './api'
import {
  type ConnectRequest,
  desktopConnectUrl,
  pollConnect,
  startConnect,
  webConnectUrl,
} from './connect-api'
import { type Answer, browserLabel, type Message, msg } from './messages'
import { DEFAULT_SITES, parseSites } from './sites'

/**
 * The options page: connect (the extension asks, Fixnote confirms, like an AI app), disconnect,
 * and which social networks' own Save buttons also save to Fixnote.
 */

const PAIRING = 'pairing'
/** The request waiting for Fixnote; kept so reopening this page goes on waiting. */
const REQUEST = 'connectRequest'
const REQUEST_LIFE = 10 * 60_000
const POLL = 2000

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T

const ask = (m: Message) => chrome.runtime.sendMessage(m) as Promise<Answer>

type View = 'start' | 'wait' | 'failed' | 'connected'
function show(view: View) {
  for (const v of ['start', 'wait', 'failed', 'connected'] as const) {
    $(`view-${v}`).hidden = v !== view
  }
}

function texts() {
  for (const el of document.querySelectorAll<HTMLElement>('[data-msg]')) {
    const text = chrome.i18n.getMessage(el.dataset.msg ?? '')
    if (text) el.textContent = text
  }
  document.documentElement.lang = chrome.i18n.getUILanguage()
}

function connected(p: Pick<Pairing, 'label' | 'pro'>) {
  $('connected-label').textContent = p.label || browserLabel()
  $('not-pro').hidden = p.pro
  $('social-card').hidden = !p.pro
  show('connected')
}

function failed(kind: 'denied' | 'expired' | 'no-keys') {
  $('failed-title').textContent = msg(kind === 'denied' ? 'deniedTitle' : 'expiredTitle')
  $('failed-body').textContent = msg(
    kind === 'no-keys' ? 'noKeys' : kind === 'denied' ? 'deniedBody' : 'expiredBody',
  )
  show('failed')
}

let polling = 0
let countdown = 0
let current: ConnectRequest | null = null

function stopWaiting() {
  clearTimeout(polling)
  clearInterval(countdown)
  current = null
  void chrome.storage.local.remove(REQUEST)
}

async function poll() {
  const r = current
  if (!r) return
  if (Date.now() - r.at > REQUEST_LIFE) {
    stopWaiting()
    return failed('expired')
  }
  try {
    const res = await pollConnect(r)
    if (current !== r) return
    $('waiting').textContent = msg('waiting')
    if (res.status === 'approved') {
      await chrome.storage.local.set({ [PAIRING]: res.pairing })
      stopWaiting()
      void chrome.action?.setBadgeText?.({ text: '' })
      return connected(res.pairing)
    }
    if (res.status !== 'pending') {
      stopWaiting()
      return failed(res.status === 'gone' ? 'expired' : res.status)
    }
  } catch {
    if (current !== r) return
    $('waiting').textContent = msg('offline')
  }
  polling = window.setTimeout(() => void poll(), POLL)
}

function wait(r: ConnectRequest) {
  current = r
  const code = $('code')
  code.replaceChildren(
    ...[...r.code].map((ch) => {
      const s = document.createElement('span')
      s.textContent = ch
      return s
    }),
  )
  code.setAttribute('aria-label', r.code)
  $('waiting').textContent = msg('waiting')
  $<HTMLAnchorElement>('open-desktop').href = desktopConnectUrl(r.id)
  const tick = () => {
    const seconds = Math.max(0, Math.ceil((r.at + REQUEST_LIFE - Date.now()) / 1000))
    $('timer').textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
  }
  tick()
  clearInterval(countdown)
  countdown = window.setInterval(tick, 1000)
  show('wait')
  clearTimeout(polling)
  polling = window.setTimeout(() => void poll(), POLL)
}

async function connect() {
  const button = $<HTMLButtonElement>('connect')
  const error = $('start-error')
  error.hidden = true
  button.disabled = true
  button.textContent = msg('loadingConnect')
  try {
    const r = await startConnect(browserLabel())
    await chrome.storage.local.set({ [REQUEST]: r })
    wait(r)
  } catch {
    error.textContent = msg('errorConnect')
    error.hidden = false
  } finally {
    button.disabled = false
    button.textContent = msg('connectButton')
  }
}

async function renderSites() {
  const [{ social }, { sites }] = await Promise.all([
    chrome.storage.sync.get('social'),
    chrome.storage.local.get('sites'),
  ])
  const on = (social ?? {}) as Record<string, boolean>
  const list = $('sites')
  list.replaceChildren()
  for (const site of (parseSites(sites) ?? DEFAULT_SITES).sites) {
    const row = document.createElement('label')
    row.className = 'site'
    const name = document.createElement('span')
    name.textContent = site.name
    const sw = document.createElement('span')
    sw.className = 'switch'
    const box = document.createElement('input')
    box.type = 'checkbox'
    box.checked = Boolean(on[site.id])
    box.addEventListener('change', () => {
      on[site.id] = box.checked
      void chrome.storage.sync.set({ social: on })
    })
    sw.append(box, document.createElement('span'))
    row.append(name, sw)
    list.append(row)
  }
}

async function start() {
  texts()
  $('connect').addEventListener('click', () => void connect())
  $('retry').addEventListener('click', () => {
    show('start')
    void connect()
  })
  $('cancel').addEventListener('click', () => {
    stopWaiting()
    show('start')
  })
  $('open-web').addEventListener('click', () => {
    if (current) void chrome.tabs.create({ url: webConnectUrl(current.id) })
  })
  const disconnect = $<HTMLButtonElement>('unpair')
  disconnect.addEventListener('click', async () => {
    disconnect.disabled = true
    $('disconnect-error').hidden = true
    try {
      if (!(await ask({ type: 'unpair' })).ok) throw new Error()
      show('start')
    } catch {
      $('disconnect-error').hidden = false
    } finally {
      disconnect.disabled = false
    }
  })
  if (/Android|iPhone|iPad/.test(navigator.userAgent)) {
    $('open-desktop').hidden = true
    $('desktop-tips').hidden = true
  }
  void renderSites().catch(() => {
    $('social-card').hidden = true
  })

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !(PAIRING in changes)) return
    const next = (changes[PAIRING] as { newValue?: Pairing } | undefined)?.newValue
    if (next && typeof next === 'object' && 'token' in next) {
      stopWaiting()
      connected(next)
    } else if (!next && !$('view-connected').hidden) {
      show('start')
    }
  })

  const { pairing } = await chrome.storage.local.get(PAIRING)
  if (pairing) {
    connected(pairing as Pairing)
    const status = await ask({ type: 'status' })
    if (status.ok && !$('view-connected').hidden) {
      if (status.pairing) connected(status.pairing)
      else show('start')
    }
    return
  }
  const { [REQUEST]: pending } = await chrome.storage.local.get(REQUEST)
  const r = pending as ConnectRequest | undefined
  if (r?.id && r.secret && Date.now() - r.at < REQUEST_LIFE) wait(r)
  else {
    if (pending) await chrome.storage.local.remove(REQUEST)
    show('start')
  }
}

void start()
