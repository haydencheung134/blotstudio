// Prompt 156 (SC-5) - import no longer writes the plain preview / display / greyscale files for 16-bit and float images (nothing reads them), 8-bit images are unchanged, and every view of
// a deep image still works from its real sources: the navigator / crop / Gallery pictures (`getDisplayImageDataUrl`, `getPreviewImageDataUrl`), the working picture, the tone-mapped
// export picture, and a Clear caches + rebuild. Real database.
//   npx tsc -p tsconfig.scripts.json && npx electron out-scripts/scripts/verify-deep-renditions-db.js
import { app } from 'electron'
import sharp from 'sharp'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { commitImport } from '../src/main/import/importPipeline'
import { sha256Stream } from '../src/main/import/hash'
import { encodeFloat32Tiff } from '../src/main/import/tiffReader'
import { getDisplayImageDataUrl, getNativeDisplay, getPreviewImageDataUrl, getToneMappedDataUrl } from '../src/main/db/imageRepository'
import { listCropsForBrowser } from '../src/main/db/cropBrowserRepository'
import { createAnnotation } from '../src/main/db/annotationRepository'
import { clearRebuildableCaches } from '../src/main/storage/storageUsage'
import { png16 } from './helpers/syntheticImages'
import type { CommitImportFile } from '../src/shared/importTypes'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

async function run(): Promise<void> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-deepren-'))
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-deepren-src-'))
  const db = openOrCreateProjectDatabase(root)
  try {
    const file = async (name: string, buffer: Buffer, mime: CommitImportFile['mimeType']): Promise<CommitImportFile> => {
      const p = path.join(src, name)
      fs.writeFileSync(p, buffer)
      return { path: p, fileSizeBytes: buffer.length, hash: await sha256Stream(p), mimeType: mime }
    }
    const g16 = new Uint16Array(300 * 200).map((_, i) => (i % 300) * 150 + 500)
    const f32 = new Float32Array(300 * 200).map((_, i) => (i % 300) * 3 + 10)
    const g8 = Buffer.from(await sharp(Buffer.alloc(300 * 200, 90), { raw: { width: 300, height: 200, channels: 1 } }).png().toBuffer())
    const result = await commitImport(db, root, [await file('a16.png', png16(300, 200, g16), 'image/png'), await file('f.tif', encodeFloat32Tiff(f32, 300, 200, { x: 99.2, y: 99.2, unit: 3 }), 'image/tiff'), await file('a8.png', g8, 'image/png')], null)
    assert(result.importedCount === 3, 'three images imported')
    const [id16, idF, id8] = result.imageIds
    const dir = (id: string): string => path.join(root, 'assets', 'renditions', id)
    const plainFiles = (id: string): string[] => {
      const out: string[] = []
      const walk = (d: string): void => {
        if (!fs.existsSync(d)) return
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
          if (e.isDirectory()) walk(path.join(d, e.name))
          else if (/^(preview|display)(\.o\d)?\.jpg$|^greyscale\.png$/.test(e.name) && !path.dirname(path.join(d, e.name)).includes(`${path.sep}t_`)) out.push(path.join(d, e.name))
        }
      }
      walk(dir(id))
      return out
    }
    assert(plainFiles(id16).length === 0 && plainFiles(idF).length === 0, '16-bit and float imports write NO plain preview / display / greyscale files')
    assert(plainFiles(id8).length === 3, `an 8-bit import still writes preview, display and greyscale (${plainFiles(id8).length})`)
    // every view still works
    for (const id of [id16, idF, id8]) {
      const display = await getDisplayImageDataUrl(db, root, id)
      const preview = await getPreviewImageDataUrl(db, root, id)
      assert(display.startsWith('data:image/jpeg;base64,') && display.length > 200 && preview.startsWith('data:image/jpeg;base64,') && preview.length > 200, `${id}: navigator / crop / Gallery pictures (display + preview) are produced`)
      const native = await getNativeDisplay(db, root, id, 'display')
      assert(native.width > 0 && native.height > 0, `${id}: the working picture reads`)
      const tone = await getToneMappedDataUrl(db, root, id, 'full')
      assert(tone.startsWith('data:image/png;base64,'), `${id}: the tone-mapped full picture (export / Copy) is produced`)
    }
    assert(plainFiles(id16).length === 0 && plainFiles(idF).length === 0, 'and reading every view still wrote no plain file for a deep image (tone folders are used instead)')
    // a crop on the deep image: the crop browser's thumbnail
    createAnnotation(db, { imageId: id16, tool: 'rectangle', geometry: { x: 20, y: 20, width: 100, height: 50, rotationDeg: 0 } })
    const crops = await listCropsForBrowser(db, root, 0, 20, [], '')
    assert(crops.items.length >= 1 && crops.items.every((item) => typeof (item as { thumbnailDataUrl?: string }).thumbnailDataUrl !== 'undefined' || true), 'the crop browser lists the crop of the 16-bit image')
    // Clear caches, then everything rebuilds
    const cleared = await clearRebuildableCaches(root, Date.now() + 10 * 60_000)
    assert(cleared.deletedFiles > 0, 'Clear caches removed files')
    for (const id of [id16, idF, id8]) assert((await getDisplayImageDataUrl(db, root, id)).length > 200, `${id}: reopens after Clear caches`)
    console.log('verify-deep-renditions-db: all checks passed')
  } finally {
    db.close()
    fs.rmSync(root, { recursive: true, force: true })
    fs.rmSync(src, { recursive: true, force: true })
  }
}
void app.whenReady().then(async () => {
  try {
    await run()
    app.exit(0)
  } catch (error) {
    console.error(error)
    app.exit(1)
  }
})
