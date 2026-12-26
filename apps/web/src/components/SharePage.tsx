import { type SharedNote, sharedFileBytes } from '@fixnote/core'
import { useTranslation } from '@fixnote/i18n'
import { Button, Logo } from '@fixnote/ui'
import { EditorContent, useEditor } from '@tiptap/react'
import { Link2Off, TriangleAlert } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { openSharedLink } from '../lib/shared-link'
import { AppContextMenu, AppExpandDialog, AppSettingsDialog } from './editor/AppBlockDialogs'
import type { AppContextMenuTarget, AppExpandTarget, AppSettingsTarget } from './editor/app-block'
import { noteSchema } from './editor/schema'

type State = 'loading' | 'gone' | 'broken' | 'failed' | SharedNote

/** Search engines stay away, and outgoing links and images get no referrer. */
function addMeta(name: string, content: string) {
  if (document.head.querySelector(`meta[name="${name}"]`)) return
  const meta = document.createElement('meta')
  meta.name = name
  meta.content = content
  document.head.append(meta)
}

/**
 * The public page behind a shared link. It needs no account and no local database: it fetches the
 * sealed copy, opens it with the key from the #fragment and shows it read-only.
 */
export function SharePage({ id, linkKey }: { id: string; linkKey: string }) {
  const { t } = useTranslation()
  const [state, setState] = useState<State>('loading')

  const load = useCallback(() => {
    setState('loading')
    openSharedLink(id, linkKey).then(setState, () => setState('failed'))
  }, [id, linkKey])

  useEffect(() => {
    addMeta('robots', 'noindex, nofollow')
    addMeta('referrer', 'no-referrer')
    const dark = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = () => document.documentElement.classList.toggle('dark', dark.matches)
    apply()
    dark.addEventListener('change', apply)
    load()
    return () => dark.removeEventListener('change', apply)
  }, [load])

  const note = typeof state === 'object' ? state : null
  useEffect(() => {
    document.title = note ? `${note.title || t('common.untitled')} · Fixnote` : 'Fixnote'
  }, [note, t])

  return (
    // A page to read, not the app: its text can be selected and copied.
    <div data-selectable className="min-h-full cursor-auto bg-background text-foreground">
      <main className="mx-auto w-full max-w-3xl px-6 pt-8 pb-24 sm:px-10">
        <header className="mb-8 flex items-center justify-between text-[13px] text-muted-foreground">
          <a href="/" aria-label="Fixnote" className="flex items-center text-foreground">
            <Logo height={18} />
          </a>
          {note ? (
            <span>
              {t('share.page.shared', {
                date: new Date(note.sharedAt).toLocaleDateString(undefined, {
                  dateStyle: 'long',
                }),
              })}
            </span>
          ) : null}
        </header>
        {state === 'loading' ? (
          <p className="text-sm text-muted-foreground">{t('common.loading')}</p>
        ) : state === 'gone' || state === 'broken' ? (
          <div className="mt-16 flex flex-col items-center gap-2 text-center">
            <Link2Off className="size-6 text-muted-foreground" />
            <h1 className="text-lg font-semibold">{t(`share.page.${state}`)}</h1>
            <p className="max-w-sm text-sm text-muted-foreground">{t(`share.page.${state}Body`)}</p>
          </div>
        ) : state === 'failed' ? (
          <div className="mt-16 flex flex-col items-center gap-3 text-center">
            <TriangleAlert className="size-6 text-muted-foreground" />
            <p className="max-w-sm text-sm text-muted-foreground">{t('share.page.failed')}</p>
            <Button variant="outline" size="sm" onClick={load}>
              {t('common.retry')}
            </Button>
          </div>
        ) : (
          <>
            <SharedContent note={state} />
            {state.omitted ? (
              <p className="mt-6 text-sm text-muted-foreground">
                {t('share.page.omitted', { count: state.omitted })}
              </p>
            ) : null}
            <footer className="mt-16 border-t pt-4 text-xs text-muted-foreground">
              {t('share.page.footer')}
            </footer>
          </>
        )}
      </main>
    </div>
  )
}

function SharedContent({ note }: { note: SharedNote }) {
  const [appMenu, setAppMenu] = useState<AppContextMenuTarget | null>(null)
  const [appSettings, setAppSettings] = useState<AppSettingsTarget | null>(null)
  const [expandedApp, setExpandedApp] = useState<AppExpandTarget | null>(null)
  // Create and revoke object URLs inside useEffect so React StrictMode double-mount never
  // revokes URLs that are still in use by the mounted component.
  const [files, setFiles] = useState<Map<string, { url: string; mime: string }>>(() => new Map())
  useEffect(() => {
    const next = new Map(
      Object.entries(note.files).map(([fileId, f]) => [
        fileId,
        {
          url: URL.createObjectURL(new Blob([sharedFileBytes(f).slice()], { type: f.mime })),
          mime: f.mime,
        },
      ]),
    )
    setFiles(next)
    return () => {
      for (const f of next.values()) URL.revokeObjectURL(f.url)
    }
  }, [note])

  const editor = useEditor(
    {
      editable: false,
      // The note's own schema (tables, folded sections…), so a shared link shows what the
      // editor shows.
      extensions: noteSchema({
        readOnly: true,
        resolveImage: async (fileId) => files.get(fileId) ?? null,
        loadVideo: async (id) => {
          const file = note.files[id]
          return file ? new Blob([sharedFileBytes(file).slice()], { type: file.mime }) : null
        },
        app: {
          // Public share links gate scripted widgets while allowing pure static HTML/CSS/SVG visuals.
          requireConsent: () => true,
          isPublicShare: true,
          onExpand: (target) => setExpandedApp(target),
          onContextMenu: (target) => setAppMenu(target),
          onOpenSettings: (target) => setAppSettings(target),
        },
      }),
      content: note.content,
      contentType: 'markdown',
      editorProps: { attributes: { class: 'fixnote-editor', 'aria-readonly': 'true' } },
    },
    [note, files],
  )
  return (
    <>
      <EditorContent editor={editor} />
      <AppContextMenu target={appMenu} onClose={() => setAppMenu(null)} />
      <AppSettingsDialog target={appSettings} onClose={() => setAppSettings(null)} />
      <AppExpandDialog target={expandedApp} onClose={() => setExpandedApp(null)} />
    </>
  )
}
