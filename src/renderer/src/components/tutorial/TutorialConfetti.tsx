// Prompt 224 (spec Rev 302 TU-61) - a short celebration when a tour is finished: about 60 small pieces in the theme's accent colours rise from the tutorial card's top
// edge and fall back, in 1.2 s (DEFAULT), then the burst is gone. The burst is drawn in a box ABOVE the card that clips at the card's top edge, so no piece is ever drawn
// over the card or its buttons; it never takes the pointer. With reduced motion there is no burst (the card gives a short scale pulse instead, TutorialOverlay.css).
import { useEffect, useMemo, useState } from 'react'
import { motionReduced } from '../../state/motion'

export const CONFETTI_MS = 1200
export const CONFETTI_PIECES = 60
const RISE_BOX_PX = 240 // the height above the card the pieces fly in
const COLOURS = [
  'var(--bs-accent)',
  'color-mix(in srgb, var(--bs-accent) 55%, white)',
  'color-mix(in srgb, var(--bs-accent) 70%, black)',
  'var(--bs-accent-text)'
]

// MOT-3 (Prompt 276): follows Settings > Appearance > Motion (Reduced, Off, or Follow Windows with Windows' animations off: no confetti)
export function prefersReducedMotion(): boolean {
  return motionReduced()
}

interface Piece {
  x: number
  dx: number
  rise: number
  rot: number
  delay: number
  colour: string
  wide: boolean
}

// a fixed spread (a small hash per piece, no Math.random: the same burst every time, and pure for the renderer)
function spread(i: number, k: number): number {
  const v = Math.sin((i + 1) * 12.9898 + (k + 1) * 78.233) * 43758.5453
  return v - Math.floor(v)
}
export function confettiPieces(): Piece[] {
  return Array.from({ length: CONFETTI_PIECES }, (_, i) => ({
    x: 0.1 + 0.8 * spread(i, 0),
    dx: (spread(i, 1) - 0.5) * 220,
    rise: 90 + spread(i, 2) * (RISE_BOX_PX - 110),
    rot: (spread(i, 3) - 0.5) * 720,
    delay: spread(i, 4) * 150,
    colour: COLOURS[i % COLOURS.length],
    wide: i % 3 === 0
  }))
}

export function TutorialConfetti({ card }: { card: { left: number; top: number; width: number } }): JSX.Element | null {
  const [alive, setAlive] = useState(true)
  const reduced = useMemo(() => prefersReducedMotion(), [])
  const pieces = useMemo<Piece[]>(() => confettiPieces(), [])
  useEffect(() => {
    const timer = window.setTimeout(() => setAlive(false), CONFETTI_MS)
    return () => window.clearTimeout(timer)
  }, [])
  if (!alive || reduced) return null
  const top = Math.max(0, card.top - RISE_BOX_PX)
  const height = Math.max(0, card.top - top)
  return (
    <div className="bs-tutorial-confetti" data-testid="tutorial-confetti" aria-hidden="true" style={{ left: card.left, top, width: card.width, height }}>
      {pieces.map((p, i) => (
        <span
          key={i}
          className={`bs-tutorial-confetti-piece${p.wide ? ' bs-tutorial-confetti-piece--wide' : ''}`}
          style={
            {
              left: `${p.x * 100}%`,
              background: p.colour,
              animationDelay: `${p.delay}ms`,
              animationDuration: `${CONFETTI_MS - p.delay}ms`,
              '--bs-confetti-dx': `${p.dx}px`,
              '--bs-confetti-rise': `${Math.min(p.rise, height)}px`,
              '--bs-confetti-rot': `${p.rot}deg`
            } as React.CSSProperties
          }
        />
      ))}
    </div>
  )
}
