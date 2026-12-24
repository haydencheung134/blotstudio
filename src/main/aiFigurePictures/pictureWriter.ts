// Prompt 234 (spec 10D AI-21) - the APP's writer of the figure pictures for the AI assistant (the server never imports this file). Only in the user-data folder, never in a
// library. Each file is written to a temp name and renamed (atomic); the PNG goes first and the JSON note last, so a note always describes a whole picture.
import fs from 'node:fs'
import path from 'node:path'
import { libraryPicturesDir, picturePaths, picturesRoot, safeFigureId, type FigurePictureMeta } from './pictureFiles'

function writeAtomic(target: string, data: Buffer | string): void {
  const temp = `${target}.${process.pid}.${Date.now()}.tmp`
  try {
    fs.writeFileSync(temp, data)
    fs.renameSync(temp, target)
  } catch (error) {
    fs.rmSync(temp, { force: true })
    throw error
  }
}

// Prompt 263 (FL-3): `large` (the same drawing at up to 4096 px) is written beside it, before the note; without one, an older large file goes
export function writeFigurePicture(userData: string, libraryRoot: string, meta: FigurePictureMeta, png: Buffer, large?: Buffer): void {
  if (!safeFigureId(meta.figureId)) throw new Error('not a figure id')
  fs.mkdirSync(libraryPicturesDir(userData, libraryRoot), { recursive: true })
  const p = picturePaths(userData, libraryRoot, meta.figureId)
  writeAtomic(p.png, png)
  if (large && meta.large) writeAtomic(p.large, large)
  else fs.rmSync(p.large, { force: true })
  const { large: largeMeta, ...rest } = meta
  writeAtomic(p.json, JSON.stringify(large && largeMeta ? meta : rest, null, 2))
}

export function deleteFigurePicture(userData: string, libraryRoot: string, figureId: string): void {
  if (!safeFigureId(figureId)) return
  const p = picturePaths(userData, libraryRoot, figureId)
  fs.rmSync(p.json, { force: true })
  fs.rmSync(p.png, { force: true })
  fs.rmSync(p.large, { force: true })
}

// unticking `Figures and charts` or turning access off: every saved picture goes (they are copies only for the assistant)
export function deleteAllFigurePictures(userData: string): boolean {
  const root = picturesRoot(userData)
  if (!fs.existsSync(root)) return false
  fs.rmSync(root, { recursive: true, force: true })
  return true
}

export function picturesFolderExists(userData: string): boolean {
  return fs.existsSync(path.join(picturesRoot(userData)))
}
