import { useTranslation } from '@fixnote/i18n'
import { cn, Logo } from '@fixnote/ui'
import { Braces } from 'lucide-react'
import type { ReactNode } from 'react'
import claude from '../../assets/claude.svg'
import cursor from '../../assets/cursor.svg'
import openai from '../../assets/openai.svg'

const icons = { claude, chatgpt: openai, cursor, codex: openai }
type App = keyof typeof icons | 'manual'

function AppMark({ app, className }: { app: App; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        'flex size-11 shrink-0 items-center justify-center rounded-xl border bg-card shadow-xs',
        className,
      )}
    >
      {app === 'manual' ? (
        <Braces className="size-6 text-muted-foreground" />
      ) : (
        <img
          alt=""
          src={icons[app]}
          className={cn('size-7', icons[app] === openai && 'dark:invert')}
        />
      )}
    </span>
  )
}

export function McpIllustration() {
  return (
    <div
      aria-hidden
      className="relative mr-3 hidden w-60 shrink-0 self-stretch items-center justify-center @min-[520px]:flex"
    >
      <div className="absolute inset-0 [background-image:radial-gradient(var(--border)_1px,transparent_1px)] [background-size:9px_9px] [mask-image:radial-gradient(ellipse,black_35%,transparent_77%)]" />
      <div className="relative h-32 w-56">
        <svg
          aria-hidden
          className="absolute inset-0"
          viewBox="0 0 224 128"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinecap="round"
          strokeLinejoin="round"
          opacity=".48"
        >
          <path d="M47 36Q72 36 83 63m-8-4 8 4 2-9M177 36Q152 36 141 63m8-4-8 4-2-9M112 40v12m-5-5 5 5 5-5" />
        </svg>
        <AppMark app="chatgpt" className="absolute top-4 left-0 size-10 -rotate-6" />
        <AppMark app="claude" className="absolute top-0 left-[94px] size-9 rounded-lg" />
        <AppMark app="cursor" className="absolute top-4 right-0 size-10 rotate-6" />
        <span className="absolute bottom-5 left-[87px] flex size-[50px] items-center justify-center rounded-2xl bg-brand text-brand-foreground shadow-sm">
          <Logo variant="mark" height={28} />
        </span>
      </div>
    </div>
  )
}

export function McpApps({ children }: { children: ReactNode }) {
  return <div className="grid gap-x-5 gap-y-5 @min-[736px]:grid-cols-2">{children}</div>
}

export function McpApp({ app, name, children }: { app: App; name: string; children?: ReactNode }) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-wrap items-center gap-3">
      <AppMark app={app} />
      <div className="min-w-0 flex-1 basis-[164px]">
        <p className="text-sm font-medium">{name}</p>
        <p className="text-xs leading-relaxed text-muted-foreground whitespace-pre-line">
          {app === 'manual' ? t('mcp.manual') : t('mcp.toolHint', { name })}
        </p>
      </div>
      {children}
    </div>
  )
}
