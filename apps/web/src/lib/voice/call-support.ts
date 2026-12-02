import type { Platform } from '@fixnote/core'
import { useEffect, useState } from 'react'
import { usePlatform } from '../platform'

const cache = new WeakMap<Platform, boolean>()

/** Whether this computer can record a call (the desktop app; macOS 14.2 or later). */
export function useCallSupport(): boolean {
  const platform = usePlatform()
  const [supported, setSupported] = useState(() => cache.get(platform) ?? false)
  useEffect(() => {
    const known = cache.get(platform)
    if (known !== undefined) {
      setSupported(known)
      return
    }
    const audio = platform.systemAudio
    if (!audio) {
      setSupported(false)
      return
    }
    let live = true
    let retry: ReturnType<typeof setTimeout> | undefined
    const check = (attempt: number) => {
      void audio
        .supported()
        .then((s) => {
          cache.set(platform, s)
          if (live) setSupported(s)
        })
        .catch(() => {
          if (live && attempt < 2) {
            retry = setTimeout(() => check(attempt + 1), 500)
          }
        })
    }
    check(0)
    return () => {
      live = false
      clearTimeout(retry)
    }
  }, [platform])
  return supported
}
