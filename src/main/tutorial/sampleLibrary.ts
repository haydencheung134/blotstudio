// Prompt 181 (spec Rev 277 TU-1) - the tutorial's sample library: synthetic blots drawn here, in code, never read from disk. Electron-free so the verify
// script drives it. The blot drawing is a small port of the dev-only generator (scripts/dev/synth-library.ts `field`), which the app cannot ship.
// Everything goes through the real repositories (commitImport, createAnnotation, updateAnnotation, createBlankPanel: mutate() / mutateMany()), so the sample
// is an ordinary library; its seeding steps are in its undo history.
import fs from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'
import type Database from 'better-sqlite3'
import { openOrCreateProjectDatabase } from '../db/connection'
import { commitImport } from '../import/importPipeline'
import { sha256Stream } from '../import/hash'
import { createAnnotation, updateAnnotation } from '../db/annotationRepository'
import { createBlankPanel } from '../db/figurePanelRepository'
import type { CommitImportFile } from '../../shared/importTypes'
import { SAMPLE_CROP_PROTEIN, SAMPLE_DUPLICATE_FILE, SAMPLE_FIGURE_TITLE, SAMPLE_FOLDER_NAME, SAMPLE_REFUSED_FILE, SAMPLE_REFUSED_TEXT, SAMPLE_SET_CHANNELS, SAMPLE_SET_NAME, SAMPLE_ROW_A, sampleRowRect } from '../../shared/tutorialSample'
import {
  sampleBlotPixels, SAMPLE_CONTENT_HEIGHT, SAMPLE_CONTENT_WIDTH, SAMPLE_FOLDER_SPEC, SAMPLE_HEIGHT, SAMPLE_IMPORTED, SAMPLE_LANES, SAMPLE_MARGIN_X, SAMPLE_MARGIN_Y, SAMPLE_SET_SPECS, SAMPLE_TO_IMPORT, SAMPLE_WIDTH, type SampleBlotSpec
} from './samplePixels'
import { commitChannelFolder } from '../import/folderAcquisition'
import { createFolder, renameItem } from '../db/filesystemRepository'

export * from './samplePixels'

export async function writeSampleBlot(dir: string, spec: SampleBlotSpec): Promise<string> {
  const file = path.join(dir, spec.fileName)
  const raw = Buffer.from(sampleBlotPixels(spec))
  await sharp(raw, { raw: { width: SAMPLE_WIDTH, height: SAMPLE_HEIGHT, channels: 1 } }).toColourspace('b-w').png().toFile(file) // a one-channel (greyscale) PNG, like a scanner's
  return file
}

// Prompt 206 (TU-22): a channel TIFF, uncompressed (the project's TIFF reader decodes it without a fallback), one channel of a scan
export async function writeSampleTiff(dir: string, spec: SampleBlotSpec): Promise<string> {
  const file = path.join(dir, spec.fileName)
  const raw = Buffer.from(sampleBlotPixels(spec))
  await sharp(raw, { raw: { width: SAMPLE_WIDTH, height: SAMPLE_HEIGHT, channels: 1 } }).toColourspace('b-w').tiff({ compression: 'none' }).toFile(file)
  return file
}

export interface SampleLibrary {
  root: string // the library folder
  filesDir: string // the files the import step imports
  imageIds: string[] // SAMPLE_IMPORTED, in order
  cropId: string // the labelled crop on blot A
  panelId: string // the empty sample figure
  // Prompt 206 (TU-22): the folder holding one picture, the picture, the image set and its two channels, all imported up front
  folderId: string
  folderImageId: string
  setId: string
  setImageIds: string[] // the channels, in channel order (700, 800)
}

