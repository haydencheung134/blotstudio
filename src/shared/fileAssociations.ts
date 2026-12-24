// Prompt 175 (spec Rev 277 FA-2) - the ONE list of file types the Windows installer registers. electron-builder.yml (`fileAssociations`, which makes the app
// the DEFAULT handler: its NSIS macro APP_ASSOCIATE writes `Software\Classes\.<ext>` = BlotStudio's ProgID) and build/installer.nsh (`OpenWithProgids` only,
// never the default) must match it; scripts/verify-open-from-windows.ts checks both files against these lists and these lists against the importer.
//   DEFAULT: the raw instrument formats the importer reads (the format registry, all REAL-FILE / CONFIRMED, so always offered), except the Typhoon `.img`
//            (also Windows' disk-image type) and `.set` (a generic extension; user decision Prompt 175).
//   OPEN WITH ONLY: the ordinary images the importer accepts (.svg is rasterised on import), `.img`, `.set` and `.zip` (LI-COR / CLx scan archives).
//   NEVER: `.inf` (Windows' setup-information type; the Typhoon `.inf` is found beside its `.img`) and `.g2i` (iBright, listed only to be refused).
export const DEFAULT_HANDLER_EXTENSIONS = ['gel', '1sc', 'scn', 'mscn'] as const
export const OPEN_WITH_ONLY_EXTENSIONS = ['tif', 'tiff', 'png', 'jpg', 'jpeg', 'svg', 'img', 'set', 'zip'] as const
export const NEVER_REGISTERED_EXTENSIONS = ['inf', 'g2i'] as const
// Prompt 275 (spec Rev 326 SH-12, the user's word 2026-12-21): BlotStudio's OWN files, registered (default handler) in electron-builder.yml `fileAssociations` with
// these descriptions. They are never imported: a double-click goes through the same open-from-Windows queue to the running window (`.blotshare` -> the
// `Add <name> to this library?` dialog, `.blotreview` -> the review package opens).
export const APP_FILE_TYPES = [
  { ext: 'blotshare', description: 'BlotStudio share' },
  { ext: 'blotreview', description: 'BlotStudio review package' }
] as const
export const APP_FILE_EXTENSIONS = APP_FILE_TYPES.map((t) => t.ext) as readonly string[]

export function appFileKind(filePath: string): 'share' | 'review' | null {
  if (/\.blotshare$/i.test(filePath)) return 'share'
  if (/\.blotreview$/i.test(filePath)) return 'review'
  return null
}

// The ProgID of the Open-with-only types (one class for all of them, defined by build/installer.nsh)
export const OPEN_WITH_PROGID = 'BlotStudio.OpenWith'

export function isRegisteredExtension(ext: string): boolean {
  const e = ext.replace(/^\./, '').toLowerCase()
  return (DEFAULT_HANDLER_EXTENSIONS as readonly string[]).includes(e) || (OPEN_WITH_ONLY_EXTENSIONS as readonly string[]).includes(e) || APP_FILE_EXTENSIONS.includes(e)
}
