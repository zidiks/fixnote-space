import type { AvailableUpdate } from '@fixnote/core'
import { releases, SUPPORTED_LANGUAGES } from '@fixnote/i18n'
import { describe, expect, it, vi } from 'vitest'
import { releaseNotice } from './release-notes'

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
