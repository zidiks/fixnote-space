import {
  Attachments,
  AuditLog,
  LinkPreviews,
  NotesRepo,
  prepareDatabase,
  type SqlDriver,
  Tidy,
} from '@fixnote/core'
import { useTranslation } from '@fixnote/i18n'
import { Button, Spinner } from '@fixnote/ui'
import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from 'react'
import { conflictHeading } from './conflict'
import { platform } from './platform'
import { appShown } from './shown'

interface DbContextValue {
  repo: NotesRepo
  driver: SqlDriver
  links: LinkPreviews
  attachments: Attachments
  audit: AuditLog
  tidy: Tidy
  storage: SqlDriver['storage']
}

const DbContext = createContext<DbContextValue | null>(null)

let opening: Promise<DbContextValue> | null = null

/** The database the app uses (opened once); also what dev tools such as the Figma capture seed. */
export function openDb(): Promise<DbContextValue> {
  opening ??= (async () => {
    const driver = await platform.sql()
    await prepareDatabase(driver)
    const repo = new NotesRepo(driver, { conflictHeading })
    const audit = new AuditLog(driver, repo)
    return {
      repo,
      driver,
      links: new LinkPreviews(driver),
      attachments: new Attachments(driver, platform.blobs),
      audit,
      tidy: new Tidy(driver, repo, audit),
      storage: driver.storage,
    }
  })()
  opening.catch(() => {
    opening = null
  })
  return opening
}

/** Opens the local database once and runs migrations before rendering the app. */
export function DbProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation()
  const [value, setValue] = useState<DbContextValue | null>(null)
  const [error, setError] = useState<string | null>(null)

  const start = useCallback(() => {
    setError(null)
    openDb().then(setValue, (err: unknown) =>
      setError(err instanceof Error ? err.message : String(err)),
    )
  }, [])

  useEffect(start, [start])

  if (error) {
    appShown()
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 bg-background p-8 text-center text-foreground">
        <p className="font-medium">{t('storage.failed')}</p>
        <p className="max-w-md font-mono text-xs text-muted-foreground">{error}</p>
        <Button variant="outline" size="sm" onClick={start}>
          {t('common.retry')}
        </Button>
      </div>
    )
  }
  if (!value) {
    // Usually a blink; the desktop window is not shown yet. Something to see if it takes longer.
    return (
      <div className="flex h-full items-center justify-center gap-2 bg-background text-sm text-muted-foreground">
        <Spinner />
        {t('common.loading')}
      </div>
    )
  }
  return <DbContext.Provider value={value}>{children}</DbContext.Provider>
}

export function useDb(): DbContextValue {
  const ctx = useContext(DbContext)
  if (!ctx) throw new Error('useDb must be used inside <DbProvider>')
  return ctx
}

export const useRepo = () => useDb().repo
