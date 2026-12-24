// Prompt 188 (spec Rev 291 FN-3) - where `Finish ▾` > `Save to library` puts a figure: `<library>/Exports/<figure name>/<figure name>.<ext>`, with its passport folder beside the file
// (written by the one existing writer, writeFigureExport). A second save of the same name goes in `<name> (2)`; nothing is ever overwritten.
import fs from 'node:fs'
import path from 'node:path'
import { safeFileName } from '../../shared/galleryFileNames'

export const LIBRARY_EXPORTS_FOLDER = 'Exports'

export interface LibraryExportTarget {
  dirPath: string // <library>/Exports/<name>
  fileName: string // <name>.<ext>
  filePath: string
  shortPath: string // `Exports/<name>/<name>.<ext>`, the same with forward slashes, for the toast
}

// the first of `<base>`, `<base> (2)`, `<base> (3)` ... that is not a file or folder in `parent`
export function freeFolderName(parent: string, base: string): string {
  if (!fs.existsSync(path.join(parent, base))) return base
  for (let n = 2; ; n += 1) {
    const candidate = `${base} (${n})`
    if (!fs.existsSync(path.join(parent, candidate))) return candidate
  }
}

// Creates the folder (and `Exports` when it is the first save) and returns where the file goes. A figure name with characters Windows refuses is made safe the way the Gallery names files.
export function prepareLibraryExport(libraryRoot: string, figureName: string, extension: string): LibraryExportTarget {
  const exportsDir = path.join(libraryRoot, LIBRARY_EXPORTS_FOLDER)
  fs.mkdirSync(exportsDir, { recursive: true })
  const name = freeFolderName(exportsDir, safeFileName(figureName))
  const dirPath = path.join(exportsDir, name)
  fs.mkdirSync(dirPath) // not recursive: it must be new, so a clash that appeared meanwhile fails instead of mixing two saves
  const fileName = `${name}.${extension}`
  return { dirPath, fileName, filePath: path.join(dirPath, fileName), shortPath: `${LIBRARY_EXPORTS_FOLDER}/${name}/${fileName}` }
}
