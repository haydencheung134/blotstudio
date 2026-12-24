import sharp from 'sharp'

// §10.4.1/§0.2 — SVGs are commonly authored small (icon-sized) but need to hold up at
// printed-figure scale, so a flat 1:1 rasterization would often be too low-resolution.
// [design decision, spec.md] — the exact scale/cap numbers are a reasonable starting point, not
// load-bearing; adjust if real SVGs in testing look wrong.
const SVG_RASTER_SCALE = 4
const SVG_RASTER_MAX_DIMENSION = 4000

// Confirmed working in this project's actual installed sharp build (0.33.5, bundled libvips +
// librsvg) via a direct scratch test before writing this — sharp(svgBuffer).metadata() correctly
// reports the SVG's own intrinsic width/height, and rendering through .resize()+.png() produces a
// correctly-sized, correctly-colored raster, not a blank/corrupt image.
//
// Rasterizes to max(4x the SVG's own declared intrinsic width/height), capped at 4000px on the
// longest side. `density` is set proportionally to the scale factor so librsvg rasterizes AT the
// target resolution directly (sharp effectively "renders scanned-in", not "rasterize small then
// upscale a bitmap") — sharper output than relying on resize() alone to stretch a low-density
// initial rasterization.
export async function rasterizeSvgToPng(svgBuffer: Buffer): Promise<Buffer> {
  const meta = await sharp(svgBuffer).metadata()
  const intrinsicWidth = meta.width ?? 300 // defensive fallback — an SVG with no declared width/height at all is unusual but not invalid
  const intrinsicHeight = meta.height ?? 150

  let targetWidth = intrinsicWidth * SVG_RASTER_SCALE
  let targetHeight = intrinsicHeight * SVG_RASTER_SCALE
  const longestEdge = Math.max(targetWidth, targetHeight)
  if (longestEdge > SVG_RASTER_MAX_DIMENSION) {
    const capScale = SVG_RASTER_MAX_DIMENSION / longestEdge
    targetWidth = Math.max(1, Math.round(targetWidth * capScale))
    targetHeight = Math.max(1, Math.round(targetHeight * capScale))
  }

  return sharp(svgBuffer, { density: 72 * SVG_RASTER_SCALE }).resize(targetWidth, targetHeight).png().toBuffer()
}
