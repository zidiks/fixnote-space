import { Check } from 'lucide-react'
import waves from './gift-waves.svg'

const sizes = {
  sidebar: 'h-16 px-3 [&>svg]:size-8',
  account:
    'h-20 justify-center bg-brand text-white sm:h-auto sm:w-1/5 sm:min-w-24 sm:max-w-36 [&>svg]:size-9',
  letter: 'h-24 px-6 sm:h-28 sm:px-7 [&>svg]:size-12',
}

export function GiftArt({
  variant,
  accepted = false,
}: {
  variant: keyof typeof sizes
  accepted?: boolean
}) {
  const solid = variant === 'account'
  return (
    <div
      aria-hidden
      className={`relative flex shrink-0 items-center overflow-hidden ${sizes[variant]} ${solid ? '' : 'bg-[color-mix(in_oklch,var(--color-brand)_12%,var(--color-card))]'}`}
    >
      {!solid && (
        <div
          className="gift-folds absolute inset-0"
          style={{ backgroundImage: `url("${waves}")`, backgroundSize: '100% 100%' }}
        />
      )}
      {accepted ? (
        <Check className="relative" strokeWidth={1.6} />
      ) : (
        <svg
          className="relative"
          aria-hidden="true"
          viewBox={solid ? '0 -1 48 48' : '0 0 48 48'}
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path
            className="gift-outline"
            pathLength="1"
            d="M7 25v15a2 2 0 0 0 2 2h30a2 2 0 0 0 2-2V25"
          />
          <path
            className={solid ? 'gift-bow' : 'gift-bow text-brand'}
            pathLength="1"
            d="M24 39.5V16C21 8 18 4 14 4a6 6 0 0 0 0 12h10c3-8 6-12 10-12a6 6 0 0 1 0 12H24"
          />
          <rect className="gift-outline" pathLength="1" x="4" y="16" width="40" height="9" rx="2" />
        </svg>
      )}
    </div>
  )
}
