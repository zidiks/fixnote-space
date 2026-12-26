import { secretToPhrase } from '@fixnote/core'
import { i18n, useTranslation } from '@fixnote/i18n'
import {
  Button,
  ConfirmDialog,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Input,
  Spinner,
} from '@fixnote/ui'
import { Copy, Eye, EyeOff, LogOut, MonitorSmartphone, RefreshCw } from 'lucide-react'
import { type FormEvent, useEffect, useMemo, useRef, useState } from 'react'
import {
  backToEmail,
  backToPhrase,
  cancelPairing,
  checkPhraseCode,
  currentSecret,
  finishNewAccount,
  phraseSaved,
  runSync,
  sendCode,
  sendPhraseCode,
  signInAsOwner,
  signOut,
  startPairing,
  unbindDevice,
  unlockWithPhrase,
  unsyncedLocalChanges,
  useAccount,
  verifyCode,
} from '../../lib/account/account'
import { track } from '../../lib/analytics'
import { formatRelative } from '../../lib/time'
import { GiftInvites, PendingGifts } from '../GiftInvites'
import { SharedLinksSection } from './SharedLinksSection'

function Heading({
  title,
  body,
  centered = false,
}: {
  title: string
  body?: string
  centered?: boolean
}) {
  return (
    <div className={cn('space-y-1.5', centered && 'space-y-2.5 text-center')}>
      <h3
        className={
          centered
            ? 'text-[17px] font-semibold leading-[22px] tracking-[-0.01em] text-foreground'
            : 'font-medium'
        }
      >
        {title}
      </h3>
      {body ? (
        <p
          className={cn(
            centered
              ? 'mx-auto max-w-[344px] text-[15px] leading-5 text-[#39332e]'
              : 'max-w-md text-sm text-muted-foreground',
          )}
        >
          {body}
        </p>
      ) : null}
    </div>
  )
}

function ErrorText({ children }: { children: string | null }) {
  return children ? (
    <p role="alert" className="text-sm text-destructive">
      {children}
    </p>
  ) : null
}

function PhraseGrid({ phrase }: { phrase: string }) {
  return (
    <ol data-selectable className="grid max-w-md grid-cols-3 gap-2" aria-label="recovery phrase">
      {phrase.split(' ').map((word, i) => (
        <li
          // biome-ignore lint/suspicious/noArrayIndexKey: words can repeat; position is the identity
          key={i}
          className="flex items-baseline gap-2 rounded-md border bg-card px-2.5 py-1.5 font-mono text-sm"
        >
          <span className="w-5 text-right text-xs text-muted-foreground tabular-nums">{i + 1}</span>
          {word}
        </li>
      ))}
    </ol>
  )
}

function useBusy() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const run = async (fn: () => Promise<void>, fail: (err: unknown) => string) => {
    setBusy(true)
    setError(null)
    try {
      await fn()
    } catch (err) {
      setError(fail(err))
    } finally {
      setBusy(false)
    }
  }
  return { busy, error, setError, run }
}

const NEXT_COOLDOWN_SEC = [30, 60, 300] as const

function cooldownForAttempt(attempt: number): number {
  return NEXT_COOLDOWN_SEC[Math.min(attempt, NEXT_COOLDOWN_SEC.length - 1)] ?? 300
}

function formatWait(seconds: number): string {
  const s = Math.max(1, Math.ceil(seconds))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  const rem = s % 60
  return rem ? `${m}:${String(rem).padStart(2, '0')}` : `${m}:00`
}

