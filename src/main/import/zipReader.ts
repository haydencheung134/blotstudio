// §8.2.5.4 (rev 234, Prompt 119) - the SAFE zip reader. The only place in the app that opens an archive. Streamed (yauzl, lazy entries: one entry at a time,
// nothing is ever inflated into memory except the small text file the caller asks for), and the whole archive is refused - before a single byte of any
// member is read - when ANY of these hold:
//   - an entry name is unsafe (zip-slip): absolute (`/x`, `\x`), a drive letter (`C:x`), a `..` segment, a backslash, a NUL byte, or empty;
//   - the entry count exceeds 2 000, or the declared total uncompressed size exceeds 4 GB;
//   - any entry is encrypted, uses a compression method other than stored / deflate, or is a symbolic link.
// While streaming a member the bytes are counted against the entry's declared size (a lying header is an error, i.e. no zip-bomb by understatement) and a
// SHA-256 is computed on the fly. Members are written ONLY to a file the caller chose inside an app-controlled temp folder, named by us (never from the
// entry name), and `withZipTempDir` removes that folder in a `finally`.
import { unsafeEntryNameReason } from '../../shared/zipNames'
import crypto from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Transform, Writable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import yauzl from 'yauzl'

export const ZIP_MAX_ENTRIES = 2000
export const ZIP_MAX_TOTAL_UNCOMPRESSED_BYTES = 4 * 1024 * 1024 * 1024

export type ZipSafetyReason = 'unsafe-path' | 'too-many-entries' | 'too-large' | 'encrypted' | 'unsupported-compression' | 'symlink' | 'size-mismatch' | 'corrupt'

export class ZipSafetyError extends Error {
  constructor(message: string, readonly reason: ZipSafetyReason) {
    super(message)
    this.name = 'ZipSafetyError'
  }
}

export interface ZipLimits {
  maxEntries: number
  maxTotalUncompressedBytes: number
}
const DEFAULT_LIMITS: ZipLimits = { maxEntries: ZIP_MAX_ENTRIES, maxTotalUncompressedBytes: ZIP_MAX_TOTAL_UNCOMPRESSED_BYTES }

export interface ZipEntryInfo {
  name: string // validated, forward-slash relative path; directories end in '/'
  isDirectory: boolean
  size: number // declared uncompressed size
  compressedSize: number
  crc32: number
}

// The pure name check (also exported for the tests) lives in shared/zipNames.ts so the listing hint refuses the same names.
export { unsafeEntryNameReason }

function openZip(zipPath: string): Promise<yauzl.ZipFile> {
  return new Promise((resolve, reject) => {
    // strictFileNames: yauzl then REFUSES backslashes instead of silently converting them to '/', so the check below sees what the archive really says.
    yauzl.open(zipPath, { lazyEntries: true, autoClose: false, strictFileNames: true, validateEntrySizes: true, decodeStrings: true }, (error, zipfile) => {
      if (error || !zipfile) reject(translate(error ?? new Error('The zip could not be opened.')))
      else resolve(zipfile)
    })
  })
}

// yauzl's own validation errors (names) become ZipSafetyError so callers handle ONE type for "refuse this archive".
function translate(error: Error): Error {
  if (error instanceof ZipSafetyError) return error
  if (/invalid characters in fileName|absolute path|invalid relative path/i.test(error.message)) return new ZipSafetyError(`Unsafe file name in the zip (${error.message}).`, 'unsafe-path')
  if (/encrypted/i.test(error.message)) return new ZipSafetyError(`The zip is encrypted; encrypted zips are not supported (${error.message}).`, 'encrypted')
  if (/unsupported compression method/i.test(error.message)) return new ZipSafetyError(error.message, 'unsupported-compression')
  if (/uncompressed size|too (many|few) bytes/i.test(error.message)) return new ZipSafetyError(error.message, 'size-mismatch')
  return new ZipSafetyError(`The zip is damaged or not a zip (${error.message}).`, 'corrupt')
}

// Reads the whole central directory (no member data) and applies every refusal rule. Throws ZipSafetyError.
export async function listZipEntries(zipPath: string, limits: ZipLimits = DEFAULT_LIMITS): Promise<ZipEntryInfo[]> {
  const zip = await openZip(zipPath)
  try {
    if (zip.entryCount > limits.maxEntries) throw new ZipSafetyError(`The zip holds ${zip.entryCount} entries (limit ${limits.maxEntries}).`, 'too-many-entries')
    const entries: ZipEntryInfo[] = []
    let total = 0
    await new Promise<void>((resolve, reject) => {
      zip.on('error', (error) => reject(translate(error)))
      zip.on('end', () => resolve())
      zip.on('entry', (entry: yauzl.Entry) => {
        try {
          const reason = unsafeEntryNameReason(entry.fileName)
          if (reason) throw new ZipSafetyError(`Unsafe file name in the zip (${reason}).`, 'unsafe-path')
          if (entry.isEncrypted() || (entry.generalPurposeBitFlag & 0x1) !== 0) throw new ZipSafetyError(`"${entry.fileName}" is encrypted; encrypted zips are not supported.`, 'encrypted')
          if (entry.compressionMethod !== 0 && entry.compressionMethod !== 8) throw new ZipSafetyError(`"${entry.fileName}" uses an unsupported compression method.`, 'unsupported-compression')
          const unixMode = (entry.externalFileAttributes >>> 16) & 0o170000
          if (unixMode === 0o120000) throw new ZipSafetyError(`"${entry.fileName}" is a symbolic link.`, 'symlink')
          total += entry.uncompressedSize
          if (total > limits.maxTotalUncompressedBytes) throw new ZipSafetyError(`The zip would expand to more than ${Math.round(limits.maxTotalUncompressedBytes / 1024 / 1024 / 1024)} GB.`, 'too-large')
          entries.push({ name: entry.fileName, isDirectory: entry.fileName.endsWith('/'), size: entry.uncompressedSize, compressedSize: entry.compressedSize, crc32: entry.crc32 })
          zip.readEntry()
        } catch (error) {
          reject(error)
        }
      })
      zip.readEntry()
    })
    return entries
  } finally {
    zip.close()
  }
}

