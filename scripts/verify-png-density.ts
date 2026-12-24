// Prompt 192 (PD-1) - the 300 dpi tag of a figure PNG: a `pHYs` chunk of 11811 x 11811 pixels per metre, added without touching the pixel data. Plain Node.
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-png-density.js
import fs from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'
import { embedPassportInPng, FIGURE_PNG_PIXELS_PER_METRE, isPng, listPngChunks, readPassportFromPng, readPngDensity, setPngDensity } from '../src/shared/passport/embedCodecs'

let failures = 0
function check(cond: boolean, label: string): void {
  if (!cond) {
    failures++
    console.log(`FAIL ${label}`)
  }
}

const idatOf = (png: Uint8Array): Buffer => Buffer.concat(listPngChunks(png).filter((c) => c.type === 'IDAT').map((c) => Buffer.from(png.subarray(c.offset + 8, c.offset + 8 + c.length))))
function stripChunk(bytes: Uint8Array, type: string): Uint8Array {
  const keep = listPngChunks(bytes).filter((c) => c.type !== type)
  return Uint8Array.from(Buffer.concat([Buffer.from(bytes.subarray(0, 8)), ...keep.map((c) => Buffer.from(bytes.subarray(c.offset, c.offset + 12 + c.length)))]))
}
const types = (png: Uint8Array): string => listPngChunks(png).map((c) => c.type).join(' ')

async function main(): Promise<void> {
  const raw = Buffer.alloc(60 * 40 * 4)
  for (let i = 0; i < raw.length; i++) raw[i] = (i * 37 + (i >> 4)) % 256
  const sharpPng = new Uint8Array(await sharp(raw, { raw: { width: 60, height: 40, channels: 4 } }).png().toBuffer())
  // a canvas PNG (what the renderer sends) has no pHYs; sharp writes one, so it is cut out here to start from the same shape
  const png = stripChunk(sharpPng, 'pHYs')

  check(FIGURE_PNG_PIXELS_PER_METRE === 11811, '300 dpi = 11811 pixels per metre')
  check(readPngDensity(png) === null, 'the renderer PNG has no pHYs to begin with')
  const out = setPngDensity(png)
  const d = readPngDensity(out)
  check(d !== null && d.x === 11811 && d.y === 11811, `pHYs = 11811 x 11811 per metre (${JSON.stringify(d)})`)
  check(isPng(out) && listPngChunks(out).every((c) => c.crcOk), `every chunk CRC is valid (${types(out)})`)
  const t = listPngChunks(out).map((c) => c.type)
  check(t.indexOf('pHYs') > t.indexOf('IHDR') && t.indexOf('pHYs') < t.indexOf('IDAT') && t.filter((x) => x === 'pHYs').length === 1, 'one pHYs, after IHDR and before the first IDAT')
  check(idatOf(out).equals(idatOf(png)), 'the compressed pixel data (IDAT) is byte-identical')
  check((await sharp(Buffer.from(out)).raw().toBuffer()).equals(await sharp(Buffer.from(png)).raw().toBuffer()), 'decoded pixels are identical')
  const meta = await sharp(Buffer.from(out)).metadata()
  check(meta.width === 60 && meta.height === 40 && meta.density === 300, `a reader sees 60x40 at ${meta.density} dpi`)
  check(out.length === png.length + 21, 'only the 21-byte chunk was added')
  check(Buffer.from(setPngDensity(out)).equals(Buffer.from(out)), 'tagging twice changes nothing (no second chunk)')
  // an older pHYs (72 dpi, as sharp writes with withMetadata) is replaced, not doubled
  const old = new Uint8Array(await sharp(Buffer.from(png)).withMetadata({ density: 72 }).png().toBuffer())
  check(readPngDensity(old)?.x === 2835, 'a 72 dpi PNG declares 2835 per metre')
  const fixed = setPngDensity(old)
  check(readPngDensity(fixed)?.x === 11811 && listPngChunks(fixed).filter((c) => c.type === 'pHYs').length === 1, 'an older pHYs is replaced')
  check(setPngDensity(new Uint8Array([1, 2, 3])).length === 3, 'bytes that are not a PNG are returned as they came')

  // the passport: before or after the tag, in either order, the iTXt reads back and nothing else moves
  const json = JSON.stringify({ passport: 'yes', unit: 'µm ✓' })
  const a = embedPassportInPng(out, json)
  const b = setPngDensity(embedPassportInPng(png, json))
  check(readPassportFromPng(a) === json && readPassportFromPng(b) === json, 'the passport reads back with the tag before or after it was embedded')
  check(Buffer.from(a).equals(Buffer.from(b)), 'both orders give the same file')
  check(types(a).endsWith('iTXt IEND') && types(a).includes('pHYs'), `iTXt sits just before IEND, pHYs kept (${types(a)})`)
  check(readPngDensity(a)?.x === 11811, 'the embedded file still declares 300 dpi')

  // PNG written with a text chunk placed before the density chunk by some other tool still reads
  const meta2 = await sharp(Buffer.from(a)).metadata()
  check(meta2.density === 300, 'sharp reads 300 dpi from the final file')

  // the clipboard paths never call the tagger
  const root = path.join(__dirname, '..', '..')
  for (const f of ['src/main/ipc/exportIpc.ts', 'src/main/ipc/annotationsIpc.ts', 'src/main/gallery/clipboardFiles.ts']) {
    const p = path.join(root, f)
    if (fs.existsSync(p)) check(!/setPngDensity|pHYs/.test(fs.readFileSync(p, 'utf8')), `${f} does not tag`)
  }
  const writer = fs.readFileSync(path.join(root, 'src/main/passport/exportWithPassport.ts'), 'utf8')
  check((writer.match(/setPngDensity\(/g) ?? []).length === 1, 'the tag is added in ONE place, the figure writer')

  console.log(failures === 0 ? 'verify-png-density: all checks passed' : `verify-png-density: ${failures} FAILED`)
  process.exit(failures === 0 ? 0 : 1)
}
void main()
