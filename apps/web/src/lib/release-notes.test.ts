import type { AvailableUpdate } from '@fixnote/core'
import { releases, SUPPORTED_LANGUAGES } from '@fixnote/i18n'
import { describe, expect, it, vi } from 'vitest'
import {
  latestReceipt,
  RELEASE_MODAL_COOLDOWN_MS,
  releaseAutoOfferState,
  releaseBatch,
  releaseNotice,
  STARTUP_OFFER_WINDOW_MS,
} from './release-notes'

const latest = releases[0]
if (!latest) throw new Error('Missing release announcement')
const installed = { version: latest.version, enabled: true, store: false }
const update: AvailableUpdate = {
  version: '100.0.0',
  install: vi.fn(),
  notes: 'Plain text',
  announcement: {
    version: '100.0.0',
    summary: { en: 'Summary', ru: 'Обзор' },
    notes: { en: ['Details'], ru: ['Список'] },
  },
}

describe('release announcements', () => {
  it('ships a short readable summary and details in each UI language, newest first', () => {
    const versions = releases.map((r) => r.version)
    expect(versions).toEqual(
      [...new Set(versions)].sort((a, b) => b.localeCompare(a, 'en', { numeric: true })),
    )
    for (const r of releases) {
      expect(r.version).toMatch(/^\d+\.\d+\.\d+$/)
      expect(new Date(r.date).toISOString().slice(0, 10)).toBe(r.date)
      for (const lang of SUPPORTED_LANGUAGES) {
        expect(r.summary[lang].length).toBeLessThanOrEqual(240)
        expect(releaseNotice(lang, { ...installed, version: r.version }, null, '')).toEqual({
          version: r.version,
          summary: r.summary[lang],
          notes: r.notes[lang],
        })
      }
    }
  })

  it('uses the bundled announcement offline and matches the Store build by version', () => {
    expect(releaseNotice('es', null, null, '')?.summary).toBe(latest.summary.es)
    expect(
      releaseNotice('ru', { ...installed, enabled: false, store: true }, null, '')?.notes,
    ).toEqual(latest.notes.ru)
    expect(releaseNotice('en', { ...installed, version: '0.0.0' }, null, '')).toBeNull()
  })

  it('prefers a newer available version and falls back to English if needed', () => {
    expect(releaseNotice('ru', installed, update, '')).toMatchObject({
      version: update.version,
      summary: 'Обзор',
      notes: ['Список'],
    })
    expect(releaseNotice('es', installed, update, '')?.summary).toBe('Summary')
    expect(update.install).not.toHaveBeenCalled()
  })

  it('uses plain text or a local fallback for older manifests and invalid payloads', () => {
    for (const announcement of [
      null,
      latest,
      {},
      { version: update.version, summary: { en: 'x' }, notes: { en: [{}] } },
    ]) {
      expect(releaseNotice('en', installed, { ...update, announcement }, '')).toMatchObject({
        summary: 'Plain text',
        notes: [],
      })
    }
    expect(
      releaseNotice(
        'ru',
        installed,
        { ...update, announcement: null, notes: null },
        'Запасной текст',
      )?.summary,
    ).toBe('Запасной текст')
  })
})

describe('multiple releases', () => {
  const entry = (version: string) => ({
    version,
    summary: { en: 'Summary' },
    notes: { en: ['Detail'] },
  })
  function batch(history: unknown[], receipt: string) {
    const pending = { ...update, announcement: { ...entry(update.version), history } }
    const n = releaseNotice('ru', installed, pending, '')
    if (!n) throw new Error('Missing notice')
    return releaseBatch(n, 'ru', receipt)
  }
  it('groups only unseen releases, in numeric order, with a single installer', () => {
    const receipt = latestReceipt(['99.0.10', '99.0.9', 'invalid'])
    expect(receipt).toBe('99.0.10')
    const result = batch(
      ['99.0.11', '99.0.12', '99.0.10', '99.0.11', '101.0.0', 'oops'].map(entry),
      receipt,
    )
    expect(result.history.map((r) => r.version)).toEqual(['99.0.12', '99.0.11'])
    expect(result.history.every((r) => !r.update)).toBe(true)
    expect(result.update?.install).toBe(update.install)
    expect(result.unread).toBe(true)
  })
  it('caps long histories, keeps details after dismissal and never reopens older versions', () => {
    const history = Array.from({ length: 100 }, (_, i) => entry(`99.0.${100 - i}`))
    expect(batch(history, '').history).toHaveLength(9)
    expect(batch(history, update.version).unread).toBe(false)
    expect(batch(history, update.version).history[0]?.version).toBe('99.0.100')
    expect(batch(history, '101.0.0').unread).toBe(false)
  })
  it('includes two versions and ignores corrupt entries', () => {
    const result = batch(
      [entry('99.0.1'), null, { version: '99.0.2', notes: { en: [{}] } }],
      '99.0.0',
    )
    expect(result.history).toEqual([{ version: '99.0.1', summary: 'Summary', notes: ['Detail'] }])
  })
})

describe('releaseAutoOfferState', () => {
  const base = {
    firstRun: false,
    unread: true,
    hasUpdate: true,
    version: '1.2.3',
    offeredVersion: null as string | null,
    startedAt: 1_000_000,
    lastModalAt: 0,
    now: 1_000_000 + 20_000,
  }

  it('offers an available desktop update even hours after startup', () => {
    expect(
      releaseAutoOfferState({
        ...base,
        now: base.startedAt + 8 * 3600_000,
      }),
    ).toEqual({ kind: 'offer' })
  })

  it('limits post-install release notes to the startup window', () => {
    expect(
      releaseAutoOfferState({
        ...base,
        hasUpdate: false,
        now: base.startedAt + STARTUP_OFFER_WINDOW_MS + 1,
      }),
    ).toEqual({ kind: 'skip' })
    expect(
      releaseAutoOfferState({
        ...base,
        hasUpdate: false,
        now: base.startedAt + 15_000,
      }),
    ).toEqual({ kind: 'offer' })
  })

  it('throttles rapid daily updates with a 24h cooldown and offers once elapsed', () => {
    const shownAt = base.startedAt + 20_000
    const fourHoursLater = shownAt + 4 * 3600_000
    expect(
      releaseAutoOfferState({
        ...base,
        version: '1.2.6',
        offeredVersion: '1.2.3',
        lastModalAt: shownAt,
        now: fourHoursLater,
      }),
    ).toEqual({ kind: 'wait-cooldown', ms: RELEASE_MODAL_COOLDOWN_MS - 4 * 3600_000 })

    expect(
      releaseAutoOfferState({
        ...base,
        version: '1.2.6',
        offeredVersion: '1.2.3',
        lastModalAt: shownAt,
        now: shownAt + RELEASE_MODAL_COOLDOWN_MS,
      }),
    ).toEqual({ kind: 'offer' })
  })

  it('skips on first run, when already read, or when the same version was already offered', () => {
    expect(releaseAutoOfferState({ ...base, firstRun: true })).toEqual({ kind: 'skip' })
    expect(releaseAutoOfferState({ ...base, unread: false })).toEqual({ kind: 'skip' })
    expect(releaseAutoOfferState({ ...base, offeredVersion: base.version })).toEqual({
      kind: 'skip',
    })
  })
})
