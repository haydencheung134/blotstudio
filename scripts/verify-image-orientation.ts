// §8.7.1 (rev 174) regression checks for image orientation: pure algebra + geometry, and the
// sharp decode step against an asymmetric test image. Plain node, no DB / Electron.
import sharp from 'sharp'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ensureRenditionPath } from '../src/main/import/generateRenditions'
import { readRawWindow } from '../src/main/export/rasterizeCrop'
import { applyOrientation } from '../src/main/export/orientImage'
import {
  ORIENTATION_OPS,
  applyOrientationOp,
  decodeOrientation,
  encodeOrientation,
  inverseOrientationOp,
  orientGrid,
  opsToReset,
  orientedRectToSource,
  orientedSize,
  sizeAfterOp,
  transformFrame,
  transformGeometry,
  transformPoint,
  transformVector,
  type OrientationOp
} from '../src/shared/imageOrientation'
import { deriveInitialFrame } from '../src/shared/figureCellFrame'
import type { AnnotationGeometry, AnnotationTool } from '../src/shared/annotationTypes'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
function near(a: number, b: number, message: string): void {
  assert(Math.abs(a - b) < 1e-6, `${message} (got ${a}, expected ${b})`)
}
function firstChannel(data: Buffer, channels: number): number[] {
  const out: number[] = []
  for (let i = 0; i < data.length; i += channels) out.push(data[i])
  return out
}
function roundTo(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value, (_k, v) => (typeof v === 'number' ? Math.round(v * 1e6) / 1e6 + 0 : v)))
}

// --- 1. algebra ---------------------------------------------------------------------------
for (let o = 0; o < 8; o++) {
  assert(encodeOrientation(decodeOrientation(o)) === o, `encode/decode ${o}`)
  let cw = o
  for (let i = 0; i < 4; i++) cw = applyOrientationOp(cw, 'rotateCW')
  assert(cw === o, `CW x4 identity from ${o}`)
  for (const op of ORIENTATION_OPS) {
    assert(applyOrientationOp(applyOrientationOp(o, op), inverseOrientationOp(op)) === o, `${op} inverse from ${o}`)
  }
  assert(applyOrientationOp(applyOrientationOp(o, 'flipH'), 'flipH') === o, `flipH involutive from ${o}`)
  assert(applyOrientationOp(applyOrientationOp(o, 'flipV'), 'flipV') === o, `flipV involutive from ${o}`)
}

// The algebra must agree with the pixel definition: applying op to the ORIENTED grid equals
// orienting the source with the new code.
const source = [
  [1, 2, 3],
  [4, 5, 6]
]
function applyOpToGrid(grid: number[][], op: OrientationOp): number[][] {
  const h = grid.length
  const w = grid[0].length
  if (op === 'flipH') return grid.map((r) => [...r].reverse())
  if (op === 'flipV') return [...grid].reverse().map((r) => [...r])
  const next: number[][] = Array.from({ length: w }, () => new Array<number>(h))
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (op === 'rotateCW') next[x][h - 1 - y] = grid[y][x]
      else next[w - 1 - x][y] = grid[y][x]
    }
  return next
}
for (let o = 0; o < 8; o++)
  for (const op of ORIENTATION_OPS)
    assert(
      JSON.stringify(orientGrid(source, applyOrientationOp(o, op))) === JSON.stringify(applyOpToGrid(orientGrid(source, o), op)),
      `algebra matches pixels: orientation ${o}, ${op}`
    )

// reset sequences really do return every orientation to 0
for (let o = 0; o < 8; o++) {
  let cur = o
  for (const op of opsToReset(o)) cur = applyOrientationOp(cur, op)
  assert(cur === 0, `opsToReset(${o}) reaches 0`)
}

