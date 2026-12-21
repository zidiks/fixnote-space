import type { AvailableUpdate } from '@fixnote/core'
import { type Language, releases } from '@fixnote/i18n'

export type ReleaseNotice = {
  version: string
  summary: string
  notes: string[]
  update?: AvailableUpdate
}

type Installed = { version: string; enabled: boolean; store: boolean }

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/** Manifest fields are remote input. Only display bounded plain text for this exact version. */
function localized(value: unknown, version: string, lang: Language) {
  if (!record(value) || value.version !== version || !record(value.summary) || !record(value.notes))
    return null
  const summary = value.summary[lang] ?? value.summary.en
  const notes = value.notes[lang] ?? value.notes.en
  if (typeof summary !== 'string' || !summary.trim() || summary.length > 500) return null
  if (
    !Array.isArray(notes) ||
    !notes.length ||
    notes.length > 12 ||
    !notes.every((line) => typeof line === 'string' && line.length <= 1200 && line.trim())
  )
    return null
  return { summary, notes: notes as string[] }
}

/** Web and dev use the bundled announcement. Store and signed builds match their installed version. */
export function releaseNotice(
  lang: Language,
  installed: Installed | null,
  update: AvailableUpdate | null,
  fallback: string,
): ReleaseNotice | null {
  const version =
    update?.version ??
    (installed?.enabled || installed?.store ? installed.version : releases[0]?.version)
  if (!version) return null
  const bundled = releases.find((r) => r.version === version)
  const copy = localized(bundled ?? update?.announcement, version, lang)
  if (update) {
    return {
      version,
      update,
      ...(copy ?? { summary: update.notes?.trim().slice(0, 500) || fallback, notes: [] }),
    }
  }
  return copy && { version, ...copy }
}

const stable = /^\d{1,9}\.\d{1,9}\.\d{1,9}$/
const compare = new Intl.Collator('en', { numeric: true }).compare

// Existing per-version receipts also cover preceding releases, even after an offline upgrade.
export function latestReceipt(versions: string[]) {
  return versions.reduce((last, v) => (stable.test(v) && compare(v, last) > 0 ? v : last), '')
}

export function releaseBatch(latest: ReleaseNotice, lang: Language, receipt: string) {
  const unread = compare(latest.version, receipt) > 0
  const manifest = latest.update?.announcement
  const remote =
    record(manifest) && manifest.version === latest.version && Array.isArray(manifest.history)
      ? manifest.history.slice(0, 9)
      : []
  const older = new Map<string, ReleaseNotice>()
  for (const item of [...releases, ...remote]) {
    if (!record(item) || typeof item.version !== 'string') continue
    const version = item.version
    if (
      !stable.test(version) ||
      compare(version, latest.version) >= 0 ||
      (unread && compare(version, receipt) <= 0) ||
      older.has(version)
    )
      continue
    const copy = localized(item, version, lang)
    if (copy) older.set(version, { version, ...copy })
  }
  const history = [...older.values()].sort((a, b) => compare(b.version, a.version)).slice(0, 9)
  return { ...latest, unread, history }
}

export const STARTUP_OFFER_WINDOW_MS = 60_000
export const RELEASE_MODAL_COOLDOWN_MS = 24 * 3600_000

/**
 * Decides whether a release modal may auto-open now, or how long to wait until cooldown expires.
 * - Post-install / web "What's new" (`!hasUpdate`) only auto-offers during the startup window.
 * - An available desktop update (`hasUpdate`) can auto-offer after background checks too, at most
 *   once per `RELEASE_MODAL_COOLDOWN_MS` (so multiple daily releases batch instead of nagging).
 */
export function releaseAutoOfferState(opts: {
  firstRun: boolean
  unread: boolean
  hasUpdate: boolean
  version: string
  offeredVersion: string | null
  startedAt: number
  lastModalAt: number
  now: number
}): { kind: 'offer' } | { kind: 'wait-cooldown'; ms: number } | { kind: 'skip' } {
  if (opts.firstRun || !opts.unread || opts.offeredVersion === opts.version) {
    return { kind: 'skip' }
  }
  const sinceLast = opts.lastModalAt > 0 ? opts.now - opts.lastModalAt : Number.POSITIVE_INFINITY
  if (sinceLast < RELEASE_MODAL_COOLDOWN_MS) {
    const remaining = RELEASE_MODAL_COOLDOWN_MS - sinceLast
    if (!opts.hasUpdate && opts.now + remaining - opts.startedAt > STARTUP_OFFER_WINDOW_MS) {
      return { kind: 'skip' }
    }
    return { kind: 'wait-cooldown', ms: remaining }
  }
  if (!opts.hasUpdate && opts.now - opts.startedAt > STARTUP_OFFER_WINDOW_MS) {
    return { kind: 'skip' }
  }
  return { kind: 'offer' }
}
