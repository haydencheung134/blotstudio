// Prompt 272 (RN-1), moved out of originalFiles.ts at the wave 269 end check: originalFiles.ts is reused by the read-only MCP server (verify-mcp-no-pixels),
// so the one rename lives here, outside the MCP import graph.
import fs from 'node:fs/promises'
import path from 'node:path'
import { readableOriginalName } from './originalFiles'

// RN-1 for a file whose hash is known only once it is written (Save as new image, a pasted / dropped figure picture): written as `<imageId>.<ext>` first, then
// renamed to its readable name. Returns the final path (the written path when the rename fails: that legacy name still resolves).
export async function renameToReadable(writtenPath: string, originalName: string, imageId: string, contentHash: string): Promise<string> {
  const dir = path.dirname(writtenPath)
  const target = path.join(dir, readableOriginalName(dir, originalName, imageId, contentHash, path.extname(writtenPath)))
  try {
    await fs.rename(writtenPath, target)
    return target
  } catch {
    return writtenPath
  }
}