// Builds a NEW sample library in `root` (which must not exist or be empty) and the import step's files in `filesDir`. The database is left closed.
export async function buildSampleLibrary(root: string, filesDir: string): Promise<SampleLibrary> {
  if (fs.existsSync(root) && fs.readdirSync(root).length > 0) throw new Error(`The sample library folder is not empty: ${root}`)
  fs.mkdirSync(filesDir, { recursive: true })
  for (const spec of SAMPLE_TO_IMPORT) await writeSampleBlot(filesDir, spec)
  fs.writeFileSync(path.join(filesDir, SAMPLE_REFUSED_FILE), SAMPLE_REFUSED_TEXT) // Prompt 206 (TU-22): a file the app refuses, for the `A file it cannot read` step
  await writeSampleBlot(filesDir, { ...SAMPLE_IMPORTED[0], fileName: SAMPLE_DUPLICATE_FILE }) // Prompt 219 (TU-50): the same picture as blot A, so the strip marks it `possible duplicate`
  const staging = path.join(path.dirname(root), 'staging')
  fs.rmSync(staging, { recursive: true, force: true })
  fs.mkdirSync(staging, { recursive: true })
  const db: Database.Database = openOrCreateProjectDatabase(root, { backup: false })
  try {
    const files: CommitImportFile[] = []
    for (const spec of SAMPLE_IMPORTED) {
      const file = await writeSampleBlot(staging, spec)
      files.push({ path: file, fileSizeBytes: fs.statSync(file).size, hash: await sha256Stream(file), mimeType: 'image/png' })
    }
    const result = await commitImport(db, root, files, null)
    if (result.failed.length > 0 || result.imageIds.length !== SAMPLE_IMPORTED.length) throw new Error(`The sample blots could not be imported: ${JSON.stringify(result.failed)}`)
    // Prompt 216 (SL-5): the sample crop holds the whole band row of blot A (every band, ends included, with SAMPLE_SPARE to spare)
    const row = sampleRowRect(SAMPLE_ROW_A)
    const crop = createAnnotation(db, {
      imageId: result.imageIds[0],
      tool: 'rectangle',
      geometry: { x: SAMPLE_MARGIN_X + row.x0 * SAMPLE_CONTENT_WIDTH, y: SAMPLE_MARGIN_Y + row.y0 * SAMPLE_CONTENT_HEIGHT, width: (row.x1 - row.x0) * SAMPLE_CONTENT_WIDTH, height: (row.y1 - row.y0) * SAMPLE_CONTENT_HEIGHT, rotationDeg: 0 }
    })
    updateAnnotation(db, crop.id, { proteinName: SAMPLE_CROP_PROTEIN })
    const panel = createBlankPanel(db, { parentId: null, title: SAMPLE_FIGURE_TITLE, numLanes: SAMPLE_LANES, notes: '', tagNames: [] })
    // Prompt 206 (TU-22): a library folder with one picture in it (made the way the app makes one: a folder, then an import into it)
    const folder = createFolder(db, null)
    renameItem(db, folder.id, SAMPLE_FOLDER_NAME)
    const folderFile = await writeSampleBlot(staging, SAMPLE_FOLDER_SPEC)
    const folderImport = await commitImport(db, root, [{ path: folderFile, fileSizeBytes: fs.statSync(folderFile).size, hash: await sha256Stream(folderFile), mimeType: 'image/png' }], folder.id)
    if (folderImport.failed.length > 0 || folderImport.imageIds.length !== 1) throw new Error(`The sample folder picture could not be imported: ${JSON.stringify(folderImport.failed)}`)
    // Prompt 206 (TU-22): an image set, made by the channel-folder path (a folder of same-size TIFFs with one shared stem); the folder is staging only, as the other pictures are
    const setDir = path.join(staging, SAMPLE_SET_NAME)
    fs.mkdirSync(setDir, { recursive: true })
    for (const spec of SAMPLE_SET_SPECS) await writeSampleTiff(setDir, spec)
    const setCommit = await commitChannelFolder(db, root, setDir, { scanAreas: [{ channels: [] }] }, null)
    if (!setCommit.ok || setCommit.createdSetIds.length !== 1 || setCommit.createdImageIds.length !== SAMPLE_SET_CHANNELS.length) throw new Error(`The sample image set could not be made: ${setCommit.error ?? JSON.stringify(setCommit.failed)}`)
    return {
      root,
      filesDir,
      imageIds: result.imageIds,
      cropId: crop.id,
      panelId: panel.id,
      folderId: folder.id,
      folderImageId: folderImport.imageIds[0],
      setId: setCommit.createdSetIds[0],
      setImageIds: setCommit.createdImageIds
    }
  } finally {
    db.close()
    fs.rmSync(staging, { recursive: true, force: true })
  }
}
