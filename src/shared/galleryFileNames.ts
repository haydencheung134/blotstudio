// §10A.5 - file names for copied / saved figures: the figure's title made safe for Windows, macOS and Linux file systems, and made unique within a batch
// (case-insensitively, since Windows and macOS file systems are). Pure.

const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i
export const MAX_NAME_LENGTH = 100

// Strips characters no common file system allows (`<>:"/\|?*` and control characters), collapses whitespace, trims trailing dots / spaces (Windows
// refuses them), avoids reserved device names (CON, NUL, COM1 ...) and caps the length. An empty result becomes `figure`.
export function safeFileName(title: string, fallback = 'figure'): string {
  // eslint-disable-next-line no-control-regex
  let name = title.replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim()
  name = name.replace(/^\.+/, '').replace(/[. ]+$/, '')
  if (name.length > MAX_NAME_LENGTH) name = name.slice(0, MAX_NAME_LENGTH).replace(/[. ]+$/, '')
  if (name === '') return fallback
  // a reserved device name, even with an extension (`con.png`), is refused by Windows
  if (RESERVED.test(name.split('.')[0])) name = `${name}_`
  return name
}

// One file name per title, in order: `Title.png`, `Title (2).png`, ... Names already taken (e.g. files in the target folder) are respected.
export function uniqueFileNames(titles: readonly string[], extension: string, taken: Iterable<string> = []): string[] {
  const ext = extension.replace(/^\./, '')
  const used = new Set<string>()
  for (const t of taken) used.add(t.toLowerCase())
  const out: string[] = []
  for (const title of titles) {
    const base = safeFileName(title)
    let candidate = `${base}.${ext}`
    for (let n = 2; used.has(candidate.toLowerCase()); n += 1) {
      const suffix = ` (${n})`
      candidate = `${base.slice(0, Math.max(1, MAX_NAME_LENGTH - suffix.length)).replace(/[. ]+$/, '')}${suffix}.${ext}`
    }
    used.add(candidate.toLowerCase())
    out.push(candidate)
  }
  return out
}
