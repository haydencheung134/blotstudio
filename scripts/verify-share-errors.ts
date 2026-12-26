// Prompt 275 (spec Rev 326 SH-8, SH-9, SH-12) - the checks before a share is added, and a share made by a newer app. SYNTHETIC libraries in temporary folders only
// (never a user library; userData is a temporary folder too). Library A shares a figure (createShare); library B is where it is added (openShare / addShare):
//   SH-9: one case per message: a changed raw file, a missing one, a file still only in OneDrive's cloud (test hook), too little free space (test hook), a zip
//         with `../` paths (and a share.json path leaving the folder), an unpacked size over the cap (honest and lying sizes), a database with a trigger.
//         Each adds nothing to B (every table and the originals folder unchanged) and leaves no temporary folder.
//   SH-8: a share stamped with a newer schema and share format, holding an unknown table and an unknown column, is not migrated; the known parts are added and
//         the dialog line lists the rest. A review package keeps RP-7's refusal of a newer database.
//   SH-12: electron-builder's own config loader reads electron-builder.yml (no build): both file types are associated, with their descriptions; the command line
//         keeps them; `.blotshare` and `.blotreview` are routed, never imported.
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-share-errors.js
import { app } from 'electron'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import Database from 'better-sqlite3'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { SCHEMA_VERSION } from '../src/main/db/schema'
import { commitImport } from '../src/main/import/importPipeline'
import { sha256Stream } from '../src/main/import/hash'
import { createAnnotation } from '../src/main/db/annotationRepository'
import { createBlankPanel, insertCropIntoCell } from '../src/main/db/figurePanelRepository'
import { createShare } from '../src/main/share/createShare'
import { addShare, closeShare, inspectShare, isCloudFileError, openShare, ShareAddRefusal, type OpenedShare, type ShareCheckHooks } from '../src/main/share/addShare'
import { extractAll } from '../src/main/reviewPackage/openPackage'
import { checkPackageDatabase } from '../src/main/reviewPackage/packageDbCheck'
import { listFiles, writeZip } from '../src/main/reviewPackage/createPackage'
import { originalsDir } from '../src/main/storage/originalFiles'
import { filesFromCommandLine } from '../src/main/openFiles/openFileQueue'
import { appFileKind, APP_FILE_TYPES, isRegisteredExtension } from '../src/shared/fileAssociations'
import { buildZip } from './helpers/zipBuilder'
import { NOT_A_SHARE_TEXT, SHARE_JSON, shareCloudOnlyText, shareIncompleteText, shareNewerLeftOutText, shareUnpackLimit } from '../src/shared/shareTypes'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const tmp = (p: string): string => fs.mkdtempSync(path.join(os.tmpdir(), p))
const TABLES = ['filesystem_items', 'images', 'annotations', 'tags', 'filesystem_image_tags', 'figure_panel_tags', 'figure_panels', 'figure_rows', 'figure_cells', 'panel_shapes', 'acquisitions', 'shared_from']
const counts = (db: Database.Database): string => TABLES.map((t) => `${t}=${(db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n}`).join(' ')
const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e))

