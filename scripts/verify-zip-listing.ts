// Prompt 136 (§8.2.1 rev 242 / rev 245) - scan archives and registered instrument files visible and importable from the Import tab. Pure + main-process pieces, plain node:
//  * `describeZipListing` on the REAL sample zips' entry lists (skipped with a message when "Raw file examples/licor" is absent) and on hand-built lists;
//  * the one extension lists: the strip filter, the native dialog's default filter and the registry-fed instrument extensions;
//  * the lazy peek: cache (path + size + mtime), a broken / unsafe / non-zip file gives no hint and never throws, member data is NEVER read (a read counter on fs).
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-zip-listing.js
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildBrowseOptions } from '../src/main/import/browseDialog'
import { offeredInstrumentExtensions } from '../src/main/import/formatAcquisition'
import { INSTRUMENT_FORMATS } from '../src/main/import/formats/registry'
import { peekZip, zipPeekStats } from '../src/main/import/zipPeek'
import { listZipEntries } from '../src/main/import/zipReader'
import { IMAGE_EXTENSION_LIST, SCAN_ARCHIVE_EXTENSIONS } from '../src/shared/fileNavTypes'
import { describeZipListing } from '../src/shared/zipHint'
import { isImageExtension, isImportableExtension, isInstrumentExtension, isZipExtension } from '../src/renderer/src/components/fileNav/imageExtensions'
import { buildZip } from './helpers/zipBuilder'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const log: string[] = []

// ---- the one extension lists
assert(JSON.stringify([...SCAN_ARCHIVE_EXTENSIONS]) === '["zip"]', 'SCAN_ARCHIVE_EXTENSIONS = [zip]')
assert(isZipExtension('A.ZIP') && !isZipExtension('a.zipx') && !isImageExtension('a.zip'), 'zip is an archive, not an image (the Stage-1 duplicate badges stay image-only)')
const instrumentOff = offeredInstrumentExtensions(false)
const instrumentOn = offeredInstrumentExtensions(true)
// since Prompt 137 every registered format is CONFIRMED: all of them are offered with the experimental switch OFF (the switch gates only a future SYNTHETIC-ONLY format)
assert(['1sc', 'gel', 'img', 'inf', 'scn', 'mscn'].every((e) => instrumentOff.includes(e)), '.1sc, .gel, .img, .inf, .scn and .mscn are always offered (CONFIRMED or REAL-FILE)')
assert(JSON.stringify(instrumentOn) === JSON.stringify(instrumentOff), 'the experimental switch changes nothing while no format is SYNTHETIC-ONLY')
for (const format of INSTRUMENT_FORMATS) assert(format.extensions.length > 0, `${format.id} declares its file extensions (the registry is the source)`)
// the strip filter: a .zip and an image pass the default filter, a .txt does not; instrument files by the registry list
assert(isImportableExtension('a.zip') && isImportableExtension('a.TIF') && isImportableExtension('a.png') && !isImportableExtension('a.txt'), 'strip default filter: zip + images pass, .txt does not')
assert(!isImportableExtension('scan.1sc') && isImportableExtension('scan.1sc', instrumentOff) && isImportableExtension('scan.gel', instrumentOff) && isImportableExtension('x.IMG', instrumentOff) && isImportableExtension('x.inf', instrumentOff) && isInstrumentExtension('X.1SC', instrumentOff), 'instrument files follow the registry list')
// the native dialog: Images and scan archives (default) -> Images only -> All files
const dialog = buildBrowseOptions('/x', () => true, instrumentOff)
assert(dialog.filters.length === 3 && dialog.filters[0].name === 'Images and scan archives' && dialog.filters[1].name === 'Images only' && dialog.filters[2].name === 'All files', 'dialog filters in the specified order')
assert(dialog.filters[0].extensions.includes('zip') && IMAGE_EXTENSION_LIST.every((e) => dialog.filters[0].extensions.includes(e)) && ['1sc', 'gel', 'img', 'inf', 'scn', 'mscn'].every((e) => dialog.filters[0].extensions.includes(e)), 'the default filter holds the images, zip and the offered instrument extension')
assert(JSON.stringify(dialog.filters[1].extensions) === JSON.stringify([...IMAGE_EXTENSION_LIST]) && !dialog.filters[1].extensions.includes('zip'), 'Images only is the image list alone')
assert(buildBrowseOptions(undefined, () => true).filters[0].extensions.includes('zip'), 'the dialog default works without any instrument list')

