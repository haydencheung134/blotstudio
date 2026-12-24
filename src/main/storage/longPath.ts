import path from 'node:path'

// C-1 (Prompt 283): the ONE helper for a path that goes to a native reader or writer (sharp / libvips). Windows refuses paths of about 260 characters in the classic API; the
// `\\?\` prefix lifts the limit. Node's own fs calls add it themselves, sharp does not, so every path handed to sharp goes through here.
// Only on Windows, only for absolute paths of LONG_PATH_FROM characters or more (short paths stay exactly as they are), never twice, UNC as `\\?\UNC\server\share\...`.
export const LONG_PATH_FROM = 200

export function nativePath(file: string, platform: NodeJS.Platform = process.platform): string {
  if (platform !== 'win32' || file.length < LONG_PATH_FROM) return file
  if (file.startsWith('\\\\?\\') || file.startsWith('\\\\.\\')) return file // already prefixed (or a device path)
  // `\\?\` turns the path's own normalisation off, so forward slashes, `.` and `..` are resolved first
  const clean = path.win32.normalize(file)
  if (/^[A-Za-z]:\\/.test(clean)) return `\\\\?\\${clean}`
  if (clean.startsWith('\\\\') && clean.length > 2) return `\\\\?\\UNC\\${clean.slice(2)}`
  return file // relative: left alone
}
