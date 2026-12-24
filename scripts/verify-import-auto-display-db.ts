// Prompt 223 (IM-5) - a NEWLY imported 16-bit file whose reader gave no instrument-suggested display numbers starts with the display panel's Auto result (0.1 % clipped, the same
// autoDisplay() the Auto button runs); a file that carries an instrument window keeps today's starting range (the full data range); an 8-bit picture is unchanged; an image already in the
// library is not touched by a later import. Synthetic files in a temp folder.
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { commitImport } from '../src/main/import/importPipeline'
import { sha256Stream } from '../src/main/import/hash'
import { ensureImageStats } from '../src/main/import/imageStats'
import { autoDisplay } from '../src/shared/displayModel'
import { png16, tiff16 } from './helpers/syntheticImages'
import sharp from 'sharp'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

const W = 200
const H = 200

async function run(): Promise<void> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-223-im5-'))
  const library = path.join(root, 'library')
  fs.mkdirSync(library)
  const db = openOrCreateProjectDatabase(library)
  try {
    // a dim picture (1000 - 5000) with a few hot and dead pixels (0.1 % or fewer of the pixels), so Auto and the full data range differ
    const pixels = new Uint16Array(W * H)
    for (let i = 0; i < pixels.length; i++) pixels[i] = 1000 + ((i * 7919) % 4000)
    for (let i = 0; i < 20; i++) pixels[i * 11] = 65000
    for (let i = 0; i < 20; i++) pixels[5000 + i * 13] = 0
    const write = (name: string, data: Buffer): string => {
      const file = path.join(root, name)
      fs.writeFileSync(file, data)
      return file
    }
    const importFile = async (file: string, mimeType: 'image/tiff' | 'image/png', displayWindow?: { min: number; max: number }): Promise<string> => {
      const r = await commitImport(db, library, [{ path: file, fileSizeBytes: fs.statSync(file).size, hash: await sha256Stream(file), mimeType, ...(displayWindow ? { displayWindow } : {}) }], null)
      assert(r.importedCount === 1, `imported ${path.basename(file)}`)
      return r.imageIds[0]
    }
    const row = (id: string): { display_min: number; display_max: number; display_gamma: number; pixel_format: string } =>
      db.prepare('SELECT display_min, display_max, display_gamma, pixel_format FROM images WHERE id = ?').get(id) as never

    const idAuto = await importFile(write('raw16.tif', tiff16(W, H, pixels, 65535)), 'image/tiff')
    const stats = await ensureImageStats(db, library, idAuto)
    const expected = autoDisplay(stats, 'standard', 65535)
    const a = row(idAuto)
    assert(a.pixel_format === 'ushort', `the file is 16-bit (${a.pixel_format})`)
    assert(stats.dataMin === 0 && stats.dataMax === 65000, `the data range is 0 - 65000 (${stats.dataMin} - ${stats.dataMax})`)
    assert(a.display_min === expected.min && a.display_max === expected.max, `no instrument values: the starting range is the Auto result ${expected.min} - ${expected.max} (got ${a.display_min} - ${a.display_max})`)
    assert(a.display_max < 65000 && a.display_min >= 0 && a.display_gamma === 1, 'Auto clips the outliers; gamma 1')

    // the same pixels with an instrument window: today's range (the full data range); the window itself is kept as instrument_min / max
    const idInstrument = await importFile(write('raw16-instrument.tif', tiff16(W, H, pixels.map((v) => (v === 0 ? 1 : v)), 65535)), 'image/tiff', { min: 1500, max: 4500 })
    const instr = db.prepare('SELECT display_min, display_max, instrument_min, instrument_max FROM images WHERE id = ?').get(idInstrument) as { display_min: number; display_max: number; instrument_min: number | null; instrument_max: number | null }
    const istats = await ensureImageStats(db, library, idInstrument)
    assert(instr.display_min === istats.dataMin && instr.display_max === istats.dataMax, `with an instrument window the start is unchanged: the full data range (${instr.display_min} - ${instr.display_max})`)
    // (an older version asserted instrument_min / max = 1500 / 4500 here; since R3 only commitAcquisition stores the window - verify-acquisition-commit checks it - and commitImport never did. The old line failed hidden: exit 0, Prompt 246.)
    // Prompt 260 (Q-3): the plain import path keeps the instrument's own window, as commitAcquisition does
    assert(instr.instrument_min === 1500 && instr.instrument_max === 4500, `commitImport keeps the instrument window as instrument_min / max (${instr.instrument_min} - ${instr.instrument_max})`)
    const plain = db.prepare('SELECT instrument_min, instrument_max FROM images WHERE id = ?').get(idAuto) as { instrument_min: number | null; instrument_max: number | null }
    assert(plain.instrument_min === null && plain.instrument_max === null, 'a file with no instrument window has none stored')

    // a 16-bit PNG without instrument values gets Auto too; an 8-bit picture keeps its full range
    const idPng16 = await importFile(write('raw16.png', png16(W, H, pixels)), 'image/png')
    const pstats = await ensureImageStats(db, library, idPng16)
    const pexpected = autoDisplay(pstats, 'standard', 65535)
    assert(row(idPng16).display_min === pexpected.min && row(idPng16).display_max === pexpected.max, 'a 16-bit PNG gets Auto as well')
    const eight = Buffer.alloc(W * H)
    for (let i = 0; i < eight.length; i++) eight[i] = 20 + (i % 100)
    const idEight = await importFile(write('plain8.png', await sharp(eight, { raw: { width: W, height: H, channels: 1 } }).png().toBuffer()), 'image/png')
    const e = row(idEight)
    assert(e.display_min === 20 && e.display_max === 119, `an 8-bit picture keeps the full data range (${e.display_min} - ${e.display_max})`)

    // an image that was already there does not change
    const again = row(idAuto)
    assert(again.display_min === a.display_min && again.display_max === a.display_max, 'a later import leaves the first image alone')
    console.log('verify-import-auto-display-db: all checks passed')
  } finally {
    db.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
}

void app.whenReady().then(run).then(() => app.quit(), (error) => {
  console.error(error)
  app.exit(1)
})