function parseOtpSendError(err: unknown): { message: string; retryAfter?: number } {
  const raw = err instanceof Error ? err.message : String(err ?? '')
  const cooldown = raw.match(/otp_cooldown:(\d+)/)
  if (cooldown) {
    const sec = Number(cooldown[1])
    return { message: i18n.t('account.sendCooldown', { time: formatWait(sec) }), retryAfter: sec }
  }
  const frozen = raw.match(/otp_frozen:(\d+)/)
  if (frozen) {
    return { message: i18n.t('account.sendFrozen'), retryAfter: Math.min(300, Number(frozen[1])) }
  }
  const budget = raw.match(/otp_budget:(\d+)/)
  if (budget) {
    return { message: i18n.t('account.sendBusy'), retryAfter: Math.min(300, Number(budget[1])) }
  }
  if (/otp_disposable|otp_suppressed/.test(raw)) {
    return { message: i18n.t('account.sendBlocked') }
  }
  const builtIn = raw.match(/after\s+(\d+)\s+seconds/i)
  if (builtIn) {
    const sec = Number(builtIn[1])
    return { message: i18n.t('account.sendCooldown', { time: formatWait(sec) }), retryAfter: sec }
  }
  if (/rate.?limit|too many/i.test(raw)) {
    return { message: i18n.t('account.sendBusy') }
  }
  return { message: i18n.t('account.sendFailed') }
}

function SignIn({ gift }: { gift: boolean }) {
  const { t } = useTranslation()
  const flow = gift ? 'gift' : 'account'
  const started = useRef(false)
  const [email, setEmail] = useState('')
  const { busy, error, setError, run } = useBusy()
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) {
      track('email_invalid', { flow })
      return setError(t('account.badEmail'))
    }
    void run(
      async () => {
        await sendCode(email)
        track('code_sent', { flow })
      },
      (err) => {
        track('send_code_failed', { flow })
        return parseOtpSendError(err).message
      },
    )
  }
  return (
    <form onSubmit={submit} className={gift ? 'space-y-3' : 'space-y-4'}>
      {gift ? null : <Heading title={t('account.signInTitle')} body={t('account.signInBody')} />}
      <div className={cn('flex gap-2', gift && 'max-sm:flex-col max-sm:gap-2.5')}>
        <Input
          type="email"
          className={
            gift
              ? 'h-[42px] rounded-[8px] px-3.5 text-sm sm:flex-1 max-sm:h-[50px] max-sm:rounded-[10px]'
              : undefined
          }
          autoComplete="email"
          placeholder={t('account.email')}
          aria-label={t('account.email')}
          value={email}
          onInvalid={() => track('email_invalid', { flow })}
          onChange={(e) => {
            if (!started.current && e.target.value.trim()) {
              started.current = true
              track('email_started', { flow })
            }
            setEmail(e.target.value)
          }}
        />
        <Button
          type="submit"
          onClick={() => track('send_code_clicked', { flow, step: 'email' })}
          loading={busy}
          className={
            gift
              ? 'h-[42px] shrink-0 rounded-[8px] px-5 text-sm font-medium sm:min-w-[110px] max-sm:h-[50px] max-sm:w-full max-sm:rounded-[10px] max-sm:text-[15px]'
              : undefined
          }
        >
          {t('account.sendCode')}
        </Button>
      </div>
      <ErrorText>{error}</ErrorText>
    </form>
  )
}