// --- 2. point / vector transforms agree with the pixel grid -------------------------------
for (const op of ORIENTATION_OPS) {
  const moved = applyOpToGrid(source, op)
  const h = source.length
  const w = source[0].length
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const p = transformPoint(op, w, h, { x: x + 0.5, y: y + 0.5 })
      assert(moved[Math.floor(p.y)][Math.floor(p.x)] === source[y][x], `${op}: pixel (${x},${y}) lands where the grid says`)
    }
  const size = sizeAfterOp(w, h, op)
  assert(size.width === moved[0].length && size.height === moved.length, `${op}: size`)
  const a = transformPoint(op, w, h, { x: 1, y: 1 })
  const b = transformPoint(op, w, h, { x: 2.5, y: 1.75 })
  const v = transformVector(op, { x: 1.5, y: 0.75 })
  near(b.x - a.x, v.x, `${op} vector x`)
  near(b.y - a.y, v.y, `${op} vector y`)
}

// --- 3. geometry: round trip + mirror semantics -------------------------------------------
const W = 200
const H = 120
const geometries: Array<[AnnotationTool, AnnotationGeometry]> = [
  ['rectangle', { x: 20, y: 30, width: 50, height: 20, rotationDeg: 25 }],
  ['rectangle', { x: 100, y: 10, width: 40, height: 60, rotationDeg: -140 }],
  ['lineCrop', { leftPoint: { x: 20, y: 40 }, rightPoint: { x: 90, y: 55 }, halfWidth: 8 }],
  ['twoLineRect', { leftPoint: { x: 150, y: 100 }, rightPoint: { x: 110, y: 30 }, halfWidth: 6 }]
]
for (const [tool, g] of geometries) {
  for (const op of ORIENTATION_OPS) {
    const after = sizeAfterOp(W, H, op)
    const back = transformGeometry(tool, transformGeometry(tool, g, op, W, H), inverseOrientationOp(op), after.width, after.height)
    assert(JSON.stringify(roundTo(back)) === JSON.stringify(roundTo(g)), `${tool} ${op} round trip`)
    // The frame derived from the transformed geometry must equal the transformed frame: the
    // crop is still the same patch (rotation) or its true mirror (flip).
    const fromGeometry = deriveInitialFrame(tool, transformGeometry(tool, g, op, W, H))
    const transformed = transformFrame(deriveInitialFrame(tool, g), op, W, H)
    near(fromGeometry.leftEdgeCenter.x, transformed.leftEdgeCenter.x, `${tool} ${op} frame left x`)
    near(fromGeometry.leftEdgeCenter.y, transformed.leftEdgeCenter.y, `${tool} ${op} frame left y`)
    near(fromGeometry.rightEdgeCenter.x, transformed.rightEdgeCenter.x, `${tool} ${op} frame right x`)
    near(fromGeometry.rightEdgeCenter.y, transformed.rightEdgeCenter.y, `${tool} ${op} frame right y`)
  }
  if (tool === 'rectangle') {
    const r = transformGeometry(tool, g, 'rotateCW', W, H) as { rotationDeg: number }
    assert(r.rotationDeg > -180 && r.rotationDeg <= 180, 'rotationDeg normalised to (-180, 180]')
  }
}

// Frame contract (rev 174): rotation = plain point map; flipV = plain point map; flipH swaps roles.
{
  const frame = { leftEdgeCenter: { x: 10, y: 20 }, rightEdgeCenter: { x: 60, y: 30 } }
  const cw = transformFrame(frame, 'rotateCW', W, H)
  assert(cw.leftEdgeCenter.x === H - 20 && cw.leftEdgeCenter.y === 10, 'rotateCW frame left')
  const fh = transformFrame(frame, 'flipH', W, H)
  assert(fh.leftEdgeCenter.x === W - 60 && fh.rightEdgeCenter.x === W - 10, 'flipH swaps frame point roles')
  const fv = transformFrame(frame, 'flipV', W, H)
  assert(fv.leftEdgeCenter.y === H - 20 && fv.leftEdgeCenter.x === 10, 'flipV does not swap')
}

