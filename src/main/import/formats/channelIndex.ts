// Prompt 139 (spec 4b, approved design) - the channel index of a stored multi-channel original. Each channel image keeps its own byte-for-byte copy of the container as
// `assets/originals/<imageId>.<ext>` and a tiny companion `<imageId>.chan` holding the zero-based channel index (the same companion idea as the Typhoon `.inf`), so a
// later decode of the stored file knows which channel it serves without any database column. A file with no `.chan` beside it is a plain source (or a single-channel original).
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

export const CHANNEL_INDEX_EXTENSION = '.chan'

export function channelIndexPath(storedPath: string): string {
  return path.join(path.dirname(storedPath), `${path.basename(storedPath, path.extname(storedPath))}${CHANNEL_INDEX_EXTENSION}`)
}

export function writeChannelIndex(storedPath: string, index: number): void {
  fs.writeFileSync(channelIndexPath(storedPath), String(index), 'utf8')
}

// null when there is no (readable) `.chan` beside the file
export function readChannelIndex(storedPath: string): number | null {
  try {
    const value = Number(fs.readFileSync(channelIndexPath(storedPath), 'utf8').trim())
    return Number.isInteger(value) && value >= 0 ? value : null
  } catch {
    return null
  }
}

// The duplicate key of one channel of a container: SHA-256 of "<container sha256>:<index>". It is NOT the hash of any file's bytes - it can never equal the hash of another file,
// and two channels of one container never share a key (spec 4b: container SHA-256 + index).
export function channelKeyHash(containerSha256: string, index: number): string {
  return crypto.createHash('sha256').update(`${containerSha256}:${index}`).digest('hex')
}
