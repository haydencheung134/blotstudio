import sharp from 'sharp'
import { decodeOrientation } from '../../shared/imageOrientation'

// §8.7.1 — the ONE shared decode-time orientation step. Mirror horizontally first, then rotate
// clockwise by quarterTurns x 90 degrees.
//
// Order inside ONE sharp pipeline is fixed by sharp, not by call order. The planning note assumed
// rotate() runs before flip()/flop(); the installed sharp (0.33.x) was measured to do the
// opposite — flop() first, then rotate() — which is exactly mirror-then-rotate-clockwise, so
// `.flop().rotate(q * 90)` is correct as written. scripts/verify-image-orientation.ts decodes an
// asymmetric image under all eight orientations (and a windowed read), so a sharp upgrade that
// changes the order fails that check instead of silently corrupting pixels.
export function applyOrientation(image: sharp.Sharp, orientation: number): sharp.Sharp {
  const { mirror, quarterTurns } = decodeOrientation(orientation)
  let pipeline = image
  if (mirror === 1) pipeline = pipeline.flop()
  if (quarterTurns !== 0) pipeline = pipeline.rotate(quarterTurns * 90)
  return pipeline
}
