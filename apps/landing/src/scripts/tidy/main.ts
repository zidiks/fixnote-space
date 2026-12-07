import { tidyRenderer } from './render'
import { STILL_TIME } from './timeline'

/*
 * Plays the "Tidy up" card loop (TidyCard.astro) while it is on screen and the
 * tab is visible. With reduced motion it renders frame 1 (six suggestions)
 * without the pointer once fonts load. Waits for fonts before measuring layout.
 *
 * `?tidy-debug` adds `window.tidySeek(t)` and `window.tidyPlay()`.
 */
const root = document.querySelector<HTMLElement>('[data-tidy-card]')
const still = matchMedia('(prefers-reduced-motion: reduce)')

if (root) {
  document.fonts.ready.then(() => {
    const card = tidyRenderer(root)
    let time = 0
    let last = 0
    let frame = 0
    let seen = false
    let held = false

    const renderCurrent = () => {
      if (still.matches) card.render(STILL_TIME, true)
      else card.render(time, false)
    }

    const tick = (now: number) => {
      const dt = last ? Math.min((now - last) / 1000, 0.1) : 0
      last = now
      time = (time + dt) % card.duration
      card.render(time, false)
      frame = requestAnimationFrame(tick)
    }

    const update = () => {
      if (still.matches) {
        if (frame) {
          cancelAnimationFrame(frame)
          frame = 0
        }
        card.render(STILL_TIME, true)
        return
      }
      const play = seen && !held && !document.hidden
      if (play && !frame) {
        last = 0
        frame = requestAnimationFrame(tick)
      } else if (!play && frame) {
        cancelAnimationFrame(frame)
        frame = 0
      }
    }

    renderCurrent()

    if ('ResizeObserver' in window) {
      new ResizeObserver(() => {
        card.measure()
        renderCurrent()
      }).observe(root.parentElement ?? root)
    }

    new IntersectionObserver(
      (entries) => {
        seen = entries.some((e) => e.isIntersecting)
        update()
      },
      { threshold: 0.15 },
    ).observe(root.parentElement ?? root)

    document.addEventListener('visibilitychange', update)
    still.addEventListener('change', update)

    const debugParam = new URLSearchParams(location.search).get('tidy-debug')
    if (debugParam !== null) {
      const seek = (t: number) => {
        held = true
        update()
        time = t
        card.render(t, false)
        return card.duration
      }
      Object.assign(window, {
        tidySeek: seek,
        tidyPlay: () => {
          held = false
          update()
        },
      })
      const initial = Number(debugParam)
      if (debugParam !== '' && Number.isFinite(initial)) seek(initial)
    }
  })
}
