// Prompt 166 - the part of `yazl` (3.x, MIT, no native code; the zip WRITER by the author of `yauzl`) the review package uses. A local declaration, so no
// `@types/yazl` dependency is added (the prompt approves `yazl` only).
declare module 'yazl' {
  import type { Readable } from 'node:stream'
  export interface AddOptions {
    mtime?: Date
    mode?: number
    compress?: boolean
    forceZip64Format?: boolean
  }
  export class ZipFile {
    outputStream: Readable
    addFile(realPath: string, metadataPath: string, options?: AddOptions): void
    addBuffer(buffer: Buffer, metadataPath: string, options?: AddOptions): void
    end(options?: { forceZip64Format?: boolean }, finalSizeCallback?: (size: number) => void): void
  }
}
