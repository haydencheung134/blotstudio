// Prompt 241 (spec Rev 312 IR-15) - schemas/passport.schema.json and schemas/review-manifest.schema.json against every file the real code paths write, on a SYNTHETIC library in a
// temp folder (never a user's): a plain export (PNG, SVG, TIFF; passport beside the file), the library copy (also Copy to the clipboard), the full copy of `Get Figure Passport`,
// the passports and the manifest of a created review package, the copies embedded in the PNG / SVG / TIFF; sources: 16-bit with an acquisition, 8-bit colour, a lossy JPEG, an
// SVG, a container channel, a 32-bit float with its decoder version; a crop with an antibody record, a pre-179 replacement record, MW labels, a locked figure.
//   1. every produced file validates; 2. every key that appears anywhere is described (title + description) in the schema (an undescribed key fails with its path);
//   3. a missing required field and a wrong type fail; the ids / versions; unknown extra properties are allowed; no $ref; the schemas ship in the packaged app's resources.
//   npm run verify -- --lane 241 --only json-schemas --timeout 300
import { app } from 'electron'
import Ajv from 'ajv'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import yauzl from 'yauzl'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { createBlankPanel, lockFigurePanel, updateCellText } from '../src/main/db/figurePanelRepository'
import { addSampleKey } from '../src/main/db/sampleKeyRepository'
import { getImage } from '../src/main/db/imageRepository'
import { setAntibody } from '../src/main/db/cropAntibodyRepository'
import { sha256Stream } from '../src/main/import/hash'
import { channelKeyHash, writeChannelIndex } from '../src/main/import/formats/channelIndex'
import { renameStoredToKey } from './helpers/channelKeyName'
import { resolveOriginalPath } from '../src/main/storage/originalFiles'
import { writeFigureExport, writeLibraryPassport, writePassportOnly } from '../src/main/passport/exportWithPassport'
import { createReviewPackage } from '../src/main/reviewPackage/createPackage'
import { readPassportFromPng, readPassportFromSvg } from '../src/shared/passport/embedCodecs'
import { readPassportFromTiff } from '../src/shared/passport/tiffPassport'
import { addCrop, importOne, layoutOf, listFiles, makeFloatTiff, makeTiff16, whitePng } from './helpers/passportLibrary'
import { createQuantRegion, setQuantGroups } from '../src/main/db/quantificationRepository'
import { buildOpenBlotPackage } from '../src/main/openblot/buildOpenBlotPackage'

const SCHEMAS = path.resolve('schemas')
const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}

type Json = Record<string, unknown>
const readSchema = (name: string): Json => JSON.parse(fs.readFileSync(path.join(SCHEMAS, name), 'utf8')) as Json

// Every key of `value` must be a described property of `schema` (and so on down); returns the paths that are not.
function undescribedKeys(value: unknown, schema: Json, at: string, out: string[]): void {
  if (Array.isArray(value)) {
    const items = schema['items'] as Json | undefined
    if (!items) return
    value.forEach((v, i) => undescribedKeys(v, items, `${at}[${i}]`, out))
    return
  }
  if (value === null || typeof value !== 'object') return
  const props = schema['properties'] as Record<string, Json> | undefined
  const anyOf = schema['anyOf'] as Json[] | undefined
  if (!props && anyOf) {
    // Prompt 297: a union (Open Blot recipe steps) - the branch whose `op` matches
    const op = (value as Json)['op']
    const branch = anyOf.find((b) => ((b['properties'] as Record<string, Json> | undefined)?.['op']?.['const'] ?? null) === op) ?? anyOf[0]
    undescribedKeys(value, branch, at, out)
    return
  }
  if (!props && schema['additionalProperties'] === true) return // Prompt 297: a free map (the quant table rows of quantification.json)
  if (!props) {
    out.push(`${at} (no properties in the schema)`)
    return
  }
  for (const [k, v] of Object.entries(value as Json)) {
    const sub = props[k]
    if (!sub) out.push(`${at}.${k}`)
    else undescribedKeys(v, sub, `${at}.${k}`, out)
  }
}