async function run(): Promise<void> {
  const userData = tmp('bs-275-userdata-')
  app.setPath('userData', userData)
  const rootA = tmp('bs-275-libA-')
  const rootB = tmp('bs-275-libB-')
  const src = tmp('bs-275-src-')
  const work = tmp('bs-275-work-')
  const cleanup = [userData, rootA, rootB, src, work]
  const a = openOrCreateProjectDatabase(rootA)
  const b = openOrCreateProjectDatabase(rootB)
  try {
    // ---------------- library A: two images, a figure with a crop of each; its share folder (Prompt 273's writer)
    const importOne = async (name: string, seed: number): Promise<string> => {
      const f = path.join(src, `${name}.png`)
      const px = Buffer.alloc(60 * 40)
      for (let k = 0; k < px.length; k++) px[k] = (k * seed + 17) % 251
      await sharp(px, { raw: { width: 60, height: 40, channels: 1 } }).png().toFile(f)
      const r = await commitImport(a, rootA, [{ path: f, fileSizeBytes: fs.statSync(f).size, hash: await sha256Stream(f), mimeType: 'image/png' }], null)
      if (r.importedCount !== 1) throw new Error(`import failed: ${name}`)
      return r.imageIds[0]
    }
    const actin = await importOne('Actin blot', 3)
    const tubulin = await importOne('Tubulin blot', 7)
    const fig = createBlankPanel(a, { parentId: null, title: 'Figure 1', numLanes: 3, notes: '', tagNames: [] }).id
    const cellAt = (column: number): { id: string; width: number } => {
      const panel = a.prepare('SELECT column_widths_json FROM figure_panels WHERE id = ?').get(fig) as { column_widths_json: string }
      const cell = a.prepare('SELECT fc.id FROM figure_cells fc JOIN figure_rows fr ON fr.id = fc.row_id WHERE fr.panel_id = ? AND fc.column_start = ? ORDER BY fr.row_order LIMIT 1').get(fig, column) as { id: string }
      return { id: cell.id, width: (JSON.parse(panel.column_widths_json) as number[])[column] }
    }
    insertCropIntoCell(a, cellAt(1).id, createAnnotation(a, { imageId: actin, tool: 'rectangle', geometry: { x: 4, y: 4, width: 40, height: 20, rotationDeg: 0 } }).id, cellAt(1).width)
    insertCropIntoCell(a, cellAt(2).id, createAnnotation(a, { imageId: tubulin, tool: 'rectangle', geometry: { x: 6, y: 8, width: 40, height: 20, rotationDeg: 0 } }).id, cellAt(2).width)
    const stub = new Uint8Array(await sharp({ create: { width: 90, height: 60, channels: 3, background: '#ffffff' } }).png().toBuffer())
    const made = await createShare(a, rootA, {
      target: { kind: 'figures', figureIds: [fig], name: 'Figure 1' },
      folder: fs.mkdtempSync(path.join(work, 'made-')),
      figures: [{ panelId: fig, title: 'Figure 1', png: stub, svg: '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>', layout: null, failedCropCells: 0, sourceChangedSinceLock: false }],
      includeNames: true,
      everyChannel: true,
      zip: false,
      withoutMissing: false,
      appVersion: '0.3.4-test',
      pdfPageSize: 'figure',
      background: 'white'
    })
    const original = made.folderPath
    const shareFileName = fs.readdirSync(original).find((n) => n.endsWith('.blotshare'))!
    const rawNames = fs.readdirSync(path.join(original, 'Raw files')).sort()
    check(rawNames.length === 2, `the share holds 2 raw files (${rawNames.join(', ')})`)

    let copyN = 0
    const copyShare = (): string => {
      const dest = path.join(work, `copy-${++copyN}`, path.basename(original))
      fs.cpSync(original, dest, { recursive: true })
      return dest
    }
    // the cut-down library of a share, edited and packed again (the review package's zip writer)
    const repack = async (folder: string, edit: (stage: string) => void): Promise<void> => {
      const stage = fs.mkdtempSync(path.join(work, 'repack-'))
      const zipPath = path.join(folder, shareFileName)
      await extractAll(zipPath, stage)
      edit(stage)
      fs.rmSync(zipPath)
      await writeZip(stage, await listFiles(stage), zipPath)
      fs.rmSync(stage, { recursive: true, force: true })
    }

    const before = counts(b)
    const storedBefore = (): number => (fs.existsSync(originalsDir(rootB)) ? fs.readdirSync(originalsDir(rootB)).length : 0)
    const filesBefore = storedBefore()
    // one case: open (into its own temporary base), add, expect the refusal; nothing added, no temporary folder left
    const refusedCase = async (label: string, folderOrFile: string, expected: (message: string) => boolean, hooks?: ShareCheckHooks): Promise<string> => {
      const base = fs.mkdtempSync(path.join(work, 'stage-'))
      let message = '(not refused)'
      let opened: OpenedShare | null = null
      try {
        opened = await openShare(folderOrFile, base)
        await addShare(b, rootB, opened, { intoFolderId: null, hooks })
      } catch (e) {
        message = e instanceof ShareAddRefusal ? e.message : `unexpected ${errText(e)}`
      } finally {
        if (opened) await closeShare(opened.token)
      }
      check(expected(message), `${label}: "${message}"`)
      check(counts(b) === before && storedBefore() === filesBefore, `${label}: nothing was added (every table and the originals folder as before)`)
      check(fs.readdirSync(base).length === 0, `${label}: no temporary folder is left`)
      return message
    }

    log.push('SH-9 the checks before anything is written')
    {
      const f = copyShare()
      fs.appendFileSync(path.join(f, 'Raw files', rawNames[0]), Buffer.from('changed'))
      await refusedCase('a changed raw file', f, (m) => m === shareIncompleteText([`Raw files/${rawNames[0]}`]))
    }
    {
      const f = copyShare()
      fs.rmSync(path.join(f, 'Raw files', rawNames[1]))
      await refusedCase('a missing raw file', f, (m) => m === shareIncompleteText([`Raw files/${rawNames[1]} (missing)`]))
    }
    {
      const f = copyShare()
      fs.appendFileSync(path.join(f, 'Raw files', rawNames[0]), Buffer.from('x'))
      fs.rmSync(path.join(f, 'Raw files', rawNames[1]))
      await refusedCase('two files wrong: both listed', f, (m) => m.startsWith('This share is incomplete or changed: 2 files do not match (') && m.includes(rawNames[0]) && m.includes(`${rawNames[1]} (missing)`))
    }
    {
      const f = copyShare()
      await refusedCase('a file still in the cloud (test hook)', f, (m) => m === shareCloudOnlyText(rawNames[1]), { cloudOnly: (p) => path.basename(p) === rawNames[1] })
      check(isCloudFileError(Object.assign(new Error('x'), { code: 'UNKNOWN', errno: -4094 })) === (process.platform === 'win32') && isCloudFileError(new Error('The cloud file provider is not running.')) && !isCloudFileError(Object.assign(new Error('x'), { code: 'ENOENT' })), 'cloud-file errors are told from ordinary ones')
    }
    {
      const f = copyShare()
      await refusedCase('too little free space (test hook)', f, (m) => /^Not enough free space: Figure 1 needs \d+(\.\d)? (B|KB|MB); 1000 B is free\.$/.test(m), { freeBytes: async () => 1000 })
    }
    {
      const dir = path.join(work, 'evil - shared 2026-12-21')
      fs.mkdirSync(dir)
      const evil = path.join(dir, 'evil.blotshare')
      fs.writeFileSync(evil, buildZip([{ name: SHARE_JSON, data: Buffer.from('{}') }, { name: '../escaped.txt', data: Buffer.from('out') }]))
      await refusedCase('a zip with ../ paths', evil, (m) => m === NOT_A_SHARE_TEXT)
      check(!fs.existsSync(path.join(work, 'escaped.txt')) && !fs.existsSync(path.join(dir, 'escaped.txt')), 'nothing was written outside the temporary folder')
    }
    {
      const f = copyShare()
      await repack(f, (stage) => {
        const j = JSON.parse(fs.readFileSync(path.join(stage, SHARE_JSON), 'utf8')) as { rawFiles: Array<{ path: string }> }
        j.rawFiles[0].path = '../../outside.png'
        fs.writeFileSync(path.join(stage, SHARE_JSON), JSON.stringify(j))
      })
      await refusedCase('share.json naming a file outside the folder', f, (m) => m === NOT_A_SHARE_TEXT)
    }
    {
      const dir = path.join(work, 'big - shared 2026-12-21')
      fs.mkdirSync(dir)
      const big = path.join(dir, 'big.blotshare')
      const zeros = Buffer.alloc(40 * 1024 * 1024)
      fs.writeFileSync(big, buildZip([{ name: SHARE_JSON, data: Buffer.from('{}') }, { name: 'library/project.sqlite', data: zeros, method: 8 }]))
      const size = fs.statSync(big).size
      check(shareUnpackLimit(size) < zeros.length, `the cap: ${shareUnpackLimit(size)} bytes for a ${size}-byte zip (20 times, at least 16 MB, at most 50 GB)`)
      await refusedCase('an oversized unpack (honest sizes)', big, (m) => m === NOT_A_SHARE_TEXT)
      const liar = path.join(dir, 'liar.blotshare')
      fs.writeFileSync(liar, buildZip([{ name: SHARE_JSON, data: Buffer.from('{}') }, { name: 'library/project.sqlite', data: zeros, method: 8, declaredUncompressed: 1000 }]))
      await refusedCase('an oversized unpack (the zip lies about its size)', liar, (m) => m === NOT_A_SHARE_TEXT)
    }
    {
      const f = copyShare()
      await repack(f, (stage) => {
        const db = new Database(path.join(stage, 'library', 'project.sqlite'))
        db.exec("CREATE TRIGGER bs_evil AFTER INSERT ON tags BEGIN UPDATE tags SET name = 'x'; END")
        db.close()
      })
      await refusedCase('a database with a trigger', f, (m) => m === NOT_A_SHARE_TEXT)
    }
    {
      const f = copyShare()
      await repack(f, (stage) => {
        const db = new Database(path.join(stage, 'library', 'project.sqlite'))
        db.exec('CREATE VIEW bs_view AS SELECT * FROM tags')
        db.close()
      })
      await refusedCase('a database with a view', f, (m) => m === NOT_A_SHARE_TEXT)
    }
    check(counts(b) === before, 'B is untouched by every refused case')

    log.push('SH-8 a share made by a newer app')
    {
      const f = copyShare()
      await repack(f, (stage) => {
        const db = new Database(path.join(stage, 'library', 'project.sqlite'))
        db.exec("CREATE TABLE lane_notes (id TEXT PRIMARY KEY, note TEXT); INSERT INTO lane_notes VALUES ('a', 'one'), ('b', 'two')")
        db.exec('ALTER TABLE images ADD COLUMN exposure_note TEXT')
        db.pragma(`user_version = ${SCHEMA_VERSION + 1}`)
        db.close()
        const j = JSON.parse(fs.readFileSync(path.join(stage, SHARE_JSON), 'utf8')) as Record<string, unknown>
        j.shareFormatVersion = 2
        j.schemaVersion = SCHEMA_VERSION + 1
        j.app = { name: 'BlotStudio', version: '0.9.0' }
        fs.writeFileSync(path.join(stage, SHARE_JSON), JSON.stringify(j))
      })
      const reviewCheck = (dbPath: string): string => {
        const c = checkPackageDatabase(dbPath)
        return c.ok ? 'ok' : c.kind
      }
      const base = fs.mkdtempSync(path.join(work, 'stage-'))
      const opened = await openShare(f, base)
      const dbPath = path.join(opened.libRoot, 'project.sqlite')
      check(reviewCheck(dbPath) === 'newer', 'a review package with this database is still refused as newer (RP-7 kept)')
      check(opened.newer && opened.schemaVersion === SCHEMA_VERSION + 1, `opened as newer (schema ${opened.schemaVersion}), not refused`)
      const p = inspectShare(b, opened)
      log.push(`  left-out line: ${p.newerLine}`)
      const leftOut = ['column "images.exposure_note"', 'table "lane_notes" (2 rows)']
      check(p.newer && p.newerLine === shareNewerLeftOutText('0.9.0', leftOut), 'the dialog lists what is left out (the unknown column and table)')
      const added = await addShare(b, rootB, opened, { intoFolderId: null })
      const probe = new Database(dbPath, { readonly: true })
      const userVersion = Number(probe.pragma('user_version', { simple: true }))
      probe.close()
      await closeShare(opened.token)
      check(userVersion === SCHEMA_VERSION + 1, 'the share\'s library was not migrated (still the newer version)')
      check(added.figureIds.length === 1 && added.imageIds.length === 2, `the known parts are added: 1 figure, 2 images (${added.rowCount} rows)`)
      check(b.prepare("SELECT 1 FROM sqlite_master WHERE name = 'lane_notes'").get() === undefined && !(b.prepare('PRAGMA table_info(images)').all() as Array<{ name: string }>).some((c) => c.name === 'exposure_note'), 'B gains no unknown table or column')
      check(Number(b.pragma('user_version', { simple: true })) === SCHEMA_VERSION && b.pragma('integrity_check', { simple: true }) === 'ok' && (b.prepare('PRAGMA foreign_key_check').all() as unknown[]).length === 0, 'B stays at its own version and passes both checks')
      check(fs.readdirSync(base).length === 0, 'no temporary folder is left')
      check(Array.isArray(added.fonts) && Array.isArray(added.experimental) && added.experimental.length === 0, `SH-11: the add reports the figure fonts (${added.fonts.join(', ') || 'none stored'}) and no experimental format`)
    }

    log.push('SH-12 the file types')
    const load = createRequire(__filename) // electron-builder's own modules, read as they are (CommonJS, no types)
    const builderConfig = load('app-builder-lib/out/util/config/config') as {
      getConfig: (projectDir: string, configPath: string | null, configFromOptions: unknown) => Promise<{ fileAssociations?: Array<{ ext: string | string[]; name?: string; description?: string }> }>
      validateConfiguration: (config: unknown, debugLogger: unknown) => Promise<void>
    }
    const { DebugLogger } = load('builder-util') as { DebugLogger: new (enabled: boolean) => unknown }
    const projectDir = path.join(__dirname, '../..')
    const config = await builderConfig.getConfig(projectDir, path.join(projectDir, 'electron-builder.yml'), null)
    let valid = true
    try {
      await builderConfig.validateConfiguration(config, new DebugLogger(false))
    } catch (e) {
      valid = false
      log.push(`  config error: ${errText(e)}`)
    }
    check(valid, "electron-builder's own loader reads and validates electron-builder.yml (no build)")
    for (const t of APP_FILE_TYPES) {
      const assoc = (config.fileAssociations ?? []).find((x) => x.ext === t.ext)
      check(assoc !== undefined && assoc.description === t.description && assoc.name === `BlotStudio.${t.ext}`, `.${t.ext} is associated: "${assoc?.description}"`)
    }
    const pkg = JSON.parse(fs.readFileSync(path.join(projectDir, 'package.json'), 'utf8')) as { version: string; license: string; build?: unknown }
    const lock = JSON.parse(fs.readFileSync(path.join(projectDir, 'package-lock.json'), 'utf8')) as { version: string; packages: Record<string, { version?: string; license?: string }> }
    // version-agnostic since the 0.3.5 bump: each installer bumps the number, so the check is that the three places agree on a plain x.y.z (A-4)
    check(/^\d+\.\d+\.\d+$/.test(pkg.version) && lock.version === pkg.version && lock.packages[''].version === pkg.version && pkg.license === 'GPL-3.0-only' && lock.packages[''].license === 'GPL-3.0-only', `version ${pkg.version} the same in package.json, package-lock.json and its packages[""] (A-4); the license line kept`)
    const dir = tmp('bs-275-argv-')
    cleanup.push(dir)
    for (const n of ['a.blotshare', 'b.blotreview', 'c.gel']) fs.writeFileSync(path.join(dir, n), 'x')
    const files = filesFromCommandLine(['BlotStudio.exe', 'a.blotshare', 'b.blotreview', 'c.gel'], { workingDirectory: dir, skip: 1, isFile: (p) => fs.existsSync(p) })
    check(files.length === 3 && isRegisteredExtension('.BLOTSHARE') && isRegisteredExtension('blotreview'), 'a double-click passes .blotshare and .blotreview on the command line into the queue')
    check(appFileKind(files[0]) === 'share' && appFileKind(files[1]) === 'review' && appFileKind(files[2]) === null, 'the queue routes them: .blotshare -> the add dialog, .blotreview -> the review package; a scan is imported as before')
    const ipcSrc = fs.readFileSync(path.join(projectDir, 'src/main/ipc/openFilesIpc.ts'), 'utf8')
    check(/kind === 'share'\) \{\s*requestAddShare\(file\)/.test(ipcSrc) && /openReviewPackageFile\(file\)/.test(ipcSrc) && /queue\.take\(\)\.filter\(\(f\) => !routeAppFile\(f\)\)/.test(ipcSrc), 'openFilesIpc routes them (never to the import question)')
  } finally {
    a.close()
    b.close()
    for (const d of cleanup) {
      try {
        fs.rmSync(d, { recursive: true, force: true })
      } catch {
        // Electron still holds its userData files: the temporary folder stays
      }
    }
  }
}

app.on('window-all-closed', () => undefined)
void app.whenReady().then(async () => {
  try {
    await run()
  } catch (error) {
    failures++
    log.push(`  FAIL threw: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`)
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-share-errors: all checks passed' : `verify-share-errors: ${failures} FAILED`)
  app.exit(failures === 0 ? 0 : 1)
})
