import { useEffect, useRef } from 'react'
import painting from './gift-winter.webp'

// The 4 × 4 sheet is read left to right. Hold each drawing until the next
// exposure, but move the paws continuously in the painting's coordinates.
const end = 9640
const poses = [
  [0, 0],
  [820, 2],
  [960, 0],
  [1680, 1],
  [2420, 0],
  [2770, 3],
  [3100, 8],
  [3340, 7],
  [3430, 4],
  [3540, 5],
  [3640, 6],
  [3740, 7],
  [3830, 4],
  [3940, 5],
  [4040, 8],
  [4190, 9],
  [4380, 10],
  [4620, 11],
  [4840, 12],
  [5020, 13],
  [5490, 14],
  [6010, 0],
  [6510, 15],
  [7270, 0],
  [7630, 3],
  [7790, 8],
  [8000, 9],
  [8280, 10],
  [8510, 5],
  [8600, 6],
  [8700, 7],
  [8800, 4],
  [8910, 5],
  [9010, 6],
  [9120, 14],
  [9430, 3],
  [end, 0],
] as const

// time, x, ground level, height above ground, perspective scale
const path = [
  [0, 1160, 248, 0, 1],
  [3300, 1160, 248, 0, 1],
  [3460, 1115, 269, 18, 1],
  [3570, 1070, 290, 0, 1],
  [3860, 954, 344, 20, 1],
  [4040, 898, 368, 0, 1],
  [4190, 898, 368, 0, 1],
  [4300, 876, 395, 106, 0.99],
  [4400, 856, 440, 170, 0.96],
  [4510, 834, 504, 187, 0.92],
  [4620, 806, 600, 168, 0.88],
  [4730, 778, 687, 112, 0.85],
  // Keep the paws and shadow planted until the return jump.
  [4840, 750, 762, 0, 0.82],
  [8000, 750, 762, 0, 0.82],
  [8110, 802, 678, 127, 0.86],
  [8220, 845, 555, 169, 0.9],
  [8330, 888, 430, 149, 0.94],
  [8440, 931, 353, 88, 0.97],
  [8550, 974, 334, 0, 1],
  [8810, 1070, 289, 22, 1],
  [9090, 1160, 248, 0, 1],
  [end, 1160, 248, 0, 1],
] as const

function position(x: number, y: number, scale: number) {
  return `translate(${(x / 1391) * 100}%, ${(y / 1131) * 100}%) scale(${scale})`
}

// Align the front paws with the seated pose. Apply corrections only when
// the drawing changes so the fox stays planted as it raises its head.
function poseTransform(frame: number, facingRight: boolean) {
  const x = frame === 12 ? -2 : frame === 13 ? -4 : frame === 14 ? 4 : 0
  const y = frame >= 4 && frame <= 7 ? 7 : frame >= 8 && frame < 15 ? 4 : 0
  return `scaleX(${facingRight ? -1 : 1}) translate(${x}%, ${y}%)`
}

// Extend only the seated holds. The run, jump, landing and star keep their
// original timing, and both pauses are sampled again on every round trip.
function roundTrip() {
  const rest = () => 3000 + Math.random() * 4000
  const hill = rest() - 2770
  const screen = rest() - (7630 - 6010)
  const duration = end + hill + screen
  const at = (time: number) =>
    (time + (time >= 2770 ? hill : 0) + (time >= 7630 ? screen : 0)) / duration
  return { duration, at }
}

function Fox() {
  const track = useRef<HTMLDivElement>(null)
  const sprite = useRef<HTMLDivElement>(null)
  const shadow = useRef<HTMLDivElement>(null)
  const star = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const motion = window.matchMedia('(prefers-reduced-motion: no-preference)')
    let animations: Animation[] = []

    function play() {
      if (!motion.matches || !track.current || !sprite.current || !shadow.current || !star.current)
        return
      const { duration, at } = roundTrip()
      animations = [
        // The fox looks up from the present to the star.
        star.current.animate(
          [
            { offset: at(5300), opacity: 0, transform: 'scale(0.55)' },
            { offset: at(5900), opacity: 1, transform: 'scale(1.15)' },
            { offset: at(6300), opacity: 0.55, transform: 'scale(0.9)' },
            { offset: at(6600), opacity: 0.8, transform: 'scale(1)' },
            { offset: at(7500), opacity: 0, transform: 'scale(0.55)' },
          ],
          duration,
        ),
        track.current.animate(
          path.map(([time, x, y, height, scale]) => ({
            offset: at(time),
            transform: position(x, y - height, scale),
          })),
          duration,
        ),
        shadow.current.animate(
          path.map(([time, x, y, height, scale]) => ({
            offset: at(time),
            transform: position(x, y, scale),
            opacity: Math.max(0, 1 - height / 85),
          })),
          duration,
        ),
        sprite.current.animate(
          poses.map(([time, frame]) => ({
            offset: at(time),
            easing: 'steps(1, end)',
            backgroundPosition: `${((frame % 4) * 100) / 3}% ${(Math.floor(frame / 4) * 100) / 3}%`,
            transform: poseTransform(frame, time >= 7790 && time < 9430),
          })),
          duration,
        ),
      ]
      animations[0]?.addEventListener('finish', play, { once: true })
    }

    function stop() {
      for (const animation of animations) {
        animation.removeEventListener('finish', play)
        animation.cancel()
      }
      animations = []
    }

    function sync() {
      stop()
      play()
    }

    play()
    motion.addEventListener('change', sync)
    return () => {
      motion.removeEventListener('change', sync)
      stop()
    }
  }, [])

  const [, x, y, , scale] = path[0]
  const rest = { transform: position(x, y, scale) }
  return (
    <>
      <div className="gift-star" ref={star} />
      <div className="gift-shadow" ref={shadow} style={rest} />
      <div className="gift-track" ref={track} style={rest}>
        <div className="gift-fox" ref={sprite} />
      </div>
    </>
  )
}

export function GiftWinter() {
  return (
    <div aria-hidden className="gift-winter">
      <img src={painting} alt="" width="1391" height="1131" draggable={false} />
      <Fox />
    </div>
  )
}
