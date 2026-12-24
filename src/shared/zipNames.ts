// The pure safety check of a zip entry name (§8.2.5.4), shared by the safe reader (main) and the listing hint (`describeZipListing`) so both refuse exactly the same names.
// Returns the reason an entry name is unsafe, or null.
export function unsafeEntryNameReason(name: string): string | null {
  if (name.length === 0) return 'empty name'
  if (name.includes('\0')) return 'NUL byte in name'
  if (name.includes('\\')) return 'backslash in name'
  if (name.startsWith('/')) return 'absolute path'
  if (/^[a-zA-Z]:/.test(name)) return 'drive letter'
  if (name.split('/').some((segment) => segment === '..')) return '".." segment'
  return null
}
