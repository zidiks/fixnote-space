import { Gift } from 'lucide-react'
import waves from './gift-waves.svg'

const sizes = {
  dialog:
    'h-32 [&>svg]:size-14 motion-safe:[&>svg]:animate-in motion-safe:[&>svg]:slide-in-from-bottom-6 motion-safe:[&>svg]:duration-700',
  sidebar: 'h-16 [&>svg]:size-8',
  account: 'h-20 sm:h-auto sm:w-1/5 sm:max-w-36 [&>svg]:size-10',
}

export function GiftArt({ variant }: { variant: keyof typeof sizes }) {
  return (
    <div
      aria-hidden
      className={`grid shrink-0 place-items-center overflow-hidden bg-brand bg-no-repeat text-white ${sizes[variant]}`}
      style={{ backgroundImage: `url("${waves}")`, backgroundSize: '100% 100%' }}
    >
      <Gift strokeWidth={2.25} />
    </div>
  )
}