// ---- describeZipListing: hand-built lists
const sample = (n: string[]): ReturnType<typeof describeZipListing> => describeZipListing(n)
assert(sample(['0012604_01/', '0012604_01/0012604_01_acq.txt', '0012604_01/0012604_01_488Ex-530Em.TIF', '0012604_01/0012604_01_685Ex-720Em.TIF'])?.text === 'Odyssey M scan, 1 area', 'one LI-COR folder: 1 area')
const four = ['A_01/', 'A_01/A_01_685Ex-720Em.TIF', 'B_01/B_01_785Ex-820Em.TIF', 'C_01/C_01_685Ex-720Em.TIF', 'C_01/C_01_785Ex-820Em.TIF', 'D_01/D_01_685Ex-720Em.TIF']
assert(sample(four)?.text === 'Odyssey M scan, 4 areas' && sample(four)?.areas === 4, 'four LI-COR folders: 4 areas')
assert(sample(['a.tif', 'b.tiff', 'sub/c.PNG', 'sub/readme.txt'])?.text === '3 images' && sample(['only.tif'])?.text === '1 image', 'a plain image zip: N images (singular / plural)')
assert(sample(['notes.txt', 'data/', 'data/x.csv'])?.text === 'no scan data' && sample([])?.text === 'no scan data', 'nothing importable: no scan data')
assert(sample(['../evil.tif', 'a.tif']) === null && sample(['/abs.tif']) === null && sample(['C:/x.tif']) === null && sample(['a\\b.tif']) === null, 'zip-slip / absolute / drive / backslash names: no hint at all')
assert(sample(['x/A_01_685Ex-720Em.TIF', 'x/other.tif'])?.kind === 'licor', 'a LI-COR folder wins over loose images')