function EnterCode({ gift }: { gift: boolean }) {
  const { t } = useTranslation()
  const flow = gift ? 'gift' : 'account'
  const started = useRef(false)
  const email = useAccount((s) => s.email)
  const [code, setCode] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [cooldown, setCooldown] = useState(cooldownForAttempt(0))
  const { busy, error, run } = useBusy()
  const resend = useBusy()

  useEffect(() => {
    if (cooldown <= 0) return
    const id = setTimeout(() => setCooldown((c) => c - 1), 1000)
    return () => clearTimeout(id)
  }, [cooldown])

  const submit = (e?: FormEvent) => {
    e?.preventDefault()
    track('verify_code_clicked', { flow })
    void run(
      async () => {
        await verifyCode(code)
        track('code_verified', { flow })
        const phase = useAccount.getState().phase
        if (phase === 'new-account') track('setup_started', { flow })
        if (phase === 'ready') track('account_unlocked', { flow })
      },
      () => {
        track('verify_code_failed', { flow })
        return t('account.badCode')
      },
    )
  }

  return (
    <form onSubmit={submit} className={gift ? 'space-y-4 text-center' : 'space-y-4'}>
      {gift ? (
        <p className="text-[15px] leading-5 text-[#39332e] max-sm:text-base max-sm:leading-[22px]">
          {t('account.codeSent', { email })}
        </p>
      ) : (
        <Heading title={t('account.signInTitle')} body={t('account.codeSent', { email })} />
      )}
      <div className={cn('flex gap-2', gift && 'mt-8 max-sm:flex-col max-sm:gap-2.5')}>
        <Input
          autoFocus
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={10}
          placeholder={gift ? '1 2 3 4 5 6' : '123456'}
          aria-label={t('account.code')}
          value={code}
          onChange={(e) => {
            const digits = e.target.value.replace(/\D/g, '')
            if (!started.current && digits) {
              started.current = true
              track('code_started', { flow })
            }
            setCode(digits)
          }}
          className={
            gift
              ? 'h-[42px] flex-1 rounded-[8px] text-center font-medium text-sm tracking-[0.25em] max-sm:h-[50px] max-sm:rounded-[10px]'
              : 'max-w-40 font-mono text-lg tracking-[0.3em]'
          }
        />
        <Button
          type="submit"
          loading={busy}
          disabled={code.length < 6}
          className={
            gift
              ? 'h-[42px] shrink-0 rounded-[8px] px-5 text-sm font-medium sm:min-w-[110px] max-sm:h-[50px] max-sm:w-full max-sm:rounded-[10px] max-sm:text-[15px]'
              : undefined
          }
        >
          {t('account.verify')}
        </Button>
      </div>
      <ErrorText>{error ?? resend.error}</ErrorText>
      <div
        className={cn(
          'flex gap-3 text-sm',
          gift && 'justify-center gap-6 pt-1 text-[15px] font-medium',
        )}
      >
        <Button
          type="button"
          variant="link"
          className={cn(
            'h-auto p-0',
            gift && 'text-[15px] font-medium text-muted-foreground hover:text-foreground',
          )}
          disabled={cooldown > 0 || busy}
          loading={resend.busy}
          onClick={() =>
            void resend.run(
              async () => {
                track('resend_code_clicked', { flow })
                await sendCode(email)
                track('code_resent', { flow })
                const next = attempt + 1
                setAttempt(next)
                setCooldown(cooldownForAttempt(next))
              },
              (err) => {
                track('resend_code_failed', { flow })
                const parsed = parseOtpSendError(err)
                if (parsed.retryAfter) setCooldown(parsed.retryAfter)
                return parsed.message
              },
            )
          }
        >
          {cooldown > 0
            ? cooldown >= 60
              ? t('account.resendIn', { seconds: formatWait(cooldown) }).replace(/\s*[sс]$/, '')
              : t('account.resendIn', { seconds: cooldown })
            : t('account.resend')}
        </Button>
        <Button
          type="button"
          variant="link"
          className={cn(
            'h-auto p-0 text-muted-foreground',
            gift && 'text-[15px] font-medium hover:text-foreground',
          )}
          onClick={() => {
            track('email_changed', { flow })
            backToEmail()
          }}
        >
          {t('account.changeEmail')}
        </Button>
      </div>
    </form>
  )
}