// --- 4. decode step: sharp against an asymmetric image, all 8 orientations -----------------
async function main(): Promise<void> {
  const data = Buffer.from([10, 20, 30, 40, 50, 60])
  for (let o = 0; o < 8; o++) {
    const raw = await applyOrientation(sharp(data, { raw: { width: 3, height: 2, channels: 1 } }), o)
      .raw()
      .toBuffer({ resolveWithObject: true })
    const expected = orientGrid(
      [
        [10, 20, 30],
        [40, 50, 60]
      ],
      o
    )
    const size = orientedSize(3, 2, o)
    assert(raw.info.width === size.width && raw.info.height === size.height, `sharp size for orientation ${o}`)
    assert(
      JSON.stringify(firstChannel(raw.data, raw.info.channels)) === JSON.stringify(expected.flat()),
      `sharp pixels for orientation ${o}: got ${firstChannel(raw.data, raw.info.channels)} expected ${expected.flat()}`
    )
  }
  // Windowed read: oriented rect -> source rect, extract from stored pixels, then orient the
  // window == the same window cut out of the fully oriented image.
  const big = Buffer.alloc(8 * 6)
  for (let i = 0; i < big.length; i++) big[i] = i
  const grid = Array.from({ length: 6 }, (_, y) => Array.from({ length: 8 }, (_, x) => y * 8 + x))
  for (let o = 0; o < 8; o++) {
    const oriented = orientGrid(grid, o)
    const rect = { left: 1, top: 2, width: 3, height: 2 }
    const src = orientedRectToSource(o, 8, 6, rect)
    const windowed = await applyOrientation(sharp(big, { raw: { width: 8, height: 6, channels: 1 } }).extract(src), o)
      .raw()
      .toBuffer({ resolveWithObject: true })
    const window = firstChannel(windowed.data, windowed.info.channels)
    const expected = oriented.slice(rect.top, rect.top + rect.height).flatMap((row) => row.slice(rect.left, rect.left + rect.width))
    assert(JSON.stringify(window) === JSON.stringify(expected), `windowed read, orientation ${o}`)
  }
  // Renditions + the main-process rasteriser read path, end to end on real files. A 6x4 image whose
  // pixels are well-separated levels (survive JPEG) so the position of each level is checkable.
  const root = mkdtempSync(join(tmpdir(), 'bs-orient-rend-'))
  try {
    mkdirSync(join(root, 'assets', 'originals'), { recursive: true })
    const levels = Array.from({ length: 4 }, (_, y) => Array.from({ length: 6 }, (_, x) => ((y * 6 + x) % 8) * 30 + 10))
    const flat = Buffer.from(levels.flat())
    const originalPath = join(root, 'assets', 'originals', 'img1.png')
    writeFileSync(originalPath, await sharp(flat, { raw: { width: 6, height: 4, channels: 1 } }).png().toBuffer())
    for (const o of [0, 1, 3, 4, 5, 6, 7]) {
      const expected = orientGrid(levels, o)
      const renditionPath = await ensureRenditionPath(root, 'img1', originalPath, 'display', o)
      if (o === 0) continue // o = 0 is the import-time file (not generated here)
      const out = await sharp(renditionPath).raw().toBuffer({ resolveWithObject: true })
      assert(out.info.width === expected[0].length && out.info.height === expected.length, `rendition size, orientation ${o}`)
      const got = firstChannel(out.data, out.info.channels)
      const max = Math.max(...got.map((v, i) => Math.abs(v - expected.flat()[i])))
      assert(max < 25, `rendition pixels, orientation ${o} (max diff ${max})`)
    }
    // Rasteriser raw window, oriented space, native depth: equals the window of the oriented grid.
    for (const o of [0, 1, 2, 3, 4, 5, 6, 7]) {
      const expected = orientGrid(levels, o)
      const win = await readRawWindow(root, { id: 'img1', content_hash: 'legacy', orientation: o }, { minX: 1, maxX: 4, minY: 0, maxY: 2 }, new Map(), { preserveDepth: false })
      const want = expected.slice(win.top, win.top + win.height).flatMap((row) => row.slice(win.left, win.left + win.width))
      assert(JSON.stringify(firstChannel(Buffer.from(win.pixels), win.channels)) === JSON.stringify(want), `readRawWindow, orientation ${o}`)
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
  console.log('verify-image-orientation: all checks passed')
}
void main().catch((err) => {
  console.error(err)
  process.exit(1)
})
