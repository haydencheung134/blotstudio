// Prompt 273 (spec Rev 326 SH-1, SH-2, SH-3, SH-10) - making a share folder, on a SYNTHETIC library in temporary folders (never a user library; userData is a
// temporary folder too), through the real main-process writer (createShare: the review package closure, the PDF writer's hidden print window, the passport).
// Checks: one figure, a My Figures folder, an album (figures in the album's order), an image set and an image-browser folder each give the right folder layout
// and counts; share.json lists every raw file with its size and a correct SHA-256 (share format version 1), and the .blotshare holds no original; the shared
// library is editable (a locked figure arrives unlocked; the author's stays locked); names / comments / paths are absent by default and present with the tick;
// `every channel` off packs only the used channel; the zip option; a missing stored file gives the refusal (and `Share without them` drops it, listing what
// goes); `Cancel` (during the PDF and during the zip) and a full disk leave nothing behind; the UI wiring (every SH-1 place, the dialog's words).
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-share-create.js
import { app } from 'electron'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import yauzl from 'yauzl'
import Database from 'better-sqlite3'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { SCHEMA_VERSION } from '../src/main/db/schema'
import { commitImport } from '../src/main/import/importPipeline'
import { sha256Stream } from '../src/main/import/hash'
import { createAnnotation } from '../src/main/db/annotationRepository'
import { createBlankPanel, getPanelWithContents, insertCropIntoCell, lockFiguresForPackage } from '../src/main/db/figurePanelRepository'
import { createFolder, renameItem } from '../src/main/db/filesystemRepository'
import { handleImageOnImageDrop } from '../src/main/db/imageSetRepository'
import { resolveOriginalPathSync } from '../src/main/storage/originalFiles'
import { cancelShare, createShare, previewShare, ShareCancelled, type CreateShareArgs } from '../src/main/share/createShare'
import { isLayoutVisible } from '../src/shared/figureLayout'
import { FINISH_ENTRIES } from '../src/renderer/src/components/figures/finishMenu'
import { SHARE_EMAIL_TEXT, SHARE_FORMAT_VERSION, SHARE_JSON, shareCountsText, shareMissingText, type ShareManifest, type ShareTarget } from '../src/shared/shareTypes'
import type { ExportLayoutRecord } from '../src/shared/passport/passportTypes'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const read = (rel: string): string => fs.readFileSync(path.join(process.cwd(), rel), 'utf8')
const tmp = (p: string): string => fs.mkdtempSync(path.join(os.tmpdir(), p))
const CELL_W = 100
const SECRETS = ['SECRETUSER', 'SECRETCOMMENT', 'C:\\Users\\me\\blots']

function layoutOf(db: Database.Database, panelId: string): ExportLayoutRecord {
  const c = getPanelWithContents(db, panelId)!
  const groups = new Map(c.groups.map((g) => [g.id, g]))
  const rowIndex = new Map(c.rows.map((r, i) => [r.id, i]))
  const crops = c.cells
    .filter((x) => x.content_type === 'crop' && x.frame_height_px !== null && isLayoutVisible(x, groups))
    .map((x) => ({ cellId: x.id, rowIndex: rowIndex.get(x.row_id)!, columnStart: x.column_start, rect: { x: x.column_start * CELL_W, y: rowIndex.get(x.row_id)! * 60, width: CELL_W, height: x.frame_height_px! }, cellWidth: CELL_W, rendered: true, cropOutputPxPerFigureUnit: 3 }))
  return { scale: 3, bleedLeft: 0, bleedTop: 0, widthPx: 900, heightPx: 600, crops, mwLabels: [] }
}

function cellAt(db: Database.Database, panelId: string, column: number): { id: string; width: number } {
  const panel = db.prepare('SELECT column_widths_json FROM figure_panels WHERE id = ?').get(panelId) as { column_widths_json: string }
  const cell = db.prepare('SELECT fc.id FROM figure_cells fc JOIN figure_rows fr ON fr.id = fc.row_id WHERE fr.panel_id = ? AND fc.column_start = ? ORDER BY fr.row_order LIMIT 1').get(panelId, column) as { id: string }
  return { id: cell.id, width: (JSON.parse(panel.column_widths_json) as number[])[column] }
}

