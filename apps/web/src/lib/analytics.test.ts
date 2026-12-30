import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Batch, Fields } from '../../../../supabase/functions/_shared/app-metrics'

vi.mock('./env', () => ({
  env: { supabaseUrl: 'https://stub.invalid', supabaseAnonKey: 'fixed-public' },
}))
const key = 'fixnote.usage.v2'
const store = new Map<string, string>()
const fetchMock = vi.fn(
  async (_url: string, _init: RequestInit) => new Response(null, { status: 204 }),
)
let analytics: typeof import('./analytics')
const bodies = (): Batch[] => fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init.body)))

describe('optional app metrics', () => {
  beforeEach(async () => {
    vi.useFakeTimers()
    vi.stubEnv('VITE_APP_METRICS_TEST', 'true')
    vi.stubGlobal('localStorage', storeStorage())
    vi.stubGlobal('fetch', fetchMock)
    analytics = await import('./analytics')
    analytics.configureAnalytics('web', false)
  })
  afterEach(() => {
    analytics.configureAnalytics('web', false)
    analytics.setAnalyticsAccount(null)
    store.clear()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    vi.useRealTimers()
    vi.clearAllMocks()
  })
  function storeStorage() {
    return {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    }
  }
  it.each([
    ['fixnote.usage.v1', 'allow', 'unknown'],
    ['fixnote.usage.v1', 'decline', 'decline'],
    [key, 'allow', 'allow'],
    [key, 'decline', 'decline'],
  ])('restores %s = %s independently of prompt history', (storageKey, saved, choice) => {
    store.set(storageKey, saved)
    analytics.configureAnalytics('desktop', true)
    expect(analytics.useAnalytics.getState()).toMatchObject({ choice, enabled: choice === 'allow' })
  })

  it('remembers showing the prompt without granting or refusing analytics', () => {
    analytics.configureAnalytics('desktop', true)
    expect(analytics.wasAnalyticsPromptShown()).toBe(false)
    analytics.markAnalyticsPromptShown()
    analytics.configureAnalytics('desktop', true)
    expect(analytics.wasAnalyticsPromptShown()).toBe(true)
    expect(analytics.useAnalytics.getState()).toMatchObject({ choice: 'unknown', enabled: false })
    expect(store.has(key)).toBe(false)
    analytics.track('note_opened')
    vi.advanceTimersByTime(1000)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(analytics.chooseAnalytics('allow')).toBe(true)
    expect(analytics.useAnalytics.getState().enabled).toBe(true)
  })

  it('does not buffer earlier actions, denied visits or gift tags for a future grant', () => {
    analytics.track('gift_viewed')
    analytics.configureAnalytics('web', true)
    analytics.setGiftContext('x_paid', 'ny27_b')
    analytics.track('email_started')
    analytics.chooseAnalytics('decline')
    analytics.track('code_started')
    vi.advanceTimersByTime(2000)
    expect(fetchMock).not.toHaveBeenCalled()
    analytics.chooseAnalytics('allow')
    analytics.track('note_opened')
    vi.advanceTimersByTime(1000)
    expect(bodies()[0]?.events).toEqual([
      { name: 'session_started', seq: 1 },
      { name: 'note_opened', seq: 2 },
    ])
    expect(store.get(key)).toBe('allow')
    expect(store.get('fixnote.journey.v2')).toContain(bodies()[0]?.journey)
  })
  it('blocks local-only startup and purges the queue and tags on mode change', () => {
    store.set(key, 'allow')
    analytics.configureAnalytics('desktop', false)
    analytics.track('gift_viewed')
    analytics.configureAnalytics('desktop', true)
    analytics.setGiftContext('x_paid', 'ny27_c')
    analytics.track('gift_ready')
    analytics.configureAnalytics('desktop', false)
    analytics.track('note_created')
    vi.advanceTimersByTime(2000)
    expect(fetchMock).not.toHaveBeenCalled()
    analytics.configureAnalytics('desktop', true)
    analytics.track('search_started')
    vi.advanceTimersByTime(1000)
    expect(bodies()[0]).toMatchObject({
      platform: 'desktop',
      events: [
        { name: 'session_started', seq: 1 },
        { name: 'search_started', seq: 2 },
      ],
    })
    expect(JSON.stringify(bodies())).not.toContain('ny27')
  })
  it('does not pass user fields, links, unknown names, account tokens or unapproved tags', () => {
    analytics.configureAnalytics('web', true)
    analytics.chooseAnalytics('allow')
    analytics.setGiftContext('x_paid', 'private_campaign')
    analytics.track('private text' as never)
    analytics.track('gift_closed', { flow: 'gift', email: 'private email' } as Fields)
    analytics.track('gift_closed', { step: 'private notes' } as unknown as Fields)
    analytics.track('gift_ready', { flow: 'gift', step: 'email' })
    vi.advanceTimersByTime(1000)
    expect(bodies()[0]?.events).toEqual([
      { name: 'session_started', seq: 1 },
      { name: 'gift_ready', flow: 'gift', channel: 'x_paid', step: 'email', seq: 2 },
    ])
    expect(fetchMock.mock.calls[0]?.[0]).toBe('https://stub.invalid/functions/v1/app-metrics')
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      redirect: 'error',
    })
    expect(fetchMock.mock.calls[0]?.[1].headers).toEqual({
      'Content-Type': 'application/json',
      Authorization: 'Bearer fixed-public',
    })
  })
  it('aborts in-flight delivery and discards pending events on revoke', () => {
    analytics.configureAnalytics('web', true)
    analytics.chooseAnalytics('allow')
    analytics.track('gift_viewed')
    vi.advanceTimersByTime(1000)
    analytics.track('code_started')
    analytics.chooseAnalytics('decline')
    expect(fetchMock.mock.calls[0]?.[1].signal?.aborted).toBe(true)
    vi.advanceTimersByTime(2000)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(store.get(key)).toBe('decline')
  })
  it('rechecks the on-device choice at flush, including another tab clearing storage', () => {
    analytics.configureAnalytics('web', true)
    analytics.chooseAnalytics('allow')
    analytics.track('gift_ready')
    store.clear()
    vi.advanceTimersByTime(1000)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(analytics.useAnalytics.getState().enabled).toBe(false)
  })
  it('rotates IDs after inactivity and never carries an old creative into a new session', async () => {
    analytics.configureAnalytics('web', true)
    analytics.chooseAnalytics('allow')
    analytics.setGiftContext('x_paid', 'ny27_a')
    analytics.track('send_code_clicked', { flow: 'gift' })
    await vi.advanceTimersByTimeAsync(1000)
    analytics.track('send_code_failed', { flow: 'gift' })
    analytics.track('send_code_clicked', { flow: 'gift' })
    await vi.advanceTimersByTimeAsync(30 * 60 * 1000)
    analytics.track('note_opened')
    await vi.advanceTimersByTimeAsync(1000)
    const [a, b, c] = bodies()
    expect(b?.session).toBe(a?.session)
    expect(b?.events[0]).toMatchObject({ creative: 'ny27_a', duration: '1_3s', seq: 3 })
    expect(b?.events[1]).toMatchObject({ name: 'action_repeated', repeated: 'send_code_clicked' })
    expect(c?.session).not.toBe(a?.session)
    expect(c?.events).toEqual([
      { name: 'session_started', seq: 1 },
      { name: 'note_opened', seq: 2 },
    ])
  })
  it('keeps waiting batches in memory when three sends are still in flight', async () => {
    analytics.configureAnalytics('web', true)
    analytics.chooseAnalytics('allow')
    for (let i = 0; i < 4; i++) {
      analytics.track('note_opened')
      vi.advanceTimersByTime(900)
    }
    expect(fetchMock).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(1)
    expect(fetchMock).toHaveBeenCalledTimes(4)
    expect(bodies().flatMap((b) => b.events.map((e) => e.seq))).toEqual([1, 2, 3, 4, 5])
  })
  it('never restores a stale grant in the same run if a revocation cannot be saved', () => {
    analytics.configureAnalytics('desktop', true)
    analytics.chooseAnalytics('allow')
    vi.stubGlobal('localStorage', {
      getItem: () => 'allow',
      setItem: () => {
        throw Error('readonly')
      },
    })
    expect(analytics.chooseAnalytics('decline')).toBe(false)
    analytics.configureAnalytics('desktop', false)
    analytics.configureAnalytics('desktop', true)
    expect(analytics.useAnalytics.getState().enabled).toBe(false)
    vi.stubGlobal('localStorage', storeStorage())
    analytics.chooseAnalytics('decline')
  })
  it('joins consenting devices only through an opaque alias, isolates signout and rotates on the UTC boundary', async () => {
    const alias = crypto.randomUUID()
    const block = 90 * 86400000
    const period = Math.floor(Date.now() / block)
    const request = vi.fn(async () => ({ alias, period }))
    analytics.setAnalyticsAccount(request)
    analytics.configureAnalytics('web', true)
    analytics.track('note_opened')
    expect(request).not.toHaveBeenCalled()
    analytics.chooseAnalytics('allow')
    analytics.track('note_opened')
    await vi.advanceTimersByTimeAsync(1000)
    const first = bodies()[0]
    expect(first?.events.filter((e) => e.name === 'account_linked')).toMatchObject([
      { account_alias: alias },
    ])
    expect(JSON.stringify([...store])).not.toContain(alias)
    vi.setSystemTime((period + 1) * block + 1)
    analytics.track('search_started')
    await vi.advanceTimersByTimeAsync(1000)
    expect(bodies()[1]?.journey).not.toEqual(first?.journey)
    expect(bodies()[1]?.session).not.toEqual(first?.session)
    expect(JSON.stringify(bodies()[1])).not.toContain(alias)
    analytics.setAnalyticsAccount(null)
    analytics.track('search_started')
    await vi.advanceTimersByTimeAsync(1000)
    expect(bodies()[2]?.journey).not.toEqual(bodies()[1]?.journey)
  })
  it('ignores a late account response after a refusal and a previous session-only grant', async () => {
    store.set('fixnote.usage.v1', 'allow')
    analytics.configureAnalytics('desktop', true)
    expect(analytics.useAnalytics.getState().enabled).toBe(false)
    const alias = crypto.randomUUID()
    analytics.chooseAnalytics('allow')
    analytics.track('note_opened')
    analytics.setAnalyticsAccount(async () => ({
      alias,
      period: Math.floor(Date.now() / (90 * 86400000)),
    }))
    analytics.chooseAnalytics('decline')
    await vi.advanceTimersByTimeAsync(1200)
    expect(fetchMock).not.toHaveBeenCalled()
  })
  it('deduplicates the native gift handoff and ignores non-v4 input', () => {
    analytics.configureAnalytics('desktop', true)
    const id = crypto.randomUUID()
    analytics.takeDesktopHandoff('private')
    analytics.takeDesktopHandoff(id)
    analytics.chooseAnalytics('allow')
    analytics.takeDesktopHandoff(id)
    vi.advanceTimersByTime(900)
    expect(bodies()[0]?.events).toEqual([
      { name: 'session_started', seq: 1 },
      { name: 'desktop_arrived', seq: 2, handoff: id },
    ])
  })
  it('fails closed without access to preferences', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw Error('disabled')
      },
      setItem: () => {
        throw Error('disabled')
      },
    })
    analytics.configureAnalytics('web', true)
    analytics.chooseAnalytics('allow')
    analytics.track('gift_viewed')
    vi.advanceTimersByTime(2000)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('captures sanitized technical errors with PostHog chunk IDs only when opted in, and deduplicates', () => {
    analytics.configureAnalytics('desktop', true)
    analytics.captureError('call', new Error('Before consent'))
    vi.advanceTimersByTime(1000)
    expect(fetchMock).not.toHaveBeenCalled()

    analytics.chooseAnalytics('allow')
    const chunkId = '0197e6db-9a73-7b91-9e80-4e1b7158db5c'
    ;(globalThis as { _posthogChunkIds?: Record<string, string> })._posthogChunkIds = {
      'Error\n    at https://app.fixnote.space/assets/call-abc123.js:1:10': chunkId,
    }
    try {
      const err = new TypeError(
        'Failed for alice@example.com at C:\\Users\\alice\\notes\\doc.md Bearer secretTok123 https://app.fixnote.space/?token=xyz 12345678-1234-4123-8123-123456789abc',
      )
      err.stack = [
        'TypeError: boom',
        '    at startCall (https://app.fixnote.space/assets/call-abc123.js?v=1:1:4201)',
        '    at onClick (https://app.fixnote.space/assets/index-def456.js:2:120)',
      ].join('\n')
      analytics.captureError('call', err, {
        handled: true,
        screen: 'note',
        fingerprint: 'call:start_failed',
      })
      // Duplicate within 60s must be dropped.
      analytics.captureError('call', err, {
        handled: true,
        screen: 'note',
        fingerprint: 'call:start_failed',
      })
      vi.advanceTimersByTime(1000)

      const first = bodies()[0]
      expect(first?.errors).toHaveLength(1)
      const report = first?.errors?.[0]
      expect(report?.type).toBe('TypeError')
      expect(report?.area).toBe('call')
      expect(report?.fingerprint).toBe('call:start_failed')
      expect(report?.message).not.toMatch(/alice|secretTok123|token=xyz|12345678-1234/)
      expect(report?.message).toContain('<email>')
      expect(report?.message).toContain('<user-dir>')
      expect(report?.message).toContain('Bearer <redacted>')
      expect(report?.message).toContain('<id>')
      // Frames are reversed so throwing frame (`startCall`) is last, matching PostHog convention.
      expect(report?.frames?.at(-1)).toMatchObject({
        function: 'startCall',
        filename: 'https://app.fixnote.space/assets/call-abc123.js',
        lineno: 1,
        colno: 4201,
        chunk_id: chunkId,
        in_app: true,
      })
    } finally {
      delete (globalThis as { _posthogChunkIds?: Record<string, string> })._posthogChunkIds
    }
  })

  it('adopts the landing visitor ID as journey for new consenting users so one PostHog Person spans site and app', () => {
    const handoff = crypto.randomUUID()
    const visitor = crypto.randomUUID()
    const replaceState = vi.fn()
    vi.stubGlobal('location', {
      hash: `#fn_visit=${handoff}.${visitor}`,
      pathname: '/',
      search: '?dev',
    })
    vi.stubGlobal('history', { state: null, replaceState })

    analytics.configureAnalytics('web', true)
    analytics.takeLandingHandoff()
    expect(replaceState).toHaveBeenCalledWith(null, '', '/?dev')
    // Not stored until user actually consents.
    expect(store.get('fixnote.journey.v2')).toBeUndefined()

    analytics.chooseAnalytics('allow')
    vi.advanceTimersByTime(1000)
    const first = bodies()[0]
    expect(first?.journey).toBe(visitor)
    expect(first?.events).toEqual([
      { name: 'session_started', seq: 1 },
      { name: 'landing_arrived', seq: 2, handoff },
    ])
  })

  it('attaches account alias, UUIDv7 session, and bounded app metadata without persisting account alias', async () => {
    const alias = crypto.randomUUID()
    const block = 90 * 86400000
    const period = Math.floor(Date.now() / block)
    analytics.setAnalyticsAccount(async () => ({ alias, period }))
    analytics.setAnalyticsMeta({ plan: 'pro', theme: 'dark', layout: 'notes' })
    analytics.configureAnalytics('desktop', true)
    analytics.chooseAnalytics('allow')
    analytics.track('call_started')
    await vi.advanceTimersByTimeAsync(1000)
    analytics.track('call_completed')
    await vi.advanceTimersByTimeAsync(1000)

    expect(bodies()[0]?.account).toBe(alias)
    expect(bodies()[0]?.session).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    )
    expect(bodies()[1]?.account).toBe(alias)
    expect(bodies()[1]?.os).toBeDefined()
    expect(bodies()[1]?.device_type).toBe('desktop')
    expect(bodies()[1]?.plan).toBe('pro')
    expect(bodies()[1]?.theme).toBe('dark')
    expect(bodies()[1]?.layout).toBe('notes')
    expect(JSON.stringify([...store])).not.toContain(alias)
    analytics.setAnalyticsMeta({})
  })
})