// every property of a schema carries a title and a description (plain words); returns the paths that lack one
function lackingText(schema: Json, at: string, out: string[]): void {
  const props = schema['properties'] as Record<string, Json> | undefined
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (typeof v['title'] !== 'string' || (v['title'] as string).length < 1 || typeof v['description'] !== 'string' || (v['description'] as string).length < 10) out.push(`${at}.${k}`)
      lackingText(v, `${at}.${k}`, out)
    }
  }
  const items = schema['items'] as Json | undefined
  if (items) lackingText(items, `${at}[]`, out)
}
function countProps(schema: Json): number {
  let n = 0
  const props = schema['properties'] as Record<string, Json> | undefined
  if (props) for (const v of Object.values(props)) n += 1 + countProps(v)
  const items = schema['items'] as Json | undefined
  if (items) n += countProps(items)
  return n
}

function unzip(zipPath: string, dest: string): Promise<void> {
  return new Promise((resolve, reject) => {
    yauzl.open(zipPath, { lazyEntries: true }, (err, zip) => {
      if (err || !zip) return reject(err)
      zip.on('entry', (entry: yauzl.Entry) => {
        if (/\/$/.test(entry.fileName)) return zip.readEntry()
        const out = path.join(dest, ...entry.fileName.split('/'))
        fs.mkdirSync(path.dirname(out), { recursive: true })
        zip.openReadStream(entry, (e2, stream) => {
          if (e2 || !stream) return reject(e2)
          stream.pipe(fs.createWriteStream(out)).on('close', () => zip.readEntry())
        })
      })
      zip.on('end', () => resolve())
      zip.on('error', reject)
      zip.readEntry()
    })
  })
}