export interface ZipMemberResult {
  name: string
  size: number // bytes actually read
  sha256: string
  // present for `mode: 'memory'` (small text files such as _acq.txt)
  bytes?: Buffer
  // present for `mode: 'file'`
  filePath?: string
}

export type ZipMemberMode = 'skip' | 'hash' | 'memory' | 'file'

// Streams the selected members. `select` decides per entry: 'skip', 'hash' (SHA-256 only, nothing stored), 'memory' (kept as a Buffer, capped at
// `memoryCapBytes`) or 'file' (written to `destFor(entry, index)`, a path the CALLER builds inside its temp folder). Runs listZipEntries first, so every
// refusal rule has been applied before the first member byte is read.
export async function readZipMembers(
  zipPath: string,
  select: (entry: ZipEntryInfo) => ZipMemberMode,
  options: { destFor?: (entry: ZipEntryInfo, index: number) => string; memoryCapBytes?: number; limits?: ZipLimits } = {}
): Promise<ZipMemberResult[]> {
  const entries = await listZipEntries(zipPath, options.limits ?? DEFAULT_LIMITS)
  const wanted = new Map<string, { entry: ZipEntryInfo; mode: ZipMemberMode; index: number }>()
  entries.forEach((entry, index) => {
    if (entry.isDirectory) return
    const mode = select(entry)
    if (mode !== 'skip') wanted.set(entry.name, { entry, mode, index })
  })
  if (wanted.size === 0) return []
  const memoryCap = options.memoryCapBytes ?? 8 * 1024 * 1024
  const results: ZipMemberResult[] = []

  const zip = await openZip(zipPath)
  try {
    await new Promise<void>((resolve, reject) => {
      let failed = false
      const fail = (error: unknown): void => {
        if (failed) return
        failed = true
        reject(error instanceof Error ? translate(error) : error)
      }
      zip.on('error', fail)
      zip.on('end', () => {
        if (!failed) resolve()
      })
      zip.on('entry', (entry: yauzl.Entry) => {
        const target = wanted.get(entry.fileName)
        if (!target) {
          zip.readEntry()
          return
        }
        zip.openReadStream(entry, (openError, stream) => {
          if (openError || !stream) {
            fail(openError ?? new Error('The zip member could not be opened.'))
            return
          }
          const hash = crypto.createHash('sha256')
          const chunks: Buffer[] = []
          let bytes = 0
          const declared = target.entry.size
          const counter = new Transform({
            transform(chunk: Buffer, _encoding, callback) {
              bytes += chunk.length
              if (bytes > declared) {
                callback(new ZipSafetyError(`"${entry.fileName}" is larger than its header says.`, 'size-mismatch'))
                return
              }
              if (target.mode === 'memory') {
                if (bytes > memoryCap) {
                  callback(new ZipSafetyError(`"${entry.fileName}" is too large to read as text.`, 'too-large'))
                  return
                }
                chunks.push(chunk)
              }
              hash.update(chunk)
              callback(null, target.mode === 'file' ? chunk : undefined)
            }
          })
          let sink: NodeJS.WritableStream
          if (target.mode === 'file') {
            const dest = (options.destFor as (e: ZipEntryInfo, i: number) => string)(target.entry, target.index)
            sink = fs.createWriteStream(dest, { flags: 'wx' })
          } else {
            sink = new Writable({ write: (_chunk, _encoding, callback) => callback() }) // discard (hash / memory modes keep nothing on disk)
          }
          pipeline(stream, counter, sink).then(
            () => {
              if (bytes !== declared) {
                fail(new ZipSafetyError(`"${entry.fileName}" is shorter than its header says.`, 'size-mismatch'))
                return
              }
              results.push({
                name: entry.fileName,
                size: bytes,
                sha256: hash.digest('hex'),
                ...(target.mode === 'memory' ? { bytes: Buffer.concat(chunks) } : {}),
                ...(target.mode === 'file' ? { filePath: (options.destFor as (e: ZipEntryInfo, i: number) => string)(target.entry, target.index) } : {})
              })
              zip.readEntry()
            },
            (error) => fail(error)
          )
        })
      })
      zip.readEntry()
    })
  } finally {
    zip.close()
  }
  return results
}

// An app-controlled temp folder, removed in a `finally` whatever happens inside `fn`.
export async function withZipTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'blotstudio-zip-'))
  try {
    return await fn(dir)
  } finally {
    await fsp.rm(dir, { recursive: true, force: true })
  }
}

// The temp file name for a member: our own counter + a sanitised extension, never any part of the entry path.
export function safeTempName(index: number, entryName: string): string {
  const ext = path.extname(entryName).replace(/[^A-Za-z0-9.]/g, '').slice(0, 8)
  return `member-${index}${ext}`
}
