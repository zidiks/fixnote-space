// Marketing pages only. With site statistics consent, keeps a 90-day visitor ID so returning
// site visits and consented app sessions share one pseudonymous PostHog profile.
export function measure(path: string) {
  const WINDOW_MS = 90 * 86400000
  const MAX_SESSION_MS = 23 * 3600000
  const VISITOR_KEY = 'fixnote.visitor.v1'
  const SESSION_KEY = 'fixnote.visit.v2'
  const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
  const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
  const uuidv7 = (nowMs = Date.now()) => {
    const bytes = new Uint8Array(16)
    crypto.getRandomValues(bytes)
    const ts = Math.max(0, Math.floor(nowMs))
    bytes[0] = Math.floor(ts / 2 ** 40) & 0xff
    bytes[1] = Math.floor(ts / 2 ** 32) & 0xff
    bytes[2] = (ts >>> 24) & 0xff
    bytes[3] = (ts >>> 16) & 0xff
    bytes[4] = (ts >>> 8) & 0xff
    bytes[5] = ts & 0xff
    bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x70
    bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80
    let hex = ''
    for (let i = 0; i < 16; i++) hex += (bytes[i] ?? 0).toString(16).padStart(2, '0')
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
  }
  let started = false
  const enable = () => {
    if (started || document.documentElement.dataset.measure !== 'yes') return
    started = true
    const id = () => crypto.randomUUID()
    const nowMs = Date.now()
    let session: string = uuidv7(nowMs - 2000)
    try {
      const [savedTs, savedSession] = (sessionStorage.getItem(SESSION_KEY) ?? '').split(':')
      if (
        savedSession &&
        UUID_V7.test(savedSession) &&
        Number.isFinite(Number(savedTs)) &&
        nowMs - Number(savedTs) < MAX_SESSION_MS
      ) {
        session = savedSession
      } else {
        sessionStorage.setItem(SESSION_KEY, `${nowMs}:${session}`)
      }
    } catch {
      /* Storage denied: one page only. */
    }
    const period = Math.floor(Date.now() / WINDOW_MS)
    let visitor: string = id()
    try {
      const [savedPeriod, savedId] = (localStorage.getItem(VISITOR_KEY) ?? '').split(':')
      if (savedPeriod === String(period) && savedId && UUID_V4.test(savedId)) {
        visitor = savedId
      } else {
        localStorage.setItem(VISITOR_KEY, `${period}:${visitor}`)
      }
    } catch {
      /* Storage denied: one page only. */
    }
    const base: Record<string, string> = {
      path,
      session,
      visitor,
      view: id(),
      lang: document.documentElement.lang.split('-')[0] || 'en',
      device: innerWidth < 640 ? 'mobile' : innerWidth < 1024 ? 'tablet' : 'desktop',
    }
    const q = new URLSearchParams(location.search)
    for (const key of ['utm_source', 'utm_medium', 'utm_campaign']) {
      const value = q.get(key)
      if (value && /^[a-z0-9_-]{1,48}$/i.test(value)) base[key] = value
    }
    const send = (event: string, props: Record<string, string | number> = {}) => {
      if (document.documentElement.dataset.measure !== 'yes') return
      const body = JSON.stringify({ event, properties: { ...base, ...props } })
      if (!navigator.sendBeacon?.('/e', body))
        void fetch('/e', { method: 'POST', body, keepalive: true }).catch(() => {})
    }
    let source = 'direct'
    try {
      const host = new URL(document.referrer).hostname
      source = host === location.hostname ? 'internal' : host
    } catch {}
    send('$pageview', { source })
    const now = () => performance.now()
    const visible = new Set<string>()
    const seen = new Set<string>()
    const dwell: Record<string, number> = {}
    const start = now()
    let last = start,
      action = last,
      active = 0,
      shown = 0,
      depth = 0,
      interactions = 0
    let running = !document.hidden
    const tick = () => {
      const t = now()
      if (running) {
        const dt = t - last
        shown += dt
        active += Math.max(0, Math.min(t, action + 30000) - last)
        for (const key of visible) dwell[key] = (dwell[key] || 0) + dt
      }
      last = t
    }
    const activity = () => {
      tick()
      action = last
    }
    for (const type of ['pointerdown', 'keydown', 'scroll'])
      addEventListener(type, activity, { passive: true })
    if ('IntersectionObserver' in window) {
      const observer = new IntersectionObserver(
        (entries) => {
          tick()
          for (const e of entries) {
            const key = e.target.id
            if (!e.isIntersecting) visible.delete(key)
            else {
              visible.add(key)
              if (running) seen.add(key)
            }
          }
        },
        { rootMargin: '-10% 0px -10%' },
      )
      for (const el of document.querySelectorAll('main section[id]')) observer.observe(el)
    }
    const seconds = (n: number) => Math.round(n / 1000)
    const hide = () => {
      if (!running) return
      tick()
      sample()
      running = false
      const times: Record<string, number> = {}
      for (const key of seen) times['sec_' + key] = seconds(dwell[key] || 0)
      send('page_summary', {
        ...times,
        visible_seconds: seconds(shown),
        active_seconds: seconds(active),
        elapsed_seconds: seconds(last - start),
        scroll_depth: depth,
        interactions,
        sections_seen: seen.size,
      })
    }
    const resume = () => {
      if (running || document.hidden) return
      running = true
      last = now()
      for (const key of visible) seen.add(key)
    }
    addEventListener('pagehide', hide)
    addEventListener('pageshow', resume)
    document.addEventListener('visibilitychange', () => (document.hidden ? hide() : resume()))
    // Read layout only after scrolling settles or on first idle, never in the scroll handler.
    const sample = () => {
      const pct = (100 * (scrollY + innerHeight)) / document.documentElement.scrollHeight
      depth = Math.max(depth, Math.min(100, Math.floor(pct / 5) * 5))
    }
    let timer = setTimeout(sample, 300)
    addEventListener(
      'scroll',
      () => {
        clearTimeout(timer)
        timer = setTimeout(sample, 150)
      },
      { passive: true },
    )
    // Let the browser handle navigation, including Ctrl/Cmd, keyboard and middle clicks.
    // The short-lived fragment contains only a new random number for this one transition.
    const clicked = (e: MouseEvent) => {
      if (document.documentElement.dataset.measure !== 'yes' || !(e.target instanceof Element))
        return
      const target = e.target
      const a = target.closest('a')
      if (e.type === 'auxclick' && (e.button !== 1 || a?.origin !== 'https://app.fixnote.space'))
        return
      const area = target.closest('section[id],header,footer')
      const cta_id =
        target.closest<HTMLElement>('[data-analytics]')?.dataset.analytics ||
        area?.id ||
        area?.localName ||
        'content'
      if (target.closest('#consent,[data-consent-open]')) return
      interactions++
      const details = target.closest('details')
      if (target.closest('#faq summary') && details && !details.open) {
        send('faq_open', {
          question: [...document.querySelectorAll('#faq details')].indexOf(details) + 1,
        })
      }
      if (target.closest('[data-hero-app], [data-one-prompt-away], [data-refine-card]'))
        send('demo_click', { cta_id })
      if (!a) return
      const download = a.pathname.match(/^\/download\/(windows|mac-arm|mac-intel)$/)
      if (a.origin === 'https://app.fixnote.space') {
        if (!e.isTrusted || e.defaultPrevented || e.altKey || a.hasAttribute('download')) return
        const href = a.getAttribute('href')
        // Preserve links that already carry their own fragment (#gift=…, #invites, #s=…).
        if (!href || a.hash) {
          send('open_web_app', { cta_id })
          return
        }
        const handoff = id()
        const cleanHref = a.href.replace(/#$/, '')
        const next = `${cleanHref}#fn_visit=${handoff}.${visitor}`
        const restore = () => {
          removeEventListener('pagehide', restore)
          if (a.href === next) a.setAttribute('href', href)
        }
        a.href = next
        addEventListener('pagehide', restore, { once: true })
        setTimeout(restore, 0)
        send('open_web_app', { cta_id, handoff })
      } else if (a.origin !== location.origin) send('outbound_click', { cta_id })
      else if (download?.[1]) send('download_click', { cta_id, platform: download[1] })
      else if (/^(\/(es|ru))?\/download\/?$/.test(a.pathname))
        send('download_page_click', { cta_id })
      else send('navigation_click', { cta_id })
    }
    addEventListener('click', clicked)
    addEventListener('auxclick', clicked)
    document.getElementById('plans-yearly')?.addEventListener('change', (e) => {
      send('pricing_toggle', {
        plan: (e.target as HTMLInputElement).checked ? 'yearly' : 'monthly',
      })
    })
  }
  addEventListener('site-consent', enable)
  enable()
}
