// Prompt 299 - a small valid Open Blot package BY THE CONTRACT (spec Rev 337 OB-2..OB-5, OB-S4), made without the app (P297 writes the real writer in parallel), and its tampered
// variants, for verify-openblot-crypto / verify-openblot-viewer / verify-visual-openblot-viewer and the verifier page. Plain Node: PNG / TIFF are written here (zlib), the zip with yazl,
// the signature with Node's crypto (Ed25519 from a fixed seed, so the fingerprint is stable).
//   source: a synthetic 16-bit scan 240 x 140 with two rows of four bands, background with noise; one band (lane 3, row 1) clipped flat at 48,213 (a plateau, no stated maximum).
//   panel p1: an upright crop 180 x 50 (no resampling), display 1000..46000 gamma 1; quantification: two signal regions (one rotated) and one background.
//   panel p2: a crop rotated 8 degrees, 160 x 36, bilinear, display 1000..50000 gamma 1.4 inverted.
// The panel pictures are computed here on their own (integer extraction for p1, a separate bilinear for p2), not with the viewer's rebuild.js.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { ZipFile } from 'yazl'
import { pointInPolygon, polygonCornersFor } from '../../src/shared/cropGeometry'
import type { RectangleGeometry } from '../../src/shared/annotationTypes'

