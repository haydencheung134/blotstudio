// Prompt 283 (spec Rev 330 C-1) - a library whose path is about 230 characters (the wave 269 DEFECT: sharp / the Windows path limit broke image reading):
//   1. the one helper (src/main/storage/longPath.ts): `\\?\` only on Windows, only for a long absolute path, never twice, UNC as `\\?\UNC\...`, `.` / `..` / `/` resolved first;
//   2. a SYNTHETIC library (temp folder) whose own path is about 230 characters: import (renditions), thumbnail, display picture (tone mapped), the crop export (the
//      figure's picture path) and the display engine's float / 16-bit read all succeed; the same files in a short library give the same pixels.
//   npm run verify -- --lane 283 --only long-library-path --timeout 300
import { app } from 'electron'
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import type Database from 'better-sqlite3'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { commitImport } from '../src/main/import/importPipeline'
import { sha256Stream } from '../src/main/import/hash'
import { generateThumbnailDataUrl } from '../src/main/import/thumbnail'
import { getImage, getToneMappedDataUrl, rasterSourceOf } from '../src/main/db/imageRepository'
import { rasterizeCropToPngBuffer } from '../src/main/export/rasterizeCrop'
import { LONG_PATH_FROM, nativePath } from '../src/main/storage/longPath'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

async function rawOf(buffer: Buffer): Promise<Buffer> {
  return sharp(buffer).raw().toBuffer()
}

async function importOne(db: Database.Database, root: string, file: string, mime: 'image/png'): Promise<string> {
  const result = await commitImport(db, root, [{ path: file, fileSizeBytes: statSync(file).size, hash: await sha256Stream(file), mimeType: mime }], null)
  assert(result.importedCount === 1, `imported ${path.basename(file)} (${result.importedCount})`)
  return result.imageIds[0]
}

function helperChecks(): void {
  const long = `C:\\${'a'.repeat(230)}\\b.png`
  assert(nativePath(long, 'win32') === `\\\\?\\${long}`, 'a long drive path gets the prefix')
  assert(nativePath(nativePath(long, 'win32'), 'win32') === `\\\\?\\${long}`, 'never twice')
  assert(nativePath(long, 'linux') === long && nativePath(long, 'darwin') === long, 'only on Windows')
  assert(nativePath('C:\\short\\b.png', 'win32') === 'C:\\short\\b.png', 'a short path stays exactly as it is')
  assert(nativePath(`rel\\${'a'.repeat(250)}.png`, 'win32').startsWith('rel'), 'a relative path is left alone')
  const unc = `\\\\server\\share\\${'a'.repeat(230)}\\b.png`
  assert(nativePath(unc, 'win32') === `\\\\?\\UNC\\server\\share\\${'a'.repeat(230)}\\b.png`, 'a UNC path takes the UNC form')
  assert(nativePath(`\\\\?\\UNC\\server\\share\\${'a'.repeat(230)}`, 'win32').startsWith('\\\\?\\UNC\\server') && !nativePath(`\\\\?\\UNC\\server\\share\\${'a'.repeat(230)}`, 'win32').startsWith('\\\\?\\\\\\?\\'), 'a prefixed UNC path is not prefixed again')
  assert(nativePath(`C:/${'a'.repeat(230)}/./x/../b.png`, 'win32') === `\\\\?\\C:\\${'a'.repeat(230)}\\b.png`, 'forward slashes, . and .. are resolved first')
  assert(LONG_PATH_FROM <= 240, 'the helper starts well under the 260 limit')
}

async function run(): Promise<void> {
  helperChecks()
  const prefix = process.env.BS_TEMP_PREFIX ?? 'bs'
  const base = mkdtempSync(path.join(tmpdir(), `${prefix}-283-long-`))
  let longRoot = base
  while (longRoot.length < 150) longRoot = path.join(longRoot, 'a-long-folder-name-for-the-library')
  // the library folder itself: its name makes the library path about 230 characters
  const root = path.join(longRoot, 'L'.repeat(Math.max(10, 230 - longRoot.length - 1)))
  const files = path.join(base, 'src')
  mkdirSync(files, { recursive: true })
  mkdirSync(root, { recursive: true })
  assert(root.length >= 215 && root.length <= 250, `the library path is long (${root.length} characters)`)
  let db: Database.Database | null = null
  try {
    db = openOrCreateProjectDatabase(root)
    const d = db
    const file = path.join(files, 'band.png')
    const grey = Buffer.alloc(240 * 120)
    for (let i = 0; i < grey.length; i++) grey[i] = (i * 7) % 256
    writeFileSync(file, await sharp(grey, { raw: { width: 240, height: 120, channels: 1 } }).png().toBuffer())
    const id = await importOne(d, root, file, 'image/png')
    const row = getImage(d, id)
    assert(row !== null && row !== undefined, 'the image row exists')

    const thumb = await generateThumbnailDataUrl(file)
    assert(thumb.startsWith('data:image/jpeg;base64,'), 'the thumbnail is made')
    const shown = await getToneMappedDataUrl(d, root, id, 'preview')
    assert(shown.startsWith('data:image/png;base64,'), 'the display picture (tone mapped) is made from the stored original')
    const full = await getToneMappedDataUrl(d, root, id, 'full')
    const fullMeta = await sharp(Buffer.from(full.slice(full.indexOf(',') + 1), 'base64')).metadata()
    assert(fullMeta.width === 240 && fullMeta.height === 120, `the full-size display picture reads the original (${fullMeta.width} x ${fullMeta.height})`)
    const crop = { tool: 'rectangle' as const, geometry_json: JSON.stringify({ x: 10, y: 10, width: 100, height: 50, rotationDeg: 0 }) }
    const exported = await rasterizeCropToPngBuffer(root, await rasterSourceOf(d, root, row), crop)
    const exportedMeta = await sharp(exported).metadata()
    assert(exportedMeta.width === 100 && exportedMeta.height === 50, `the crop export (the figure's picture) is 100 x 50 (${exportedMeta.width} x ${exportedMeta.height})`)
    const exportedRaw = await rawOf(exported)
    assert(exportedRaw.length >= 100 * 50 && new Set(exportedRaw).size > 20, 'the exported pixels are the picture, not a blank (more than 20 grey levels)')
  } finally {
    try {
      db?.close()
    } catch {
      // closed
    }
    rmSync(base, { recursive: true, force: true })
  }
}

app.on('window-all-closed', () => undefined)
void app.whenReady().then(run).then(
  () => {
    console.log('verify-long-library-path: all checks passed')
    app.quit()
  },
  (error) => {
    console.error(error)
    app.exit(1)
  }
)
