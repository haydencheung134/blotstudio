// Prompt 167 (spec 10C RP-5 / RP-7) - unpacking a `.blotreview` into an app cache folder `<cacheBase>/<sha12>/` (outside every library) and checking it
// BEFORE anything is shown: every file against `manifest.json` (a missing manifest = `Not a review package`; differences are listed, the package stays
// viewable), and the library's schema version (newer than this app = refused; older = the normal migrations run later, on this cache copy only). The package
// FILE is only read. Prompt 237 (IR-7): the package's database is checked defensively (packageDbCheck.ts) before anything of it is read. Electron-free so the verify scripts drive it directly.
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import yauzl from 'yauzl'
import { checkPackageDatabase, UNSAFE_PACKAGE_MESSAGE } from './packageDbCheck'
import { sha256Stream } from '../import/hash'
import { REVIEW_PACKAGE_LIBRARY_DIR, REVIEW_PACKAGE_MANIFEST, type ReviewManifest } from '../../shared/reviewPackageTypes'

export const NOT_A_REVIEW_PACKAGE = 'Not a review package'
export const newerPackageMessage = (version: string): string => `This package was made by a newer BlotStudio (${version}); update to open it.`

export class ReviewPackageRefusal extends Error {}

export interface UnpackedPackage {
  packagePath: string
  name: string // the file name without `.blotreview`
  sha256: string // of the package FILE
  cacheDir: string
  libraryRoot: string
  manifest: ReviewManifest
  altered: string[] // files that differ from the manifest: changed, missing, or not listed
  schemaVersion: number
}

// Every entry of the zip into `dest` (zip-slip safe: no absolute paths, no `..`). Prompt 275 (SH-9): `maxBytes` caps the unpacked size, by the sizes the zip
// declares and by the bytes really written (a zip that lies about its sizes is stopped too).
export function extractAll(zipPath: string, dest: string, limits: { maxBytes?: number } = {}): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const names: string[] = []
    const max = limits.maxBytes ?? Infinity
    let declared = 0
    let written = 0
    let failed = false
    const fail = (e: unknown): void => {
      failed = true
      reject(e)
    }
    yauzl.open(zipPath, { lazyEntries: true, autoClose: true }, (err, zip) => {
      if (err || !zip) return reject(new ReviewPackageRefusal(NOT_A_REVIEW_PACKAGE))
      const closeZip = (): void => {
        try {
          zip.close()
        } catch {
          // already closed
        }
      }
      zip.on('error', (e) => fail(e))
      zip.on('end', () => resolve(names))
      zip.on('entry', (entry: yauzl.Entry) => {
        if (failed) return
        const name = entry.fileName
        if (/\/$/.test(name)) return zip.readEntry()
        const parts = name.split('/')
        if (path.isAbsolute(name) || /^[a-zA-Z]:/.test(name) || parts.some((p) => p === '..' || p === '')) return fail(new ReviewPackageRefusal(`${NOT_A_REVIEW_PACKAGE} (unsafe entry ${name})`))
        declared += entry.uncompressedSize
        if (declared > max) {
          closeZip()
          return fail(new ReviewPackageRefusal(`${NOT_A_REVIEW_PACKAGE} (unpacked size over ${max} bytes)`))
        }
        const out = path.join(dest, ...parts)
        names.push(name)
        fs.mkdirSync(path.dirname(out), { recursive: true })
        zip.openReadStream(entry, (e2, stream) => {
          if (e2 || !stream) return fail(e2 ?? new Error('unreadable entry'))
          const w = fs.createWriteStream(out)
          // a failed entry: the refusal waits until its file is closed, so the caller can remove the folder (Windows keeps an open file)
          const failEntry = (e: unknown): void => {
            if (failed) return
            failed = true
            stream.unpipe(w)
            stream.destroy()
            closeZip()
            if (w.closed) return reject(e)
            w.once('close', () => reject(e))
            w.destroy()
          }
          w.on('close', () => {
            if (!failed) zip.readEntry()
          })
          w.on('error', fail)
          stream.on('error', failEntry)
          if (max !== Infinity)
            stream.on('data', (chunk: Buffer) => {
              written += chunk.length
              if (written > max) failEntry(new ReviewPackageRefusal(`${NOT_A_REVIEW_PACKAGE} (unpacked size over ${max} bytes)`))
            })
          stream.pipe(w)
        })
      })
      zip.readEntry()
    })
  })
}

export async function unpackReviewPackage(packagePath: string, cacheBase: string): Promise<UnpackedPackage> {
  const sha256 = await sha256Stream(packagePath)
  const cacheDir = path.join(cacheBase, sha256.slice(0, 12))
  await fsp.rm(cacheDir, { recursive: true, force: true }) // always a fresh copy of the package as it is now
  await fsp.mkdir(cacheDir, { recursive: true })
  try {
    const names = await extractAll(packagePath, cacheDir)
    let manifest: ReviewManifest
    try {
      manifest = JSON.parse(await fsp.readFile(path.join(cacheDir, REVIEW_PACKAGE_MANIFEST), 'utf8')) as ReviewManifest
      if (!manifest || !Array.isArray(manifest.files)) throw new Error('no file list')
    } catch {
      throw new ReviewPackageRefusal(NOT_A_REVIEW_PACKAGE)
    }
    // every file against the manifest: changed, missing, or present but not listed
    const altered: string[] = []
    const listed = new Set<string>()
    for (const f of manifest.files) {
      listed.add(f.path)
      const p = path.join(cacheDir, ...String(f.path).split('/'))
      if (!fs.existsSync(p)) {
        altered.push(`${f.path} (missing)`)
        continue
      }
      if ((await sha256Stream(p)) !== f.sha256) altered.push(f.path)
    }
    for (const n of names) if (n !== REVIEW_PACKAGE_MANIFEST && !listed.has(n)) altered.push(`${n} (not in the manifest)`)
    const libraryRoot = path.join(cacheDir, REVIEW_PACKAGE_LIBRARY_DIR)
    const dbPath = path.join(libraryRoot, 'project.sqlite')
    if (!fs.existsSync(dbPath)) throw new ReviewPackageRefusal(`${NOT_A_REVIEW_PACKAGE} (no library inside)`)
    // Prompt 237 (IR-7): the database is checked defensively before ANY read of it (and before the library path opens it); a refusal says one plain sentence
    const checked = checkPackageDatabase(dbPath)
    if (!checked.ok && checked.kind === 'newer') throw new ReviewPackageRefusal(newerPackageMessage(manifest.app?.version ?? `schema ${checked.schemaVersion}`))
    if (!checked.ok) {
      console.warn(`[review package] refused ${path.basename(packagePath)}: ${checked.kind === 'unsafe' ? checked.reason : ''}`)
      throw new ReviewPackageRefusal(UNSAFE_PACKAGE_MESSAGE)
    }
    const schemaVersion = checked.schemaVersion
    return { packagePath, name: path.basename(packagePath).replace(/\.blotreview$/i, ''), sha256, cacheDir, libraryRoot, manifest, altered, schemaVersion }
  } catch (error) {
    await fsp.rm(cacheDir, { recursive: true, force: true }).catch(() => undefined)
    throw error
  }
}
