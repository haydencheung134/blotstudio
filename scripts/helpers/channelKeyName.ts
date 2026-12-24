// Prompt 273 - a test that turns an imported plain file into one channel of a multi-channel container (content_hash = the channel key, a `.chan` beside it) must also give the
// stored file the name such an import writes: since Prompt 272 (RN-1) a new original is named `<readable> -- <id>.r<hash12>.<ext>`, and the resolver matches the hash12 of
// the CURRENT content_hash. The original and its `.chan` are renamed to carry the key's hash12. Returns the new path.
import fs from 'node:fs'
import path from 'node:path'
import { channelIndexPath } from '../../src/main/import/formats/channelIndex'
import { parseVersionedName, READABLE_SEPARATOR, versionedOriginalName } from '../../src/main/storage/originalFiles'

export function renameStoredToKey(stored: string, imageId: string, key: string): string {
  const parsed = parseVersionedName(path.basename(stored))
  const plain = versionedOriginalName(imageId, key, path.extname(stored))
  const to = path.join(path.dirname(stored), parsed?.readable ? `${parsed.readable}${READABLE_SEPARATOR}${plain}` : plain)
  if (fs.existsSync(channelIndexPath(stored))) fs.renameSync(channelIndexPath(stored), channelIndexPath(to))
  fs.renameSync(stored, to)
  return to
}