function NewPhrase({ gift = false }: { gift?: boolean }) {
  const { t } = useTranslation()
  const secret = useAccount((s) => s.pendingSecret)
  const phrase = useMemo(() => (secret ? secretToPhrase(secret) : ''), [secret])
  const [copied, setCopied] = useState(false)
  return (
    <div className="space-y-4">
      <Heading title={t('account.newTitle')} body={t('account.newBody')} centered={gift} />
      <PhraseGrid phrase={phrase} />
      <div className={cn('flex gap-2', gift && 'max-sm:flex-col')}>
        <Button
          variant="outline"
          className={
            gift ? 'h-[42px] flex-1 rounded-[8px] max-sm:h-[50px] max-sm:rounded-[10px]' : undefined
          }
          onClick={() => {
            void navigator.clipboard.writeText(phrase).then(() => setCopied(true))
          }}
        >
          <Copy />
          {copied ? t('account.copied') : t('account.copy')}
        </Button>
        <Button
          className={
            gift ? 'h-[42px] flex-1 rounded-[8px] max-sm:h-[50px] max-sm:rounded-[10px]' : undefined
          }
          onClick={() => {
            track('setup_continue', { flow: gift ? 'gift' : 'account' })
            phraseSaved()
          }}
        >
          {t('account.saved')}
        </Button>
      </div>
    </div>
  )
}

function ConfirmPhrase({ gift = false }: { gift?: boolean }) {
  const { t } = useTranslation()
  const flow = gift ? 'gift' : 'account'
  const secret = useAccount((s) => s.pendingSecret)
  const words = useMemo(() => (secret ? secretToPhrase(secret).split(' ') : []), [secret])
  const picks = useMemo(() => {
    const order = [...words.keys()].sort(() => Math.random() - 0.5)
    return order.slice(0, 3).sort((a, b) => a - b)
  }, [words])
  const [answers, setAnswers] = useState<string[]>(['', '', ''])
  const { busy, error, setError, run } = useBusy()

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const ok = picks.every((idx, i) => answers[i]?.trim().toLowerCase() === words[idx])
    if (!ok) {
      track('setup_invalid', { flow })
      return setError(t('account.confirmWrong'))
    }
    void run(
      async () => {
        await finishNewAccount()
        track('account_created', { flow })
      },
      (err) => {
        track('setup_failed', { flow })
        return err instanceof Error ? err.message : String(err)
      },
    )
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <Heading title={t('account.confirmTitle')} body={t('account.confirmBody')} centered={gift} />
      <div className="grid grid-cols-3 gap-2 text-left">
        {picks.map((idx, i) => (
          <div key={idx} className="space-y-1">
            <span className="text-xs text-muted-foreground">
              {t('account.wordN', { n: idx + 1 })}
            </span>
            <Input
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={answers[i]}
              onChange={(e) => setAnswers((a) => a.map((v, j) => (j === i ? e.target.value : v)))}
              aria-label={t('account.wordN', { n: idx + 1 })}
              className="font-mono"
            />
          </div>
        ))}
      </div>
      <ErrorText>{error}</ErrorText>
      <div className={cn('flex gap-2', gift && 'max-sm:flex-col')}>
        <Button
          type="button"
          variant={gift ? 'outline' : 'ghost'}
          className={
            gift
              ? 'h-[42px] rounded-[8px] sm:min-w-[110px] max-sm:h-[50px] max-sm:rounded-[10px]'
              : undefined
          }
          onClick={() => {
            track('setup_back', { flow })
            backToPhrase()
          }}
        >
          {t('nav.back')}
        </Button>
        <Button
          type="submit"
          loading={busy}
          disabled={answers.some((a) => !a.trim())}
          className={
            gift ? 'h-[42px] flex-1 rounded-[8px] max-sm:h-[50px] max-sm:rounded-[10px]' : undefined
          }
        >
          {t('account.confirm')}
        </Button>
      </div>
    </form>
  )
}