async function run(): Promise<void> {
  const passportSchema = readSchema('passport.schema.json')
  const manifestSchema = readSchema('review-manifest.schema.json')
  const ajv = new Ajv({ allErrors: true })
  const validatePassport = ajv.compile(passportSchema)
  const validateManifest = ajv.compile(manifestSchema)
  // Prompt 297 (OB-6): the four Open Blot schemas
  const OPENBLOT_SCHEMAS = ['openblot', 'openblot-recipe', 'openblot-quantification', 'openblot-signature']
  const obSchemas = new Map(OPENBLOT_SCHEMAS.map((n) => [n, readSchema(`${n}.schema.json`)]))
  const obValidate = new Map(OPENBLOT_SCHEMAS.map((n) => [n, ajv.compile(obSchemas.get(n)!)]))
  const errorsOf = (v: { errors?: Array<{ dataPath: string; message?: string }> | null }): string =>
    (v.errors ?? []).slice(0, 4).map((e) => `${e.dataPath} ${e.message}`).join('; ')

  log.push('1. the schema files')
  check(passportSchema['$id'] === 'urn:blotstudio:schema:passport:1' && manifestSchema['$id'] === 'urn:blotstudio:schema:review-manifest:1', 'the ids carry the format versions')
  check(passportSchema['$schema'] === 'http://json-schema.org/draft-07/schema#' && manifestSchema['$schema'] === passportSchema['$schema'], 'JSON Schema draft-07')
  check(!/"\$ref"/.test(JSON.stringify(passportSchema)) && !/"\$ref"/.test(JSON.stringify(manifestSchema)), 'no $ref in either file')
  const lacking: string[] = []
  lackingText(passportSchema, 'passport', lacking)
  lackingText(manifestSchema, 'manifest', lacking)
  check(lacking.length === 0, `every property has a title and a description (${lacking.slice(0, 5).join(', ') || 'all'})`)
  check(fs.existsSync(path.join(SCHEMAS, 'README.md')), 'schemas/README.md exists')
  check(OPENBLOT_SCHEMAS.every((n) => obSchemas.get(n)!['$id'] === `urn:openblot:schema:${n}:1.0-draft` && obSchemas.get(n)!['$schema'] === 'http://json-schema.org/draft-07/schema#'), 'Open Blot schemas: draft-07, $id urn:openblot:schema:<name>:1.0-draft')
  check(OPENBLOT_SCHEMAS.every((n) => !/"\$ref"/.test(JSON.stringify(obSchemas.get(n)))), 'Open Blot schemas: no $ref')
  const obLacking: string[] = []
  for (const n of OPENBLOT_SCHEMAS) lackingText(obSchemas.get(n)!, n, obLacking)
  check(obLacking.length === 0, `Open Blot schemas: every property has a title and a description (${obLacking.slice(0, 5).join(', ') || 'all'})`)
  check(/extraResources:\s*\n\s*- from: schemas\s*\n\s*to: schemas/.test(fs.readFileSync('electron-builder.yml', 'utf8')), 'electron-builder.yml ships schemas/ as resources/schemas')

  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-241-schemas-'))
  const root = path.join(base, 'lib')
  const src = path.join(base, 'src')
  const out = path.join(base, 'out')
  const chosen = path.join(base, 'chosen')
  const pkgOut = path.join(base, 'pkg')
  for (const d of [root, src, out, chosen, pkgOut]) fs.mkdirSync(d, { recursive: true })
  const db = openOrCreateProjectDatabase(root)
  const produced: Array<{ label: string; json: Json }> = []
  const manifests: Array<{ label: string; json: Json }> = []
  const addPassport = (label: string, p: string): void => {
    produced.push({ label, json: JSON.parse(fs.readFileSync(p, 'utf8')) as Json })
  }
  try {
    // ---- sources
    const tif = path.join(src, 'blot A.tif')
    await makeTiff16(tif, 64, 48, (x, y) => (x >= 20 && x < 24 && y >= 14 && y < 16 ? 65535 : 1000 + x * 300 + y * 40))
    const colour = path.join(src, 'colour.png')
    await sharp({ create: { width: 50, height: 40, channels: 3, background: { r: 30, g: 60, b: 90 } } }).png().toFile(colour)
    const jpg = path.join(src, 'photo.jpg')
    await sharp({ create: { width: 50, height: 40, channels: 3, background: { r: 200, g: 120, b: 30 } } }).jpeg().toFile(jpg)
    const svgFile = path.join(src, 'drawing.svg')
    fs.writeFileSync(svgFile, '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect x="5" y="5" width="30" height="20" fill="#336699"/></svg>')
    const chan = path.join(src, 'channel.png')
    await sharp({ create: { width: 30, height: 30, channels: 3, background: { r: 90, g: 90, b: 90 } } }).png().toFile(chan)
    const flt = path.join(src, 'float.tif')
    makeFloatTiff(flt, 40, 30, (x, y) => (x + y * 3) / 7 + (x === 3 && y === 3 ? Number.NaN : 0))

    const idA = await importOne(db, root, tif, 'image/tiff')
    const idC = await importOne(db, root, colour, 'image/png')
    const idJ = await importOne(db, root, jpg, 'image/jpeg')
    const idS = await importOne(db, root, svgFile, 'image/svg+xml')
    const idH = await importOne(db, root, chan, 'image/png')
    const idF = await importOne(db, root, flt, 'image/tiff')
    db.prepare('UPDATE images SET saturation_value = 65535 WHERE id = ?').run(idA)
    db.prepare('DELETE FROM image_stats WHERE image_id = ?').run(idA)
    db.prepare(
      `INSERT INTO acquisitions (id, source_kind, source_name, source_sha256, instrument_vendor, instrument_model, acquired_at, scan_user, scan_comment, scan_area_name, raw_metadata_text, imported_at)
       VALUES ('acq1', 'licor-zip', 'scan.zip', ?, 'LI-COR', 'Odyssey CLx', '2026-11-03T10:00:00+01:00', 'SECRETUSER', 'SECRETCOMMENT', 'Area 1', 'SECRETRAW', '2026-11-04')`
    ).run('b'.repeat(64))
    db.prepare('UPDATE images SET acquisition_id = ? WHERE id = ?').run('acq1', idA)
    const storedH = await resolveOriginalPath(root, idH, getImage(db, idH)!.content_hash)
    writeChannelIndex(storedH, 1)
    const keyidH = channelKeyHash(await sha256Stream(storedH), 1)
    db.prepare('UPDATE images SET content_hash = ? WHERE id = ?').run(keyidH, idH)
    renameStoredToKey(storedH, idH, keyidH) // Prompt 273: the stored name carries the key's hash12, as a container import writes it (RN-1, Prompt 272)

    const fig = createBlankPanel(db, { parentId: null, title: 'Fig S', numLanes: 3, notes: '', tagNames: [] }).id
    const cellA = addCrop(db, fig, 0, idA, { x: 16, y: 10, width: 20, height: 10, rotationDeg: 0 })
    addCrop(db, fig, 0, idA, { x: 30, y: 20, width: 20, height: 10, rotationDeg: 20 })
    addCrop(db, fig, 1, idC, { x: 5, y: 5, width: 20, height: 10, rotationDeg: 0 })
    addCrop(db, fig, 1, idJ, { x: 5, y: 5, width: 20, height: 10, rotationDeg: 0 })
    // Prompt 309 (FE-6): a sample key, so the figure record carries `sampleKey`
    check(addSampleKey(db, fig).ok, 'the sample key block was added to the figure')
    for (const [role, text] of [['code', '1'], ['description', 'Control']] as const) {
      const keyCell = db.prepare("SELECT fc.id FROM figure_cells fc JOIN figure_rows fr ON fr.id = fc.row_id WHERE fr.panel_id = ? AND json_extract(fc.style_json, '$.sampleKey') = ?").get(fig, role) as { id: string }
      updateCellText(db, keyCell.id, text, '[]', '[]')
    }
    const fig2 = createBlankPanel(db, { parentId: null, title: 'Fig T', numLanes: 3, notes: '', tagNames: [] }).id
    addCrop(db, fig2, 0, idS, { x: 2, y: 2, width: 20, height: 10, rotationDeg: 0 })
    addCrop(db, fig2, 0, idH, { x: 2, y: 2, width: 20, height: 10, rotationDeg: 0 })
    addCrop(db, fig2, 1, idF, { x: 2, y: 2, width: 20, height: 10, rotationDeg: 0 })
    const annId = (db.prepare('SELECT crop_annotation_id AS a FROM figure_cells WHERE id = ?').get(cellA) as { a: string } | undefined)?.a
    if (annId) setAntibody(db, annId, { antibody: 'anti-GAPDH', productCode: 'sc-47724', dilution: '1:5000', supplier: 'Santa Cruz' })
    check(annId !== undefined, 'a crop carries an antibody record')
    // a record written by an older Replace (inserted by hand, as the passport test does)
    db.prepare(
      `INSERT INTO image_replacements (id, image_id, replaced_at, old_file_name, old_sha256, old_size_bytes, old_width, old_height, new_file_name, new_sha256, new_size_bytes, new_width, new_height, positions, clamped_count)
       VALUES ('rec-old', ?, '2026-11-30T10:00:00.000Z', 'colour.png', ?, 100, 50, 40, 'colour v2.png', ?, 120, 50, 40, 'kept', 0)`
    ).run(idC, 'a'.repeat(64), 'c'.repeat(64))
    const mw = (): ReturnType<typeof layoutOf> => {
      const l = layoutOf(db, fig)
      return { ...l, mwLabels: l.crops[0] ? [{ annotationId: annId ?? 'x', valuesKda: [55, 130] }] : [] }
    }
    const png = await whitePng()
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="30" height="20" viewBox="0 0 30 20"><rect width="10" height="10"/></svg>'
    const common = { panelId: fig, failedCropCells: 0, sourceChangedSinceLock: false, appVersion: '0.2.2' }

    log.push('2. produce the files through the real code paths')
    // plain exports: the folder beside the file, the passport embedded in the picture
    for (const [fmt, data, ext] of [['png', png, 'png'], ['svg', svg, 'svg'], ['tiff', png, 'tif']] as const) {
      const file = path.join(out, `plain.${ext}`)
      const o = await writeFigureExport(db, root, { ...common, format: fmt, data, filePath: file, background: fmt === 'png' ? 'transparent' : 'white', layout: layoutOf(db, fig, fmt === 'svg' ? 1 : 3), passportOn: true })
      check(o.state === 'written', `${fmt}: plain export wrote its passport (${o.state === 'failed' ? o.reason : o.state})`)
      if (o.state !== 'written') continue
      addPassport(`plain ${fmt} folder`, path.join(o.folderPath, 'passport.json'))
      const bytes = fs.readFileSync(file)
      const emb = fmt === 'png' ? readPassportFromPng(new Uint8Array(bytes)) : fmt === 'svg' ? readPassportFromSvg(bytes.toString('utf8')) : readPassportFromTiff(new Uint8Array(bytes))
      check(emb !== null, `${fmt}: the passport is embedded in the exported file`)
      if (emb) produced.push({ label: `embedded in ${fmt}`, json: JSON.parse(emb) as Json })
    }
    // the library copy of an export (a file elsewhere) and of Copy to the clipboard
    const o1 = await writeFigureExport(db, root, { ...common, format: 'png', data: png, filePath: path.join(out, 'lib.png'), background: 'white', layout: mw(), passportOn: true, libraryPassport: true })
    if (o1.state === 'written') addPassport('library copy of an export', path.join(o1.folderPath, 'passport.json'))
    else check(false, `library copy written (${o1.state === 'failed' ? o1.reason : ''})`)
    const oc = await writeLibraryPassport(db, root, { panelId: fig, format: 'png', data: png, exportedFilePath: null, exportedTo: 'clipboard', layout: mw(), failedCropCells: 0, sourceChangedSinceLock: false, background: 'white', appVersion: '0.2.2' })
    if (oc.state === 'written') addPassport('library copy of Copy (clipboard)', path.join(oc.folderPath, 'passport.json'))
    else check(false, 'clipboard library copy written')
    // Get Figure Passport: the full copy (twice: with and without a matching library copy)
    const o2 = await writeFigureExport(db, root, { ...common, panelId: fig2, format: 'png', data: png, filePath: path.join(out, 'two.png'), background: 'white', layout: layoutOf(db, fig2), passportOn: true, libraryPassport: true })
    if (o2.state === 'written') addPassport('library copy of figure 2 (SVG, container channel, float)', path.join(o2.folderPath, 'passport.json'))
    else check(false, 'library copy of figure 2 written')
    const og = await writePassportOnly(db, root, { ...common, folder: chosen, layout: layoutOf(db, fig, 1) })
    if (og.state === 'written') addPassport('full copy (Get Figure Passport)', path.join(og.folderPath, 'passport.json'))
    else check(false, 'full copy written')
    // Prompt 297 (OB-6): an Open Blot package of figure 1 (16-bit with a measured region inside crop A, colour, JPEG), before the figure is locked below
    createQuantRegion(db, { imageId: idA, role: 'signal', tool: 'rectangle', geometry: { x: 18, y: 11, width: 8, height: 6, rotationDeg: 0 } })
    // Prompt 305 (RS-5): three more signals and two replicate groups, so the package's quantification.json and passport carry `statistics`
    const grouped = [7, 6, 5].map((width) => createQuantRegion(db, { imageId: idA, role: 'signal', tool: 'rectangle', geometry: { x: 18, y: 11, width, height: 6, rotationDeg: 0 } }).region.id)
    const firstSignal = (db.prepare("SELECT id FROM quantification_regions WHERE image_id = ? AND role = 'signal' ORDER BY entry_number").get(idA) as { id: string }).id
    setQuantGroups(db, [firstSignal, grouped[0]], 'Control')
    setQuantGroups(db, [grouped[1], grouped[2]], 'Drug')
    const obZip = path.join(out, 'Fig S.openblot.zip')
    const obLayout = layoutOf(db, fig)
    await buildOpenBlotPackage(db, root, {
      panelId: fig, zipPath: obZip, png: await whitePng(obLayout.widthPx, obLayout.heightPx), pngLayout: obLayout, svg, failedCropCells: 0, sourceChangedSinceLock: false, appVersion: '0.2.2',
      deposit: { title: 'Fig S', creators: [{ name: 'A. Tester', orcid: null }], description: 'd', licence: 'CC0 1.0', keywords: ['k'] }
    })
    const obDir = path.join(base, 'openblot')
    await unzip(obZip, obDir)
    const obDocs: Array<{ schema: string; label: string; json: Json }> = []
    for (const f of listFiles(obDir)) {
      const doc = (): Json => JSON.parse(fs.readFileSync(path.join(obDir, f), 'utf8')) as Json
      if (f === 'openblot.json') obDocs.push({ schema: 'openblot', label: f, json: doc() })
      else if (f.endsWith('/recipe.json')) obDocs.push({ schema: 'openblot-recipe', label: f, json: doc() })
      else if (f.endsWith('/quantification.json')) obDocs.push({ schema: 'openblot-quantification', label: f, json: doc() })
      else if (f === 'figure/passport.json') addPassport('Open Blot package figure/passport.json', path.join(obDir, f))
    }
    // the signature is written by the signer (P298); its shape here is OB-S4's, filled with this package's numbers
    const obJson = obDocs.find((d) => d.schema === 'openblot')!.json
    obDocs.push({
      schema: 'openblot-signature',
      label: 'signature/signature.json (OB-S4 shape)',
      json: {
        format: 'openblot-signature', version: '1', algorithm: 'Ed25519', canonicalization: 'JCS (RFC 8785)',
        statement: {
          packageId: obJson['packageId'], signedAt: '2026-12-24T15:00:00.000Z',
          signer: { name: 'A. Tester', orcid: null, publicKey: 'A'.repeat(43), fingerprint: 'SHA256:0000 0000 0000 0000 0000 0000 0000 0000' },
          subject: { kind: 'openblot-package', openblotJsonSha256: 'd'.repeat(64) },
          files: obJson['files']
        },
        signature: 'B'.repeat(86)
      }
    })
    check(obDocs.some((d) => d.schema === 'openblot-quantification' && typeof (d.json as { statistics?: { test?: unknown } }).statistics?.test === 'string'), 'Prompt 305: quantification.json carries the statistics record')
    check(obDocs.filter((d) => d.schema === 'openblot-recipe').length === 4 && obDocs.some((d) => d.schema === 'openblot-quantification'), `the Open Blot package holds 4 recipes and a quantification.json (${obDocs.map((d) => d.label).join(', ')})`)

    // a locked figure: a lock snapshot, and the review package (locks what it packs, writes standard passports and the manifest)
    lockFigurePanel(db, fig)
    lockFigurePanel(db, fig2)
    const target = path.join(pkgOut, 'S.blotreview')
    const figures = [fig, fig2].map((id) => ({ panelId: id, title: id === fig ? 'Fig S' : 'Fig T', png, svg, layout: layoutOf(db, id), failedCropCells: 0, sourceChangedSinceLock: false }))
    const r = await createReviewPackage(db, root, { filePath: target, albumId: null, figures, appVersion: '0.2.2', openReview: true })
    check(fs.existsSync(target) && r.figureCount === 2, `a review package was created (${r.figureCount} figure, ${r.imageCount} images)`)
    const unz = path.join(base, 'unz')
    await unzip(target, unz)
    for (const f of listFiles(unz)) {
      if (path.basename(f) === 'passport.json') addPassport(`review package ${f}`, path.join(unz, f))
    }
    manifests.push({ label: 'review package manifest.json', json: JSON.parse(fs.readFileSync(path.join(unz, 'manifest.json'), 'utf8')) as Json })
    const ogLocked = await writePassportOnly(db, root, { ...common, folder: path.join(base, 'chosen-locked'), layout: layoutOf(db, fig, 1) }).catch(() => null)
    if (ogLocked && ogLocked.state === 'written') addPassport('full copy of a locked figure', path.join(ogLocked.folderPath, 'passport.json'))

    const kinds = new Set<string>()
    for (const p of produced) for (const pn of (p.json['panels'] as Json[]) ?? []) {
      const img = pn['image'] as Json
      const dec = pn['decoder'] as Json | undefined
      kinds.add(`${String(img['mimeType'])}/${String(img['bitDepth'])}/${dec ? String(dec['id']) : 'nodecoder'}`)
    }
    log.push(`  info ${produced.length} passports, ${manifests.length} manifest; source kinds: ${[...kinds].join(', ')}`)
    check(produced.length >= 9, `at least nine passports were produced (${produced.length}: ${produced.map((p) => p.label).join(' | ')})`)
    const all = produced.map((p) => p.json)
    check(all.some((j) => j['copy'] === 'embedded') && all.some((j) => j['copy'] === 'sidecar'), 'both the sidecar and the embedded form are among them')
    check(all.some((j) => j['exportedTo'] === 'clipboard'), 'the clipboard copy is among them')
    check(all.some((j) => (j['sources'] as Json[]).some((s) => s['contentHashKind'] === 'container-channel')) && all.some((j) => (j['sources'] as Json[]).some((s) => s['contentHashKind'] === 'svg-source')), 'container-channel and svg-source sources are among them')
    check(all.some((j) => (j['panels'] as Json[]).some((p) => p['replacements'] !== undefined)) && all.some((j) => (j['panels'] as Json[]).some((p) => p['antibody'] !== undefined)) && all.some((j) => (j['panels'] as Json[]).some((p) => p['decoder'] !== undefined)), 'replacement records, an antibody and a decoder are among them')
    check(all.some((j) => (j['figure'] as Json)['lockedAt'] !== null), 'a locked figure is among them')
    check(all.some((j) => JSON.stringify((j['figure'] as Json)['sampleKey']) === JSON.stringify([{ code: '1', description: 'Control' }])), 'a figure record with its sample key is among them (FE-6)')

    log.push('3. every produced file validates, and every key in it is described')
    for (const p of produced) {
      const ok = validatePassport(p.json) as boolean
      check(ok, `valid: ${p.label}${ok ? '' : ` - ${errorsOf(validatePassport)}`}`)
      const missing: string[] = []
      undescribedKeys(p.json, passportSchema, 'passport', missing)
      check(missing.length === 0, `every key described: ${p.label}${missing.length ? ` - ${missing.slice(0, 5).join(', ')}` : ''}`)
    }
    for (const m of manifests) {
      const ok = validateManifest(m.json) as boolean
      check(ok, `valid: ${m.label}${ok ? '' : ` - ${errorsOf(validateManifest)}`}`)
      const missing: string[] = []
      undescribedKeys(m.json, manifestSchema, 'manifest', missing)
      check(missing.length === 0, `every key described: ${m.label}${missing.length ? ` - ${missing.slice(0, 5).join(', ')}` : ''}`)
    }

    log.push('3b. Open Blot (OB-6): every file of a package validates, and every key in it is described')
    for (const d of obDocs) {
      const v = obValidate.get(d.schema)!
      const ok = v(d.json) as boolean
      check(ok, `valid (${d.schema}): ${d.label}${ok ? '' : ` - ${errorsOf(v)}`}`)
      const missing: string[] = []
      undescribedKeys(d.json, obSchemas.get(d.schema)!, d.schema, missing)
      check(missing.length === 0, `every key described (${d.schema}): ${d.label}${missing.length ? ` - ${missing.slice(0, 5).join(', ')}` : ''}`)
    }
    const vOb = obValidate.get('openblot')!
    check(!vOb({ ...obJson, formatVersion: '1.0' }) && !vOb({ ...obJson, files: undefined }) && vOb({ ...obJson, aFieldFromANewerApp: 1 }) as boolean, 'openblot.json: another version and a missing field fail; an unknown extra property is allowed')

    log.push('4. a missing required field and a wrong type fail; extras are allowed')
    const sample = JSON.parse(JSON.stringify(produced[0].json)) as Json
    for (const key of ['passportVersion', 'passportId', 'copy', 'app', 'exportedAt', 'figure', 'export', 'exportedFile', 'panels', 'sources', 'legend']) {
      const bad = JSON.parse(JSON.stringify(sample)) as Json
      delete bad[key]
      if (validatePassport(bad)) check(false, `passport without ${key} must fail`)
    }
    check(!validatePassport({ ...sample, passportId: undefined }), 'a passport without passportId fails')
    check(!validatePassport({ ...sample, passportVersion: '1' }), 'a wrong type (passportVersion as text) fails')
    check(!validatePassport({ ...sample, passportVersion: 2 }), 'a different passportVersion fails')
    check(!validatePassport({ ...sample, copy: 'other' }), 'a value outside an enum (copy) fails')
    check(!validatePassport({ ...sample, panels: 'none' }), 'a wrong type (panels as text) fails')
    const inner = JSON.parse(JSON.stringify(sample)) as { panels: Array<{ crop?: unknown; display?: { gamma: unknown } }> }
    delete inner.panels[0].crop
    check(!validatePassport(inner), 'a panel without crop fails')
    const inner2 = JSON.parse(JSON.stringify(sample)) as { panels: Array<{ display: { gamma: unknown } }> }
    inner2.panels[0].display.gamma = 'high'
    check(!validatePassport(inner2), 'a panel with a text gamma fails')
    check(validatePassport({ ...sample, aFieldFromANewerApp: { a: 1 } }) as boolean, 'an unknown extra property is allowed')
    const m = manifests[0].json
    check(!validateManifest({ ...m, files: undefined }) && !validateManifest({ ...m, figureCount: 'two' }) && !validateManifest({ ...m, packageFormatVersion: 2 }), 'manifest: a missing field, a wrong type and another version fail')
    check(validateManifest({ ...m, aFieldFromANewerApp: 1 }) as boolean, 'manifest: an unknown extra property is allowed')
    check(!validateManifest({ ...m, files: [{ path: 'a', sizeBytes: 1 }] }), 'manifest: a file entry without sha256 fails')

    const pCount = countProps(passportSchema)
    const mCount = countProps(manifestSchema)
    log.push(`  info passport.schema.json describes ${pCount} properties; review-manifest.schema.json ${mCount}`)
  } finally {
    db.close()
    try {
      fs.rmSync(base, { recursive: true, force: true })
    } catch {
      // a lock on the temp folder: it is in the OS temp folder
    }
  }
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-json-schemas: all checks passed' : `verify-json-schemas: ${failures} FAILED`)
  app.exit(failures === 0 ? 0 : 1)
}

app.on('window-all-closed', () => undefined)
void app.whenReady().then(main)
