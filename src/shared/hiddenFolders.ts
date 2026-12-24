// UI-20 (Prompt 172, spec Rev 275 amendment): which folders the Import strip's browser hides by default. PURE (no fs): main adds the OS attribute test
// (Windows Hidden / System) on top of these name rules, and falls back to them alone when that test fails.

// Windows / macOS folders that are hidden or system by the OS but carry no dot (the name rule catches them when the attribute test is unavailable).
const SYSTEM_FOLDER_NAMES = new Set(
  ['appdata', 'application data', 'local settings', 'my documents', 'nethood', 'printhood', 'recent', 'sendto', 'start menu', 'templates', 'cookies', 'system volume information', 'recovery', 'config.msi', 'msocache', 'programdata', 'intelpacker', 'perflogs', 'documents and settings']
)

export function isHiddenFolderName(name: string): boolean {
  if (name.startsWith('.') || name.startsWith('$')) return true // .cache, .git, $RECYCLE.BIN, $Windows.~BT
  return SYSTEM_FOLDER_NAMES.has(name.toLowerCase())
}

// The rows the browser shows: folders flagged hidden go unless the user asked to see them. Files are untouched.
export function withoutHiddenFolders<T extends { type: 'file' | 'directory'; hidden?: boolean }>(entries: T[], showHidden: boolean): T[] {
  return showHidden ? entries : entries.filter((e) => !(e.type === 'directory' && e.hidden === true))
}

// Parses `attrib /d <dir>\*` output: one line per entry, the attribute letters in the first columns, then the full path. Returns the lower-cased base
// names whose letters include H (hidden) or S (system).
export function hiddenNamesFromAttrib(output: string): Set<string> {
  const names = new Set<string>()
  for (const line of output.split(/\r?\n/)) {
    const m = /^([A-Z ]*?)\s+([A-Za-z]:\\.*|\\\\.*)$/.exec(line.trimEnd())
    if (!m) continue
    if (!/[HS]/.test(m[1])) continue
    const full = m[2]
    names.add(full.slice(full.lastIndexOf('\\') + 1).toLowerCase())
  }
  return names
}