/** New device: wait for a device that is set up to let this one in. */
function PairWithDevice({ gift = false }: { gift?: boolean }) {
  const { t } = useTranslation()
  const flow = gift ? 'gift' : 'account'
  const pairing = useAccount((s) => s.pairing)
  const [error, setError] = useState<string | null>(null)
  const [asking, setAsking] = useState(false)
  const ask = () => {
    setError(null)
    setAsking(true)
    startPairing()
      .then((result) => {
        if (result === 'ok') track('account_unlocked', { flow })
        if (result === 'expired') track('unlock_failed', { flow })
      })
      .catch((err: unknown) => {
        track('unlock_failed', { flow })
        setError(err instanceof Error ? err.message : String(err))
      })
      .finally(() => setAsking(false))
  }
  if (!pairing) {
    return (
      <div className={cn('border-t', gift ? 'space-y-3 pt-3 text-center' : 'space-y-2 pt-4')}>
        <p
          className={
            gift
              ? 'text-[13px] leading-[19px] text-muted-foreground'
              : 'max-w-md text-sm text-muted-foreground'
          }
        >
          {t('pairing.useDeviceBody')}
        </p>
        <Button
          type="button"
          variant="outline"
          onClick={ask}
          loading={asking}
          className={
            gift
              ? 'h-[42px] w-full rounded-[8px] text-sm font-medium max-sm:h-[50px] max-sm:rounded-[10px] max-sm:text-[15px]'
              : undefined
          }
        >
          {gift ? (
            <>
              {t('pairing.useDevice')}
              <MonitorSmartphone className="size-4" />
            </>
          ) : (
            <>
              <MonitorSmartphone />
              {t('pairing.useDevice')}
            </>
          )}
        </Button>
        <ErrorText>{error}</ErrorText>
      </div>
    )
  }
  return (
    <div className={cn('space-y-3 border-t pt-4', gift && 'text-center')}>
      {pairing.status === 'waiting' ? (
        <>
          <Heading
            title={t('pairing.waitingTitle')}
            body={t('pairing.waitingBody')}
            centered={gift}
          />
          <p className={cn('flex items-center gap-3', gift && 'justify-center')}>
            <span
              data-testid="pairing-code"
              className="font-mono text-3xl font-semibold tracking-widest tabular-nums"
            >
              {pairing.code}
            </span>
            {/* Waiting for the other device. */}
            <Spinner className="size-5 text-muted-foreground" />
          </p>
        </>
      ) : (
        <p role="alert" className="text-sm text-muted-foreground">
          {t('pairing.expired')}
        </p>
      )}
      <div className={cn('flex gap-2', gift && 'justify-center')}>
        {pairing.status === 'expired' ? (
          <Button type="button" variant="outline" onClick={ask} loading={asking}>
            {t('pairing.retry')}
          </Button>
        ) : null}
        <Button type="button" variant="ghost" onClick={cancelPairing}>
          {t('pairing.back')}
        </Button>
      </div>
    </div>
  )
}

function Unlock({ gift = false }: { gift?: boolean }) {
  const { t } = useTranslation()
  const flow = gift ? 'gift' : 'account'
  const pairing = useAccount((s) => s.pairing)
  const [phrase, setPhrase] = useState('')
  const { busy, error, setError, run } = useBusy()
  const submit = (e: FormEvent) => {
    e.preventDefault()
    void run(
      async () => {
        const res = await unlockWithPhrase(phrase)
        track(res === 'ok' ? 'account_unlocked' : 'unlock_failed', { flow })
        if (res === 'invalid') setError(t('account.phraseInvalid'))
        if (res === 'wrong') setError(t('account.phraseWrong'))
      },
      (err) => {
        track('unlock_failed', { flow })
        return err instanceof Error ? err.message : String(err)
      },
    )
  }
  if (pairing) return <PairWithDevice gift={gift} />
  return (
    <form onSubmit={submit} className={gift ? 'space-y-5' : 'space-y-4'}>
      <Heading title={t('account.unlockTitle')} body={t('account.unlockBody')} centered={gift} />
      <div className={gift ? 'space-y-3' : 'space-y-4'}>
        <textarea
          rows={3}
          value={phrase}
          onChange={(e) => setPhrase(e.target.value)}
          aria-label={t('account.phrase')}
          placeholder={t('account.phrase')}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          className={cn(
            'w-full resize-none border border-input bg-transparent outline-none focus-visible:ring-2 focus-visible:ring-ring/30',
            gift
              ? 'h-[74px] rounded-[10px] px-3.5 py-3 text-[15px] leading-5'
              : 'rounded-md px-3 py-2 font-mono text-sm',
          )}
        />
        <ErrorText>{error}</ErrorText>
        <div className={cn('flex gap-2.5', gift && 'max-sm:flex-col')}>
          <Button
            type="submit"
            loading={busy}
            disabled={!phrase.trim()}
            className={
              gift
                ? 'h-[42px] flex-1 rounded-[8px] text-sm font-medium max-sm:h-[50px] max-sm:w-full max-sm:rounded-[10px] max-sm:text-[15px]'
                : undefined
            }
          >
            {t('account.unlock')}
          </Button>
          <Button
            type="button"
            variant={gift ? 'outline' : 'ghost'}
            className={
              gift
                ? 'h-[42px] shrink-0 rounded-[8px] px-5 text-sm font-medium sm:min-w-[114px] max-sm:h-[50px] max-sm:w-full max-sm:rounded-[10px] max-sm:text-[15px]'
                : undefined
            }
            onClick={() => void signOut()}
          >
            {t('account.signOut')}
          </Button>
        </div>
      </div>
      <PairWithDevice gift={gift} />
    </form>
  )
}

