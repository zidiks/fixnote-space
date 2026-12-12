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