function unzip(zipPath: string): Promise<Map<string, Buffer>> {
  return new Promise((resolve, reject) => {
    const files = new Map<string, Buffer>()
    yauzl.open(zipPath, { lazyEntries: true }, (err, zip) => {
      if (err || !zip) return reject(err)
      zip.on('entry', (entry: yauzl.Entry) => {
        if (/\/$/.test(entry.fileName)) return zip.readEntry()
        zip.openReadStream(entry, (e2, stream) => {
          if (e2 || !stream) return reject(e2)
          const chunks: Buffer[] = []
          stream.on('data', (c: Buffer) => chunks.push(c))
          stream.on('end', () => {
            files.set(entry.fileName, Buffer.concat(chunks))
            zip.readEntry()
          })
        })
      })
      zip.on('end', () => resolve(files))
      zip.on('error', reject)
      zip.readEntry()
    })
  })
}

function walk(dir: string): string[] {
  const out: string[] = []
  const go = (d: string): void => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name)
      if (e.isDirectory()) go(p)
      else out.push(path.relative(dir, p).split(path.sep).join('/'))
    }
  }
  go(dir)
  return out.sort()
}

const sha = (b: Buffer): string => crypto.createHash('sha256').update(b).digest('hex')
const pdfPages = (b: Buffer): number => (b.toString('latin1').match(/\/Type\s*\/Page(?![s\w])/g) ?? []).length