/**
 * The recovery phrase opens only after a code sent to the account's email: someone at an unlocked
 * computer cannot just read it off the screen.
 */
function RecoveryPhrase({ email, secret }: { email: string; secret: Uint8Array | null }) {
  const { t } = useTranslation()
  const [step, setStep] = useState<'hidden' | 'code' | 'shown'>('hidden')
  const [code, setCode] = useState('')
  const [cooldown, setCooldown] = useState(0)
  const send = useBusy()
  const check = useBusy()

  useEffect(() => {
    if (cooldown <= 0) return
    const id = setTimeout(() => setCooldown((c) => c - 1), 1000)
    return () => clearTimeout(id)
  }, [cooldown])

  const sendNow = () =>
    send.run(
      async () => {
        await sendPhraseCode()
        setCode('')
        setCooldown(30)
        setStep('code')
      },
      (err) => {
        const parsed = parseOtpSendError(err)
        if (parsed.retryAfter) setCooldown(parsed.retryAfter)
        return parsed.message
      },
    )

  const submit = (e: FormEvent) => {
    e.preventDefault()
    void check.run(
      async () => {
        if (!(await checkPhraseCode(code))) throw new Error('wrong code')
        setStep('shown')
      },
      (err) =>
        err instanceof Error && err.message === 'wrong code'
          ? t('account.badCode')
          : t('account.checkFailed'),
    )
  }

  if (step === 'shown' && secret) {
    return (
      <div className="space-y-3">
        <Button variant="ghost" size="sm" className="-ml-3" onClick={() => setStep('hidden')}>
          <EyeOff />
          {t('account.hidePhrase')}
        </Button>
        <PhraseGrid phrase={secretToPhrase(secret)} />
      </div>
    )
  }
  if (step === 'code') {
    return (
      <form onSubmit={submit} className="space-y-3">
        <p className="max-w-md text-sm text-muted-foreground">
          {t('account.phraseCodeSent', { email })}
        </p>
        <div className="flex gap-2">
          <Input
            autoFocus
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={10}
            placeholder="123456"
            aria-label={t('account.code')}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
            className="max-w-40 font-mono text-lg tracking-[0.3em]"
          />
          <Button type="submit" loading={check.busy} disabled={code.length < 6}>
            {t('account.showPhraseConfirm')}
          </Button>
        </div>
        <ErrorText>{check.error ?? send.error}</ErrorText>
        <div className="flex gap-3 text-sm">
          <Button
            type="button"
            variant="link"
            className="h-auto p-0"
            disabled={cooldown > 0 || check.busy}
            loading={send.busy}
            onClick={() => void sendNow()}
          >
            {cooldown > 0 ? t('account.resendIn', { seconds: cooldown }) : t('account.resend')}
          </Button>
          <Button
            type="button"
            variant="link"
            className="h-auto p-0 text-muted-foreground"
            onClick={() => setStep('hidden')}
          >
            {t('common.cancel')}
          </Button>
        </div>
      </form>
    )
  }
  return (
    <div className="space-y-2">
      <Button
        variant="ghost"
        size="sm"
        className="-ml-3"
        loading={send.busy}
        onClick={() => void sendNow()}
      >
        <Eye />
        {t('account.showPhrase')}
      </Button>
      <ErrorText>{send.error}</ErrorText>
    </div>
  )
}