// ---------------------------------------------------------------- JCS (RFC 8785), the TS twin of openblotCheck.js jcs (the crypto test compares them)
export function jcsTs(value: unknown): string {
  if (value === null) return 'null'
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('JCS: a number must be finite')
    return Object.is(value, -0) ? '0' : String(value)
  }
  if (typeof value === 'string') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map((v) => jcsTs(v === undefined ? null : v)).join(',')}]`
  if (typeof value === 'object') {
    const o = value as Record<string, unknown>
    const keys = Object.keys(o).filter((k) => o[k] !== undefined).sort()
    return `{${keys.map((k) => `${JSON.stringify(k)}:${jcsTs(o[k])}`).join(',')}}`
  }
  throw new Error(`JCS: cannot write a ${typeof value}`)
}

// ---------------------------------------------------------------- PNG (8-bit RGB) and TIFF (16-bit grey, uncompressed)
const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()
function crc32(buf: Buffer): number {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 255] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
export function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const td = Buffer.concat([Buffer.from(type, 'latin1'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(td))
  return Buffer.concat([len, td, crc])
}
export function iTxtChunk(keyword: string, text: string): Buffer {
  return pngChunk('iTXt', Buffer.concat([Buffer.from(keyword, 'latin1'), Buffer.from([0, 0, 0, 0, 0]), Buffer.from(text, 'utf8')]))
}
// rgba: width * height * 4 (alpha dropped); extra chunks go right before IEND
export function encodePng(width: number, height: number, rgba: Uint8Array, extra: Buffer[] = []): Buffer {
  const raw = Buffer.alloc((width * 3 + 1) * height)
  for (let y = 0; y < height; y++) {
    raw[y * (width * 3 + 1)] = 0
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4
      const d = y * (width * 3 + 1) + 1 + x * 3
      raw[d] = rgba[o]; raw[d + 1] = rgba[o + 1]; raw[d + 2] = rgba[o + 2]
    }
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), pngChunk('IHDR', ihdr), pngChunk('IDAT', zlib.deflateSync(raw)), ...extra, pngChunk('IEND', Buffer.alloc(0))])
}
function encodeTiff16(width: number, height: number, data: Uint16Array): Buffer {
  const entries: Array<[number, number, number, number]> = [
    [256, 3, 1, width], [257, 3, 1, height], [258, 3, 1, 16], [259, 3, 1, 1], [262, 3, 1, 1], [273, 4, 1, 0], [277, 3, 1, 1], [278, 3, 1, height], [279, 4, 1, width * height * 2]
  ]
  const ifdSize = 2 + entries.length * 12 + 4
  const dataAt = 8 + ifdSize
  const buf = Buffer.alloc(dataAt + width * height * 2)
  buf.write('II', 0, 'latin1')
  buf.writeUInt16LE(42, 2)
  buf.writeUInt32LE(8, 4)
  buf.writeUInt16LE(entries.length, 8)
  entries.forEach(([tag, type, count, value], i) => {
    const o = 10 + i * 12
    buf.writeUInt16LE(tag, o); buf.writeUInt16LE(type, o + 2); buf.writeUInt32LE(count, o + 4)
    const v = tag === 273 ? dataAt : value
    if (type === 3) buf.writeUInt16LE(v, o + 8); else buf.writeUInt32LE(v, o + 8)
  })
  for (let i = 0; i < data.length; i++) buf.writeUInt16LE(data[i], dataAt + i * 2)
  return buf
}

// ---------------------------------------------------------------- the synthetic source
export const SOURCE_W = 240
export const SOURCE_H = 140
export const PLATEAU = 48213
function makeSource(): Uint16Array {
  const out = new Uint16Array(SOURCE_W * SOURCE_H)
  let seed = 12345
  const rnd = (): number => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff }
  const bands = [
    { x: 50, y: 50, a: 30000 }, { x: 100, y: 50, a: 22000 }, { x: 150, y: 50, a: 60000 }, { x: 200, y: 50, a: 12000 },
    { x: 50, y: 100, a: 18000 }, { x: 100, y: 100, a: 26000 }, { x: 150, y: 100, a: 34000 }, { x: 200, y: 100, a: 9000 }
  ]
  for (let y = 0; y < SOURCE_H; y++) {
    for (let x = 0; x < SOURCE_W; x++) {
      let v = 1200 + (rnd() - 0.5) * 300
      for (const b of bands) {
        const dx = (x + 0.5 - b.x) / 14
        const dy = (y + 0.5 - b.y) / 4
        v += b.a * Math.exp(-(dx * dx * dx * dx) - dy * dy)
      }
      out[y * SOURCE_W + x] = Math.round(Math.min(PLATEAU, Math.max(0, v)))
    }
  }
  return out
}

function transfer(x: number, min: number, max: number, gamma: number, inverted: boolean): number {
  let t = (x - min) / (max - min)
  t = Math.max(0, Math.min(1, t))
  if (gamma !== 1) t = Math.pow(t, 1 / gamma)
  if (inverted) t = 1 - t
  return Math.round(t * 255)
}
interface Display { min: number; max: number; gamma: number; inverted: boolean }
function greyRgba(values: ArrayLike<number>, n: number, d: Display): Uint8Array {
  const out = new Uint8Array(n * 4)
  for (let p = 0; p < n; p++) {
    const g = transfer(values[p], d.min, d.max, d.gamma, d.inverted)
    out[p * 4] = g; out[p * 4 + 1] = g; out[p * 4 + 2] = g; out[p * 4 + 3] = 255
  }
  return out
}
function bilinear(src: Uint16Array, w: number, h: number, x: number, y: number): number {
  const fx = x - 0.5
  const fy = y - 0.5
  const x0 = Math.floor(fx)
  const y0 = Math.floor(fy)
  const tx = fx - x0
  const ty = fy - y0
  const cl = (v: number, hi: number): number => Math.min(hi, Math.max(0, v))
  const at = (xx: number, yy: number): number => src[cl(yy, h - 1) * w + cl(xx, w - 1)]
  return (at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx) * (1 - ty) + (at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx) * ty
}
function rectCornersArr(g: RectangleGeometry): number[][] {
  return polygonCornersFor('rectangle', g).map((p) => [p.x, p.y])
}

export interface OpenBlotFixture {
  zipPath: string
  tamperedZipPath: string
  tamperedPath: string
  extraFileZipPath: string
  badStatementZipPath: string
  unsignedZipPath: string
  unknownFormatZipPath: string
  signedPngPath: string
  unsignedPngPath: string
  signedSvgPath: string
  sidecarFilePath: string
  sidecarSigPath: string
  files: Record<string, Buffer>
  tamperedFiles: Record<string, Buffer>
  unsignedFiles: Record<string, Buffer>
  signerName: string
  orcid: string
  fingerprint: string
  signedAt: string
  figureName: string
  panelLabels: string[]
}

const sha = (b: Buffer | string): string => crypto.createHash('sha256').update(b).digest('hex')
const PKCS8_ED25519 = Buffer.from('302e020100300506032b657004220420', 'hex')
function signerKey(): { key: crypto.KeyObject; publicKey: Buffer } {
  const key = crypto.createPrivateKey({ key: Buffer.concat([PKCS8_ED25519, crypto.createHash('sha256').update('openblot fixture key').digest()]), format: 'der', type: 'pkcs8' })
  const publicKey = Buffer.from((crypto.createPublicKey(key).export({ format: 'jwk' }) as { x: string }).x, 'base64url')
  return { key, publicKey }
}
export function fingerprintOf(publicKey: Buffer): string {
  return `SHA256:${(sha(publicKey).slice(0, 32).match(/.{4}/g) as string[]).join(' ')}`
}

export function zipFiles(files: Record<string, Buffer>, target: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const zip = new ZipFile()
    const out = fs.createWriteStream(target)
    out.on('close', () => resolve())
    out.on('error', reject)
    zip.outputStream.pipe(out)
    for (const p of Object.keys(files)) zip.addBuffer(files[p], p, { compress: !/\.png$/i.test(p), mtime: new Date(Date.UTC(2026, 11, 24)) })
    zip.end()
  })
}

const SIGNER = { name: 'Test Signer', orcid: '0000-0002-1825-0097' }
const SIGNED_AT = '2026-12-24T12:00:00.000Z'
export function signStatement(statement: Record<string, unknown>): Record<string, unknown> {
  const { key } = signerKey()
  return {
    format: 'openblot-signature',
    version: '1',
    algorithm: 'Ed25519',
    canonicalization: 'JCS (RFC 8785)',
    statement,
    signature: crypto.sign(null, Buffer.from(jcsTs(statement), 'utf8'), key).toString('base64url')
  }
}
function signerBlock(): Record<string, unknown> {
  const { publicKey } = signerKey()
  return { name: SIGNER.name, orcid: SIGNER.orcid, publicKey: publicKey.toString('base64url'), fingerprint: fingerprintOf(publicKey) }
}
function packageSignature(files: Record<string, Buffer>, packageId: string): Buffer {
  const listed = Object.keys(files).filter((p) => !p.startsWith('signature/')).sort().map((p) => ({ path: p, sizeBytes: files[p].length, sha256: sha(files[p]) }))
  const statement = { packageId, signedAt: SIGNED_AT, signer: signerBlock(), subject: { kind: 'openblot-package', openblotJsonSha256: sha(files['openblot.json']) }, files: listed }
  return Buffer.from(JSON.stringify(signStatement(statement), null, 2), 'utf8')
}

// ---------------------------------------------------------------- the package
export function buildOpenBlotFiles(): { files: Record<string, Buffer>; tamperedPanel: Buffer; figureRgba: { w: number; h: number; rgba: Uint8Array } } {
  const src = makeSource()
  const region = { x: 8, y: 6, width: 224, height: 128 }
  const reg = new Uint16Array(region.width * region.height)
  for (let y = 0; y < region.height; y++) for (let x = 0; x < region.width; x++) reg[y * region.width + x] = src[(y + region.y) * SOURCE_W + (x + region.x)]
  const regionBin = Buffer.from(reg.buffer.slice(0))

  // p1: upright, integer corners, exact extraction
  const d1: Display = { min: 1000, max: 46000, gamma: 1, inverted: false }
  const c1 = [[22, 24], [202, 24], [202, 74], [22, 74]]
  const w1 = 180
  const h1 = 50
  const s1 = new Uint16Array(w1 * h1)
  for (let y = 0; y < h1; y++) for (let x = 0; x < w1; x++) s1[y * w1 + x] = reg[(y + 24) * region.width + (x + 22)]
  const p1 = greyRgba(s1, w1 * h1, d1)

  // p2: rotated 8 degrees, bilinear at the output pixel centres
  const d2: Display = { min: 1000, max: 50000, gamma: 1.4, inverted: true }
  const g2: RectangleGeometry = { x: 112 - 80, y: 94 - 18, width: 160, height: 36, rotationDeg: 8 }
  const c2 = rectCornersArr(g2)
  const w2 = 160
  const h2 = 36
  const s2 = new Float64Array(w2 * h2)
  for (let v = 0; v < h2; v++) {
    for (let u = 0; u < w2; u++) {
      const fu = (u + 0.5) / w2
      const fv = (v + 0.5) / h2
      const x = c2[0][0] + fu * (c2[1][0] - c2[0][0]) + fv * (c2[3][0] - c2[0][0])
      const y = c2[0][1] + fu * (c2[1][1] - c2[0][1]) + fv * (c2[3][1] - c2[0][1])
      s2[v * w2 + u] = bilinear(reg, region.width, region.height, x, y)
    }
  }
  const p2 = greyRgba(s2, w2 * h2, d2)
  const p2Tampered = Uint8Array.from(p2)
  for (let y = 8; y < 20; y++) for (let x = 40; x < 90; x++) { const o = (y * w2 + x) * 4; p2Tampered[o] = p2Tampered[o + 1] = p2Tampered[o + 2] = 255 - p2Tampered[o] }

  // the figure: both panels on white
  const FW = 360
  const FH = 70
  const fig = new Uint8Array(FW * FH * 4).fill(255)
  const blit = (rgba: Uint8Array, w: number, h: number, ox: number, oy: number): void => {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 4; c++) fig[((y + oy) * FW + x + ox) * 4 + c] = rgba[(y * w + x) * 4 + c]
  }
  blit(p1, w1, h1, 5, 10)
  blit(p2, w2, h2, 192, 17)
  const preview = greyRgba(src, SOURCE_W * SOURCE_H, d1)

  // quantification of p1 (region pixels): the app's own corner and inclusion code (cropGeometry.ts) on the region samples
  const quantRegion = (entryNumber: number, role: 'signal' | 'background', g: RectangleGeometry): Record<string, unknown> => {
    const corners = polygonCornersFor('rectangle', g)
    let sum = 0
    let count = 0
    for (let y = 0; y < region.height; y++) for (let x = 0; x < region.width; x++) if (pointInPolygon({ x: x + 0.5, y: y + 0.5 }, corners)) { sum += reg[y * region.width + x]; count++ }
    return { entryNumber, role, tool: 'rectangle', geometry: g, pixelCount: count, rawIntegratedDensity: sum, meanPerPixel: sum / count }
  }
  const qs1 = quantRegion(1, 'signal', { x: 30, y: 36, width: 26, height: 14, rotationDeg: 0 })
  const qs2 = quantRegion(2, 'signal', { x: 80, y: 36, width: 26, height: 14, rotationDeg: 5 })
  const qbg = quantRegion(1, 'background', { x: 30, y: 60, width: 26, height: 8, rotationDeg: 0 })
  const bgMean = qbg.meanPerPixel as number
  const corrected = (q: Record<string, unknown>): number => (q.rawIntegratedDensity as number) - bgMean * (q.pixelCount as number)
  const quant = {
    regions: [qs1, qs2, qbg],
    results: [
      { entryNumber: 1, entryName: 'Lane 1', protein: 'GAPDH', backgroundCorrected: corrected(qs1), normalised: 1, control: true },
      { entryNumber: 2, entryName: 'Lane 2', protein: 'GAPDH', backgroundCorrected: corrected(qs2), normalised: corrected(qs2) / corrected(qs1), control: false }
    ],
    rules: {
      inclusion: 'A pixel is inside a region when its centre (x + 0.5, y + 0.5) is inside the region\'s corner polygon (even-odd rule), in region pixels.',
      background: 'Background-corrected = raw integrated density - background mean per pixel x pixel count (one background region per image).'
    }
  }

  const formula = 'out = round(255 * (inverted ? 1 - t : t)), t = clamp((v - min) / (max - min), 0, 1) ^ (1 / gamma); non-finite v -> 0'
  const recipe = (corners: number[][], angleDeg: number, w: number, h: number, d: Display, sampling: string): Record<string, unknown> => ({
    space: 'region',
    steps: [
      { op: 'crop', corners, angleDeg, outputWidth: w, outputHeight: h, sampling },
      { op: 'display', min: d.min, max: d.max, gamma: d.gamma, inverted: d.inverted, formula }
    ],
    renderedAs: 'native',
    note: sampling === 'bilinear' && angleDeg !== 0 ? 'Bilinear at the output pixel centres; another resampler can differ by a level or two at band edges.' : undefined
  })

  const files: Record<string, Buffer> = {}
  const passport = { passportId: '5d0c3f2e-1111-4222-8333-944455556666', passportVersion: 1, figure: { name: 'Fixture figure' }, panels: [], sources: [] }
  files['README.txt'] = Buffer.from('Open Blot package (format 1.0-draft). Open viewer.html in a browser to look under every panel.\n', 'utf8')
  files['LICENSE.txt'] = Buffer.from('CC BY 4.0\n', 'utf8')
  files['figure/figure.png'] = encodePng(FW, FH, fig, [iTxtChunk('BlotStudio-Passport', JSON.stringify(passport))])
  files['figure/figure.svg'] = Buffer.from(`<svg width="${FW}" height="${FH}"><rect width="${FW}" height="${FH}" fill="#ffffff"/></svg>`, 'utf8')
  files['figure/passport.json'] = Buffer.from(JSON.stringify(passport, null, 2), 'utf8')
  files['panels/p1/panel.png'] = encodePng(w1, h1, p1)
  files['panels/p1/recipe.json'] = Buffer.from(JSON.stringify(recipe(c1, 0, w1, h1, d1, 'bilinear'), null, 2), 'utf8')
  files['panels/p1/quantification.json'] = Buffer.from(JSON.stringify(quant, null, 2), 'utf8')
  files['panels/p2/panel.png'] = encodePng(w2, h2, p2)
  files['panels/p2/recipe.json'] = Buffer.from(JSON.stringify(recipe(c2, 8, w2, h2, d2, 'bilinear'), null, 2), 'utf8')
  files['sources/s1/original.tif'] = encodeTiff16(SOURCE_W, SOURCE_H, src)
  files['sources/s1/region.bin'] = regionBin
  files['sources/s1/preview.png'] = encodePng(SOURCE_W, SOURCE_H, preview)
  files['ro-crate-metadata.json'] = Buffer.from(JSON.stringify({ '@graph': [] }), 'utf8')
  files['.zenodo.json'] = Buffer.from(JSON.stringify({ title: 'Fixture figure', upload_type: 'dataset' }), 'utf8')
  const viewerPlaceholder = Buffer.from('<!DOCTYPE html><title>viewer</title>', 'utf8')
  files['viewer.html'] = viewerPlaceholder

  const panelRecord = (panelId: string, row: number, col: number, rect: number[], label: string, protein: string, quantPath: string | null, extra: Record<string, unknown>): Record<string, unknown> => ({
    panelId, cell: { row, col }, rectInFigure: { x: rect[0], y: rect[1], width: rect[2], height: rect[3] }, cropName: `${protein} crop ${label}`, protein, entryName: `Blot ${label}`, label,
    sourceId: 's1', recipe: `panels/${panelId}/recipe.json`, panelImage: `panels/${panelId}/panel.png`, quantification: quantPath,
    antibody: { antibody: `anti-${protein}`, productCode: 'AB-1234', dilution: '1:5000', supplier: 'Example Supplier', rrid: null },
    mwMarkers: [{ kda: 50, yInPanel: 12 }, { kda: 37, yInPanel: 34 }],
    ...extra
  })
  const pixelsInCrop = (() => { let n = 0; for (let i = 0; i < s1.length; i++) if (s1[i] >= PLATEAU) n++; return n })()
  let pixelsInImage = 0
  for (let i = 0; i < src.length; i++) if (src[i] >= PLATEAU) pixelsInImage++
  const openblot = {
    format: 'openblot',
    formatVersion: '1.0-draft',
    packageId: '0f8fad5b-d9cb-469f-a165-70867728950e',
    createdAt: '2026-12-24T11:59:00.000Z',
    createdWith: { app: 'BlotStudio', version: '0.3.8' },
    figure: { id: 'fig-1', name: 'Fixture figure', legend: 'Fixture legend: two panels of one synthetic blot.', methods: 'Synthetic scan made by the test fixture.', widthPx: FW, heightPx: FH, files: ['figure/figure.png', 'figure/figure.svg', 'figure/passport.json'] },
    panels: [
      panelRecord('p1', 0, 0, [5, 10, w1, h1], 'A', 'GAPDH', 'panels/p1/quantification.json', {
        detectorClipping: { maxValue: PLATEAU, kind: 'plateau', pixelsInCrop, fractionInCrop: pixelsInCrop / s1.length, pixelsInImage },
        duplicateOf: null
      }),
      panelRecord('p2', 0, 1, [192, 17, w2, h2], 'B', 'Actin', null, { detectorClipping: null, duplicateOf: { imageId: 'img-7', name: 'Blot 1', sameOriginal: true } })
    ],
    sources: [
      {
        sourceId: 's1',
        original: { path: 'sources/s1/original.tif', fileName: 'Blot 1.tif', mediaType: 'image/tiff', sizeBytes: files['sources/s1/original.tif'].length, sha256: sha(files['sources/s1/original.tif']) },
        channelIndex: null,
        contentHash: sha(files['sources/s1/original.tif']),
        fullSize: { width: SOURCE_W, height: SOURCE_H },
        orientation: 'As scanned',
        acquisition: { instrument: 'Synthetic imager', exposureSeconds: 30, bitDepth: 16 },
        detector: { maxValue: PLATEAU, maxValueKind: 'plateau' },
        region: { path: 'sources/s1/region.bin', x: region.x, y: region.y, width: region.width, height: region.height, sampleType: 'uint16', channels: 1, byteOrder: 'little', sha256: sha(regionBin) },
        preview: 'sources/s1/preview.png'
      }
    ],
    files: [] as Array<{ path: string; sizeBytes: number; sha256: string }>,
    passport: 'figure/passport.json'
  }
  openblot.files = Object.keys(files).sort().map((p) => ({ path: p, sizeBytes: files[p].length, sha256: sha(files[p]) }))
  files['openblot.json'] = Buffer.from(JSON.stringify(openblot, null, 2), 'utf8')
  files['signature/signature.json'] = packageSignature(files, openblot.packageId)
  return { files, tamperedPanel: encodePng(w2, h2, p2Tampered), figureRgba: { w: FW, h: FH, rgba: fig } }
}

export async function makeOpenBlotFixture(dir: string): Promise<OpenBlotFixture> {
  fs.mkdirSync(dir, { recursive: true })
  const { files, tamperedPanel, figureRgba } = buildOpenBlotFiles()
  const at = (n: string): string => path.join(dir, n)
  const zipPath = at('Fixture figure.openblot.zip')
  await zipFiles(files, zipPath)
  const tamperedPath = 'panels/p2/panel.png'
  const tamperedFiles = { ...files, [tamperedPath]: tamperedPanel }
  const tamperedZipPath = at('Fixture tampered.openblot.zip')
  await zipFiles(tamperedFiles, tamperedZipPath)
  const extra: Record<string, Buffer> = { ...files, 'notes.txt': Buffer.from('added later\n') }
  delete extra['README.txt']
  const extraFileZipPath = at('Fixture extra.openblot.zip')
  await zipFiles(extra, extraFileZipPath)
  const env = JSON.parse(files['signature/signature.json'].toString('utf8'))
  env.statement.signedAt = '2026-12-25T12:00:00.000Z'
  const badStatementZipPath = at('Fixture bad statement.openblot.zip')
  await zipFiles({ ...files, 'signature/signature.json': Buffer.from(JSON.stringify(env, null, 2)) }, badStatementZipPath)
  const unsignedFiles = { ...files }
  delete unsignedFiles['signature/signature.json']
  const unsignedZipPath = at('Fixture unsigned.openblot.zip')
  await zipFiles(unsignedFiles, unsignedZipPath)
  const env2 = JSON.parse(files['signature/signature.json'].toString('utf8'))
  env2.format = 'some-other-signature'
  const unknownFormatZipPath = at('Fixture unknown.openblot.zip')
  await zipFiles({ ...files, 'signature/signature.json': Buffer.from(JSON.stringify(env2)) }, unknownFormatZipPath)

  // single files (OB-S5)
  const passportId = '5d0c3f2e-1111-4222-8333-944455556666'
  const passportChunk = iTxtChunk('BlotStudio-Passport', JSON.stringify({ passportId, passportVersion: 1, panels: [], sources: [] }))
  const plainPng = encodePng(figureRgba.w, figureRgba.h, figureRgba.rgba, [passportChunk])
  const pngStatement = { signedAt: SIGNED_AT, signer: signerBlock(), subject: { kind: 'png', sha256: sha(plainPng), passportId }, files: [] }
  const sigChunk = iTxtChunk('OpenBlot-Signature', JSON.stringify(signStatement(pngStatement)))
  const signedPng = Buffer.concat([plainPng.subarray(0, plainPng.length - 12), sigChunk, plainPng.subarray(plainPng.length - 12)])
  const signedPngPath = at('Signed figure.png')
  fs.writeFileSync(signedPngPath, signedPng)
  const unsignedPngPath = at('Unsigned figure.png')
  fs.writeFileSync(unsignedPngPath, plainPng)
  const svgPlain = `<svg width="40" height="30"><metadata id="blotstudio-passport"><![CDATA[${JSON.stringify({ passportId })}]]></metadata><rect x="5" y="5" width="30" height="20" fill="#336699"/></svg>`
  const svgStatement = { signedAt: SIGNED_AT, signer: signerBlock(), subject: { kind: 'svg', sha256: sha(svgPlain), passportId }, files: [] }
  const marker = '</metadata>'
  const cut = svgPlain.indexOf(marker) + marker.length
  const svgSigned = `${svgPlain.slice(0, cut)}<metadata id="openblot-signature"><![CDATA[${JSON.stringify(signStatement(svgStatement))}]]></metadata>${svgPlain.slice(cut)}`
  const signedSvgPath = at('Signed figure.svg')
  fs.writeFileSync(signedSvgPath, svgSigned)
  const tif = files['sources/s1/original.tif']
  const sidecarFilePath = at('Signed figure.tif')
  fs.writeFileSync(sidecarFilePath, tif)
  const tifStatement = { signedAt: SIGNED_AT, signer: signerBlock(), subject: { kind: 'file', sha256: sha(tif), passportId }, files: [] }
  const sidecarSigPath = at('Signed figure.tif.signature.json')
  fs.writeFileSync(sidecarSigPath, JSON.stringify(signStatement(tifStatement), null, 2))

  const { publicKey } = signerKey()
  return {
    zipPath, tamperedZipPath, tamperedPath, extraFileZipPath, badStatementZipPath, unsignedZipPath, unknownFormatZipPath,
    signedPngPath, unsignedPngPath, signedSvgPath, sidecarFilePath, sidecarSigPath,
    files, tamperedFiles, unsignedFiles,
    signerName: SIGNER.name, orcid: SIGNER.orcid, fingerprint: fingerprintOf(publicKey), signedAt: SIGNED_AT, figureName: 'Fixture figure', panelLabels: ['A', 'B']
  }
}