// ---- real sample zips
const realDir = path.join(process.cwd(), 'Raw file examples', 'licor', 'personal-odyssey-m-2026-08-07')
async function main(): Promise<void> {
  if (fs.existsSync(realDir)) {
    const zips = fs.readdirSync(realDir).filter((n) => n.toLowerCase().endsWith('.zip'))
    assert(zips.length === 5, `five sample zips (${zips.length})`)
    const expected: Record<string, string> = {
      'combined': 'Odyssey M scan, 1 area',
      'input 488 HSP90 700 NCL 800 Biotin': 'Odyssey M scan, 4 areas',
      'input 700 NONO 800 Biotin': 'Odyssey M scan, 4 areas',
      'pulldown 488 HSP90 700 NCL 800 Biotin': 'Odyssey M scan, 4 areas',
      'pulldown 700 NONO 800 Biotin': 'Odyssey M scan, 4 areas'
    }
    // a read counter: nothing but the central directory is read (no member stream is ever opened)
    let streams = 0
    let bytes = 0
    const realCreateReadStream = fs.createReadStream
    const realRead = fs.read
    ;(fs as unknown as { createReadStream: unknown }).createReadStream = (...args: unknown[]): unknown => {
      streams++
      return (realCreateReadStream as (...a: unknown[]) => unknown)(...args)
    }
    ;(fs as unknown as { read: unknown }).read = (...args: unknown[]): unknown => {
      const length = args[3]
      if (typeof length === 'number') bytes += length
      return (realRead as (...a: unknown[]) => unknown)(...args)
    }
    try {
      for (const name of zips) {
        const full = path.join(realDir, name)
        const key = Object.keys(expected).find((k) => name.includes(k) && (k !== 'input 700 NONO 800 Biotin' || !name.includes('pulldown')) && (k !== 'input 488 HSP90 700 NCL 800 Biotin' || !name.includes('pulldown')) && (k !== 'combined' || name.includes('combined')))!
        const want = name.includes('combined') ? expected.combined : expected[key]
        const entries = (await listZipEntries(full)).map((e) => e.name)
        assert(describeZipListing(entries)?.text === want, `${name}: ${describeZipListing(entries)?.text} (expected ${want})`)
        const before = bytes
        const peek = await peekZip(full)
        assert(peek.text === want, `${name}: peekZip says "${peek.text}"`)
        const size = fs.statSync(full).size
        assert(bytes - before < Math.max(200_000, size / 10), `${name}: the peek read ${bytes - before} bytes of a ${size}-byte archive (central directory only)`)
      }
      assert(streams === 0, 'no member stream was opened by any peek (nothing extracted, nothing hashed)')
      const listings = zipPeekStats.listings
      for (const name of zips) await peekZip(path.join(realDir, name))
      assert(zipPeekStats.listings === listings && zipPeekStats.cacheHits >= zips.length, 'a second peek of the same zips is answered from the cache (path + size + mtime)')
    } finally {
      ;(fs as unknown as { createReadStream: unknown }).createReadStream = realCreateReadStream
      ;(fs as unknown as { read: unknown }).read = realRead
    }
    log.push(`real samples: 1 + 4 + 4 + 4 + 4 areas as expected; peeks read only the central directory (0 member streams)`)
  } else {
    log.push('SKIP: real sample zips absent, that part did not run')
  }

  // ---- broken / hostile / odd files never throw and give no hint
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-zippeek-'))
  try {
    const write = (name: string, data: Buffer | string): string => {
      const p = path.join(dir, name)
      fs.writeFileSync(p, data)
      return p
    }
    assert((await peekZip(write('garbage.zip', 'this is not a zip file at all'))).text === null, 'a damaged zip: no hint, no throw')
    assert((await peekZip(write('empty.zip', ''))).text === null, 'an empty file named .zip: no hint')
    assert((await peekZip(write('evil.zip', buildZip([{ name: '../evil.tif', data: Buffer.from('x') }])))).text === null, 'a zip-slip archive: no hint (it would be refused on import)')
    assert((await peekZip(write('ok.zip', buildZip([{ name: 'a.tif', data: Buffer.from('x') }, { name: 'b.tif', data: Buffer.from('y') }])))).text === '2 images', 'a plain TIFF zip: 2 images')
    assert((await peekZip(write('docs.zip', buildZip([{ name: 'readme.txt', data: Buffer.from('x') }])))).text === 'no scan data', 'a zip with no scan data')
    assert((await peekZip(path.join(dir, 'missing.zip'))).text === null && (await peekZip('relative.zip')).text === null && (await peekZip(path.join(dir, 'x.txt'))).text === null && (await peekZip(42 as unknown as string)).text === null && (await peekZip(dir + '.zip')).text === null, 'missing / relative / non-zip / non-string arguments: no hint')
    // a changed file (size + mtime) is re-read, not served from the cache
    const changing = write('changing.zip', buildZip([{ name: 'a.tif', data: Buffer.from('x') }]))
    assert((await peekZip(changing)).text === '1 image', 'before the change')
    fs.writeFileSync(changing, buildZip([{ name: 'a.tif', data: Buffer.from('x') }, { name: 'b.tif', data: Buffer.from('y') }, { name: 'c.tif', data: Buffer.from('z') }]))
    assert((await peekZip(changing)).text === '3 images', 'the cache key (path + size + mtime) notices a changed archive')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
  for (const line of log) console.log(line)
  console.log('verify-zip-listing: all checks passed')
}
main().catch((error) => {
  console.error(error)
  process.exit(1)
})
