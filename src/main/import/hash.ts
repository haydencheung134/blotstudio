import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'

// §8.2.2 Stage 2: streamed, not loaded fully into memory — keeps memory flat regardless of file size.
export function sha256Stream(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    const stream = createReadStream(filePath)
    stream.on('error', reject)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('end', () => resolve(hash.digest('hex')))
  })
}