function svgOf(label: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="120" viewBox="0 0 240 120"><rect x="0" y="0" width="240" height="20" fill="#dde8f5"/><text x="4" y="14" font-family="Arial" font-size="10" fill="#000000">${label}</text></svg>`
}

// the shared library, read from the .blotshare (written to a temporary file: better-sqlite3 opens files)
async function openShare(folder: string, name: string): Promise<{ manifest: ShareManifest; db: Database.Database; entries: string[]; dir: string }> {
  const files = await unzip(path.join(folder, `${name}.blotshare`))
  const dir = tmp('bs-273-unz-')
  fs.writeFileSync(path.join(dir, 'project.sqlite'), files.get('library/project.sqlite') ?? Buffer.alloc(0))
  const manifest = JSON.parse((files.get(SHARE_JSON) ?? Buffer.from('{}')).toString('utf8')) as ShareManifest
  return { manifest, db: new Database(path.join(dir, 'project.sqlite'), { readonly: true }), entries: [...files.keys()].sort(), dir }
}

function secretsIn(db: Database.Database): string[] {
  const hits: string[] = []
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>) {
    for (const row of db.prepare(`SELECT * FROM "${name}"`).all() as Array<Record<string, unknown>>) for (const v of Object.values(row)) if (typeof v === 'string') for (const s of SECRETS) if (v.includes(s)) hits.push(`${name}: ${s}`)
  }
  return [...new Set(hits)]
}

async function run(): Promise<void> {
  const userData = tmp('bs-273-userdata-')
  app.setPath('userData', userData)
  const root = tmp('bs-273-lib-')
  const src = tmp('bs-273-src-')
  const outBase = tmp('bs-273-out-')
  const cleanup = [userData, root, src, outBase]
  const db = openOrCreateProjectDatabase(root)
  try {
    // ---------------- the author's library
    const scans = createFolder(db, null).id
    renameItem(db, scans, 'Scans')
    const deeper = createFolder(db, scans).id
    renameItem(db, deeper, 'Day 2')
    const ids: Record<string, string> = {}
    const importOne = async (name: string, parent: string | null, seed: number): Promise<string> => {
      const f = path.join(src, `${name}.png`)
      const px = Buffer.alloc(64 * 40)
      for (let k = 0; k < px.length; k++) px[k] = (k * seed + 31) % 251
      await sharp(px, { raw: { width: 64, height: 40, channels: 1 } }).png().toFile(f)
      const r = await commitImport(db, root, [{ path: f, fileSizeBytes: fs.statSync(f).size, hash: await sha256Stream(f), mimeType: 'image/png' }], parent)
      if (r.importedCount !== 1) throw new Error(`import failed: ${name}`)
      return r.imageIds[0]
    }
    ids.actin = await importOne('Actin blot', null, 3)
    ids.perk = await importOne('pERK blot', null, 5)
    ids.ch1 = await importOne('Chan 1', null, 7)
    ids.ch2 = await importOne('Chan 2', null, 11)
    ids.scanA = await importOne('Scan A', scans, 13)
    ids.scanB = await importOne('Scan B', deeper, 17)
    const set = handleImageOnImageDrop(db, ids.ch2, ids.ch1)
    if (!set.ok || !set.createdSetId) throw new Error(`set not made: ${set.error}`)
    renameItem(db, set.createdSetId, 'Two channels')
    // private details on the Actin image: a folder in its file name, an acquisition with scanner user and comment
    db.prepare(
      `INSERT INTO acquisitions (id, source_kind, source_name, source_sha256, instrument_vendor, instrument_model, acquired_at, scan_user, scan_comment, scan_area_name, raw_metadata_text, imported_at)
       VALUES ('acqS', 'licor-zip', 'scan.zip', 'f00d', 'LI-COR', 'Odyssey', '2026-11-03T10:00:00+01:00', 'SECRETUSER', 'SECRETCOMMENT', 'Area 1', 'raw', '2026-11-04')`
    ).run()
    db.prepare("UPDATE images SET acquisition_id = 'acqS', original_filename = ? WHERE id = ?").run('C:\\Users\\me\\blots\\Actin blot.png', ids.actin)
    const crop = (imageId: string): string => createAnnotation(db, { imageId, tool: 'rectangle', geometry: { x: 4, y: 4, width: 50, height: 24, rotationDeg: 0 } }).id
    const cActin = crop(ids.actin)
    const cPerk = crop(ids.perk)
    const cCh1 = crop(ids.ch1)
    const papers = createFolder(db, null).id
    renameItem(db, papers, 'Paper figures')
    const fig1 = createBlankPanel(db, { parentId: papers, title: 'Figure 1', numLanes: 4, notes: '', tagNames: [] }).id
    insertCropIntoCell(db, cellAt(db, fig1, 1).id, cActin, cellAt(db, fig1, 1).width)
    insertCropIntoCell(db, cellAt(db, fig1, 2).id, cCh1, cellAt(db, fig1, 2).width)
    const fig2 = createBlankPanel(db, { parentId: papers, title: 'Figure 2', numLanes: 4, notes: '', tagNames: [] }).id
    insertCropIntoCell(db, cellAt(db, fig2, 1).id, cPerk, cellAt(db, fig2, 1).width)
    insertCropIntoCell(db, cellAt(db, fig2, 2).id, cActin, cellAt(db, fig2, 2).width)
    lockFiguresForPackage(db, [fig1]) // the author's figure is locked: the share must arrive unlocked
    const png = new Uint8Array(await sharp({ create: { width: 90, height: 60, channels: 3, background: '#ffffff' } }).png().toBuffer())
    const render = (id: string, title: string): CreateShareArgs['figures'][number] => ({ panelId: id, title, png, svg: svgOf(title), layout: layoutOf(db, id), failedCropCells: 0, sourceChangedSinceLock: false })
    const figuresFor = (list: Array<[string, string]>): CreateShareArgs['figures'] => list.map(([id, t]) => render(id, t))
    let outN = 0
    const share = async (target: ShareTarget, figures: CreateShareArgs['figures'], extra: Partial<CreateShareArgs> = {}): Promise<{ out: string; result: Awaited<ReturnType<typeof createShare>> }> => {
      const out = path.join(outBase, `o${++outN}`)
      fs.mkdirSync(out)
      const result = await createShare(db, root, { target, folder: out, figures, includeNames: false, everyChannel: true, zip: false, withoutMissing: false, appVersion: '0.3.4-test', pdfPageSize: 'figure', background: 'white', ...extra })
      return { out, result }
    }
    const today = new Date()
    const dateText = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`

    // ---------------- 1. one figure, the defaults
    log.push('1. one figure (defaults: names off, every channel on, no zip)')
    const p1 = previewShare(db, root, { kind: 'figures', figureIds: [fig1], name: 'Figure 1' }, true)
    check(p1.figureCount === 1 && p1.imageCount === 3 && p1.setCount === 1 && p1.missing.length === 0 && p1.sizeBytes > 0, `preview: 1 figure, 3 images (Actin + both channels), 1 set, a size (${shareCountsText(p1.figureCount, p1.imageCount, p1.setCount)})`)
    const s1 = await share({ kind: 'figures', figureIds: [fig1], name: 'Figure 1' }, figuresFor([[fig1, 'Figure 1']]))
    check(s1.result.folderName === `Figure 1 - shared ${dateText}` && fs.readdirSync(s1.out).length === 1, `the folder \`${s1.result.folderName}\` is the only thing in the destination (no temporary left)`)
    const tree1 = walk(s1.result.folderPath)
    log.push(`     tree: ${tree1.filter((f) => !f.includes('/source/')).join(', ')}`)
    check(tree1.includes('Figure 1.pdf') && tree1.includes('Figures/Figure 1.png') && tree1.includes('Figure 1.blotshare') && tree1.includes('README.txt'), 'Figure 1.pdf, Figures/Figure 1.png, Figure 1.blotshare and README.txt')
    check(tree1.some((f) => f.startsWith('Passport/Figure 1/') && f.endsWith('passport.json')), 'Passport/Figure 1/ holds the full passport (passport.json)')
    const raw1 = tree1.filter((f) => f.startsWith('Raw files/'))
    check(raw1.length === 3 && raw1.includes('Raw files/Actin blot.png') && raw1.includes('Raw files/Chan 1.png') && raw1.includes('Raw files/Chan 2.png'), `Raw files/ holds the 3 originals under readable names (${raw1.join(', ')})`)
    check(pdfPages(fs.readFileSync(path.join(s1.result.folderPath, 'Figure 1.pdf'))) === 1, 'the PDF has one page')
    const sh1 = await openShare(s1.result.folderPath, 'Figure 1')
    cleanup.push(sh1.dir)
    const m1 = sh1.manifest
    log.push(`     share.json (first raw file only): ${JSON.stringify({ ...m1, rawFiles: m1.rawFiles.slice(0, 1) })}`)
    check(m1.shareFormatVersion === SHARE_FORMAT_VERSION && SHARE_FORMAT_VERSION === 1 && typeof m1.shareId === 'string' && m1.shareId.length > 10 && m1.app.version === '0.3.4-test' && m1.schemaVersion === SCHEMA_VERSION && typeof m1.createdAt === 'string' && m1.sourceLibraryName === path.basename(root), 'share.json: share id, format 1, app version, schema version, created at, source library name')
    check(m1.counts.figures === 1 && m1.counts.images === 3 && m1.counts.imageSets === 1 && m1.counts.crops >= 2, `share.json counts (${JSON.stringify(m1.counts)})`)
    let shaOk = m1.rawFiles.length === 3
    for (const r of m1.rawFiles) {
      const bytes = fs.readFileSync(path.join(s1.result.folderPath, ...r.path.split('/')))
      if (sha(bytes) !== r.sha256 || bytes.length !== r.sizeBytes || r.sha256 !== r.contentHash) shaOk = false
    }
    check(shaOk, 'share.json lists every raw file with its size and a correct SHA-256 (= the image\'s content hash)')
    check(sh1.entries.every((e) => e === SHARE_JSON || e.startsWith('library/')) && !sh1.entries.some((e) => e.startsWith('library/assets/originals/')), `the .blotshare holds library/ and share.json only, no original (${sh1.entries.join(', ')})`)
    check((sh1.db.prepare('SELECT COUNT(*) AS n FROM figure_panels').get() as { n: number }).n === 1 && (sh1.db.prepare('SELECT COUNT(*) AS n FROM images').get() as { n: number }).n === 3, 'the shared library: 1 figure, 3 images')
    check((sh1.db.prepare('SELECT locked_at FROM figure_panels WHERE id = ?').get(fig1) as { locked_at: string | null }).locked_at === null, 'editable: the locked figure arrives unlocked')
    check((db.prepare('SELECT locked_at FROM figure_panels WHERE id = ?').get(fig1) as { locked_at: string | null }).locked_at !== null, 'the author\'s figure stays locked')
    check((sh1.db.prepare('SELECT COUNT(*) AS n FROM history').get() as { n: number }).n === 0, 'no history in the shared library')
    const hits1 = secretsIn(sh1.db)
    check(hits1.length === 0, `names, comments and paths are absent by default${hits1.length ? `: ${hits1.join('; ')}` : ''}`)
    check(!fs.readFileSync(path.join(s1.result.folderPath, 'README.txt'), 'utf8').includes('SECRET') && /Private details are left out/.test(fs.readFileSync(path.join(s1.result.folderPath, 'README.txt'), 'utf8')), 'README says private details are left out')
    sh1.db.close()

    // ---------------- 2. the ticks: names included, every channel off, zip
    log.push('2. names included, every channel off, the zip for email')
    const s2 = await share({ kind: 'figures', figureIds: [fig1], name: 'Figure 1' }, figuresFor([[fig1, 'Figure 1']]), { includeNames: true, everyChannel: false, zip: true })
    const sh2 = await openShare(s2.result.folderPath, 'Figure 1')
    cleanup.push(sh2.dir)
    const hits2 = secretsIn(sh2.db)
    check(SECRETS.every((s) => hits2.some((h) => h.endsWith(s))), `with the tick, the names, comments and paths are there (${hits2.join('; ')})`)
    check(sh2.manifest.rawFiles.length === 2 && sh2.manifest.everyChannel === false && sh2.manifest.includesNames === true, 'every channel off: only the used channel (2 raw files)')
    sh2.db.close()
    const zipPath = path.join(s2.out, `${s2.result.folderName}.zip`)
    check(s2.result.zipPath === zipPath && fs.existsSync(zipPath) && fs.readdirSync(s2.out).length === 2, 'the zip sits beside the folder, with the same name')
    const zipped = await unzip(zipPath)
    const folderFiles = walk(s2.result.folderPath)
    check(zipped.size === folderFiles.length && folderFiles.every((f) => zipped.has(`${s2.result.folderName}/${f}`)), `the zip holds the whole share folder (${zipped.size} files inside \`${s2.result.folderName}/\`)`)

    // ---------------- 3. a My Figures folder; 4. an album (its order)
    log.push('3. a My Figures folder; 4. an album')
    const s3 = await share({ kind: 'figureFolder', folderId: papers, name: 'Paper figures' }, figuresFor([[fig1, 'Figure 1'], [fig2, 'Figure 2']]))
    const tree3 = walk(s3.result.folderPath)
    check(s3.result.figureCount === 2 && tree3.includes('Figures/Figure 1.png') && tree3.includes('Figures/Figure 2.png') && tree3.includes('Paper figures.pdf'), 'the folder: 2 figures, 2 PNGs, Paper figures.pdf')
    check(pdfPages(fs.readFileSync(path.join(s3.result.folderPath, 'Paper figures.pdf'))) === 2, 'the PDF has 2 pages')
    check(tree3.filter((f) => f.startsWith('Raw files/')).length === 4, 'Raw files: Actin, pERK and both channels (4)')
    const sh3 = await openShare(s3.result.folderPath, 'Paper figures')
    cleanup.push(sh3.dir)
    check((sh3.db.prepare("SELECT COUNT(*) AS n FROM filesystem_items WHERE type = 'folder' AND name = 'Paper figures'").get() as { n: number }).n === 1, 'the folder path is kept in the shared library')
    sh3.db.close()
    const s4 = await share({ kind: 'figures', figureIds: [fig2, fig1], name: 'My album' }, figuresFor([[fig2, 'Figure 2'], [fig1, 'Figure 1']]))
    const sh4 = await openShare(s4.result.folderPath, 'My album')
    cleanup.push(sh4.dir)
    check(sh4.manifest.figures.map((f) => f.name).join(',') === 'Figure 2,Figure 1' && pdfPages(fs.readFileSync(path.join(s4.result.folderPath, 'My album.pdf'))) === 2, 'the album: 2 figures in the album\'s order')
    sh4.db.close()

    // ---------------- 5. an image set; 6. an image-browser folder
    log.push('5. an image set; 6. an image-browser folder')
    const s5 = await share({ kind: 'imageSet', setId: set.createdSetId, name: 'Two channels' }, [])
    const tree5 = walk(s5.result.folderPath)
    check(s5.result.figureCount === 0 && s5.result.imageCount === 2 && s5.result.setCount === 1, 'the set: 2 images, 1 set, no figure')
    check(!tree5.some((f) => f.endsWith('.pdf') || f.startsWith('Figures/') || f.startsWith('Passport/')) && tree5.filter((f) => f.startsWith('Raw files/')).length === 2, 'no PDF, Figures or Passport; 2 raw files')
    const s6 = await share({ kind: 'imageFolder', folderId: scans, name: 'Scans' }, [])
    const sh6 = await openShare(s6.result.folderPath, 'Scans')
    cleanup.push(sh6.dir)
    check(s6.result.imageCount === 2 && sh6.manifest.counts.folders === 2, `the image folder: 2 images (one in a subfolder), 2 folders (${JSON.stringify(sh6.manifest.counts)})`)
    const scanBParent = sh6.db.prepare('SELECT p.name FROM filesystem_items i JOIN filesystem_items p ON p.id = i.parent_id WHERE i.id = ?').get(ids.scanB) as { name: string } | undefined
    check(scanBParent?.name === 'Day 2', 'the subfolder structure is kept')
    sh6.db.close()
    const s7 = await share({ kind: 'images', imageIds: [ids.perk], name: 'pERK blot' }, [])
    check(s7.result.imageCount === 1 && walk(s7.result.folderPath).includes('Raw files/pERK blot.png'), 'one image: its raw file')

    // ---------------- 7. Cancel and a full disk leave nothing behind
    log.push('7. Cancel; not enough free space')
    for (const phase of ['Writing the PDF', 'Making the .zip file', 'Copying the raw files']) {
      const out = path.join(outBase, `cancel-${phase.split(' ')[0]}-${++outN}`)
      fs.mkdirSync(out)
      const jobId = crypto.randomUUID()
      let threw: unknown = null
      try {
        await createShare(db, root, { target: { kind: 'figures', figureIds: [fig1], name: 'Figure 1' }, folder: out, figures: figuresFor([[fig1, 'Figure 1']]), includeNames: false, everyChannel: true, zip: true, withoutMissing: false, appVersion: 'x', pdfPageSize: 'figure', background: 'white', jobId, onPhase: (p) => p === phase && cancelShare(jobId) })
      } catch (error) {
        threw = error
      }
      check(threw instanceof ShareCancelled && fs.readdirSync(out).length === 0, `Cancel during "${phase}": nothing is left in the destination`)
    }
    {
      const out = path.join(outBase, `full-${++outN}`)
      fs.mkdirSync(out)
      let reason = ''
      try {
        await createShare(db, root, { target: { kind: 'figures', figureIds: [fig1], name: 'Figure 1' }, folder: out, figures: [], includeNames: false, everyChannel: true, zip: false, withoutMissing: false, appVersion: 'x', pdfPageSize: 'figure', background: 'white', freeBytes: async () => 1000 })
      } catch (error) {
        reason = error instanceof Error ? error.message : String(error)
      }
      check(/^Not enough free space: Figure 1 needs .+; 1000 B is free\.$/.test(reason) && fs.readdirSync(out).length === 0, `a full disk is refused first (${reason})`)
    }

    // ---------------- 8. a missing stored file (SH-10)
    log.push('8. a missing stored file')
    const perkFile = resolveOriginalPathSync(root, ids.perk, (db.prepare('SELECT content_hash FROM images WHERE id = ?').get(ids.perk) as { content_hash: string }).content_hash)!
    fs.renameSync(perkFile, `${perkFile}.away`)
    const p8 = previewShare(db, root, { kind: 'figures', figureIds: [fig2], name: 'Figure 2' }, true)
    check(p8.missing.length === 1 && p8.missing[0].name === 'pERK blot.png', 'the preview names the image with no stored file')
    check(p8.dropped.some((d) => d.includes('pERK blot.png') && d.includes('1 crop')) && p8.dropped.some((d) => /^"Figure 2": \d+ cells? \(left empty\)$/.test(d)), `\`Share without them\` lists what goes (${p8.dropped.join(' | ')})`)
    let refusal = ''
    const out8 = path.join(outBase, `missing-${++outN}`)
    fs.mkdirSync(out8)
    try {
      await createShare(db, root, { target: { kind: 'figures', figureIds: [fig2], name: 'Figure 2' }, folder: out8, figures: figuresFor([[fig2, 'Figure 2']]), includeNames: false, everyChannel: true, zip: false, withoutMissing: false, appVersion: 'x', pdfPageSize: 'figure', background: 'white' })
    } catch (error) {
      refusal = error instanceof Error ? error.message : String(error)
    }
    check(refusal.startsWith(shareMissingText(1)) && refusal.includes('pERK blot.png') && shareMissingText(2) === '2 images have no stored file: Restore them first, or share without them.' && fs.readdirSync(out8).length === 0, `refused: "${refusal.split('\n')[0]}"; nothing written`)
    const s8 = await share({ kind: 'figures', figureIds: [fig2], name: 'Figure 2' }, figuresFor([[fig2, 'Figure 2']]), { withoutMissing: true })
    const sh8 = await openShare(s8.result.folderPath, 'Figure 2')
    cleanup.push(sh8.dir)
    check(!sh8.manifest.rawFiles.some((r) => r.imageId === ids.perk) && sh8.manifest.leftOut.length > 0 && (sh8.db.prepare('SELECT COUNT(*) AS n FROM images WHERE id = ?').get(ids.perk) as { n: number }).n === 0, 'shared without it: no raw file, no image row; share.json lists what was left out')
    const cells8 = sh8.db.prepare("SELECT a.image_id FROM figure_cells c JOIN figure_rows r ON r.id = c.row_id JOIN annotations a ON a.id = c.crop_annotation_id WHERE r.panel_id = ? AND c.content_type = 'crop'").all(fig2) as Array<{ image_id: string }>
    check(cells8.length === 1 && cells8[0].image_id === ids.actin, 'the cell that showed the missing crop is empty; the Actin cell stays')
    sh8.db.close()
    fs.renameSync(`${perkFile}.away`, perkFile)

    // ---------------- 9. the author's library and the UI
    log.push('9. the UI wiring')
    check(FINISH_ENTRIES.some((e) => e.id === 'share' && e.label === 'Share' && !e.inPackage), 'Finish ▾ lists `Share` (hidden in a review package)')
    const panelList = read('src/renderer/src/components/figures/PanelList.tsx')
    check(/kind: 'figureFolder'/.test(panelList) && /kind: 'figures', figureIds: \[item\.id\]/.test(panelList), 'My Figures: a figure and a folder')
    const tree = read('src/renderer/src/components/filesystem/TreeRow.tsx')
    check(/kind: 'images'/.test(tree) && /kind: 'imageSet'/.test(tree) && /kind: 'imageFolder'/.test(tree), 'the image browser: an image, an image set, a folder')
    check(/onShare=\{\(album\)/.test(read('src/renderer/src/components/gallery/GalleryView.tsx')) && /label: 'Share'/.test(read('src/renderer/src/components/gallery/GalleryView.tsx')) && /onShare/.test(read('src/renderer/src/components/gallery/GallerySelectionBar.tsx')) && /label: 'Share'/.test(read('src/renderer/src/components/gallery/GalleryAlbums.tsx')), 'the Gallery: a card, the selection bar and an album')
    const dialog = read('src/renderer/src/components/share/ShareDialog.tsx')
    check(/SHARE_EMAIL_TEXT/.test(dialog) && /SHARE_EMAIL_LIMIT_BYTES/.test(dialog) && SHARE_EMAIL_TEXT.startsWith('Too big for most email') && /Show in File Explorer/.test(dialog) && /Save to/.test(dialog) && /isViewOnlyNow\(\)/.test(dialog) && /\.paused/.test(dialog), 'the dialog: the 25 MB line, Save to, the done toast, refused in a package and while paused')
    check(/<ShareHost \/>/.test(read('src/renderer/src/App.tsx')) && /share:create/.test(read('src/preload/index.ts')), 'the dialog is mounted once; the preload exposes it')
    check(/isViewOnly\(\)/.test(read('src/main/ipc/shareIpc.ts')) && /isPaused\(\)/.test(read('src/main/ipc/shareIpc.ts')), 'main refuses too (view only, paused)')
    check(shareCountsText(2, 9, 3) === '2 figures, 9 images, 3 image sets' && shareCountsText(1, 1, 0) === '1 figure, 1 image', 'the counts line reads `2 figures, 9 images, 3 image sets`')
  } finally {
    db.close()
    for (const d of cleanup) {
      try {
        fs.rmSync(d, { recursive: true, force: true })
      } catch {
        // Electron still holds its userData files: the temporary folder stays
      }
    }
  }
}

app.on('window-all-closed', () => undefined) // the hidden print window opens and closes; that must not end the test
void app.whenReady().then(async () => {
  try {
    await run()
  } catch (error) {
    failures++
    log.push(`  FAIL threw: ${error instanceof Error ? error.stack ?? error.message : String(error)}`)
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-share-create: all checks passed' : `verify-share-create: ${failures} FAILED`)
  app.exit(failures === 0 ? 0 : 1)
})