interface LeaveAction {
  label: string
  variant?: 'outline'
  destructive?: boolean
  run: () => Promise<void>
}

/**
 * Leaving the account or removing notes from this device: says whether some changes are not on
 * the server yet (removing the notes would lose them) before the choice is made.
 */
function LeaveDialog({
  open,
  onOpenChange,
  title,
  body,
  actions,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  body: string
  actions: LeaveAction[]
}) {
  const { t } = useTranslation()
  const [unsynced, setUnsynced] = useState<number | null>(null)
  const [running, setRunning] = useState<string | null>(null)
  useEffect(() => {
    if (!open) return
    setUnsynced(null)
    setRunning(null)
    let alive = true
    void unsyncedLocalChanges()
      .catch(() => 0)
      .then((n) => {
        if (alive) setUnsynced(n)
      })
    return () => {
      alive = false
    }
  }, [open])
  return (
    <Dialog open={open} onOpenChange={(o) => running === null && onOpenChange(o)}>
      <DialogContent className="max-w-md space-y-3">
        <DialogTitle className="text-lg font-semibold">{title}</DialogTitle>
        <DialogDescription className="text-sm">{body}</DialogDescription>
        {unsynced === null ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Spinner /> {t('account.checkingSync')}
          </p>
        ) : unsynced > 0 ? (
          <p className="text-sm text-destructive">{t('account.unsynced', { count: unsynced })}</p>
        ) : null}
        <div className="flex flex-wrap justify-end gap-2 pt-2">
          <Button variant="ghost" disabled={running !== null} onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          {actions.map((a) => (
            <Button
              key={a.label}
              variant={a.variant ?? 'default'}
              className={cn(a.destructive && 'text-destructive hover:text-destructive')}
              loading={running === a.label}
              disabled={unsynced === null || (running !== null && running !== a.label)}
              onClick={() => {
                setRunning(a.label)
                void a.run().finally(() => setRunning(null))
              }}
            >
              {a.label}
            </Button>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}

/**
 * The device is bound to an account (signed out of it, or another account tried to sign in): sign
 * in to that account, or unbind the device to use another one.
 */
function BoundDevice({
  ownerEmail,
  other,
  gift,
}: {
  ownerEmail: string
  other: boolean
  gift: boolean
}) {
  const { t } = useTranslation()
  const flow = gift ? 'gift' : 'account'
  const { busy, error, run } = useBusy()
  const [unbind, setUnbind] = useState(false)
  return (
    <div className="space-y-4">
      <Heading
        title={t('account.boundTitle', { email: ownerEmail })}
        body={
          gift ? t('gift.bound') : other ? t('account.boundOther') : t('account.boundSignedOut')
        }
        centered={gift}
      />
      <div className={cn('flex flex-wrap gap-2', gift && 'justify-center')}>
        <Button
          loading={busy}
          className={
            gift
              ? 'h-[42px] w-full rounded-[8px] text-sm font-medium max-sm:h-[50px] max-sm:rounded-[10px] max-sm:text-[15px]'
              : undefined
          }
          onClick={() =>
            void run(
              async () => {
                track('send_code_clicked', { flow, step: 'unlock' })
                await signInAsOwner()
                track('code_sent', { flow })
              },
              () => {
                track('send_code_failed', { flow })
                return t('account.sendFailed')
              },
            )
          }
        >
          {other ? t('account.signInAs', { email: ownerEmail }) : t('account.signIn')}
        </Button>
        {gift ? null : (
          <Button
            variant="outline"
            className="text-destructive hover:text-destructive"
            disabled={busy}
            onClick={() => setUnbind(true)}
          >
            {t('account.unbind')}
          </Button>
        )}
      </div>
      <ErrorText>{error}</ErrorText>
      <LeaveDialog
        open={unbind}
        onOpenChange={setUnbind}
        title={t('account.unbindTitle')}
        body={t('account.unbindBody')}
        actions={[
          {
            label: t('account.unbindConfirm'),
            destructive: true,
            variant: 'outline',
            run: unbindDevice,
          },
        ]}
      />
    </div>
  )
}

function Ready() {
  const { t, i18n } = useTranslation()
  const email = useAccount((s) => s.email)
  const sync = useAccount((s) => s.sync)
  const [confirmOut, setConfirmOut] = useState(false)
  const secret = currentSecret()

  const status =
    sync.status === 'syncing'
      ? t('account.status.syncing')
      : sync.status === 'offline'
        ? t('account.status.offline')
        : sync.status === 'error'
          ? t('account.status.error', { message: sync.error ?? '' })
          : sync.lastSyncedAt
            ? t('account.status.synced', {
                time: formatRelative(sync.lastSyncedAt, i18n.resolvedLanguage),
              })
            : t('account.status.never')

  return (
    <div className="space-y-5">
      <Heading title={t('account.signedInAs', { email })} />
      <div className="flex items-center gap-3">
        <p
          aria-live="polite"
          className={cn(
            'text-sm',
            sync.status === 'error' ? 'text-destructive' : 'text-muted-foreground',
          )}
        >
          {status}
          {sync.pending ? ` · ${t('account.status.pending', { count: sync.pending })}` : ''}
        </p>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void runSync()}
          disabled={sync.status === 'syncing'}
        >
          <RefreshCw className={cn(sync.status === 'syncing' && 'animate-spin')} />
          {t('account.syncNow')}
        </Button>
      </div>
      <GiftInvites />
      <RecoveryPhrase email={email} secret={secret} />
      <SharedLinksSection />
      <Button variant="outline" onClick={() => setConfirmOut(true)}>
        <LogOut />
        {t('account.signOut')}
      </Button>
      <ConfirmDialog
        open={confirmOut}
        onOpenChange={setConfirmOut}
        title={t('account.signOutTitle')}
        description={t('account.signOutBody')}
        confirmLabel={t('account.signOut')}
        cancelLabel={t('common.cancel')}
        onConfirm={() => void signOut()}
      />
    </div>
  )
}

export function AccountSection() {
  return (
    <>
      <PendingGifts />
      <AccountFlow />
    </>
  )
}

export function AccountFlow({ gift = false }: { gift?: boolean }) {
  const { t } = useTranslation()
  const phase = useAccount((s) => s.phase)
  const ownerEmail = useAccount((s) => s.ownerEmail)
  switch (phase) {
    case 'disabled':
      return <p className="text-sm text-muted-foreground">{t('account.notConfigured')}</p>
    case 'loading':
      return <p className="text-sm text-muted-foreground">{t('common.loading')}</p>
    case 'signed-out':
      return ownerEmail ? (
        <BoundDevice gift={gift} ownerEmail={ownerEmail} other={false} />
      ) : (
        <SignIn gift={gift} />
      )
    case 'code-sent':
      return <EnterCode gift={gift} />
    case 'new-account':
      return <NewPhrase gift={gift} />
    case 'confirm-phrase':
      return <ConfirmPhrase gift={gift} />
    case 'needs-phrase':
      return <Unlock gift={gift} />
    case 'wrong-account':
      return <BoundDevice gift={gift} ownerEmail={ownerEmail} other />
    case 'ready':
      return gift ? null : <Ready />
  }
}
