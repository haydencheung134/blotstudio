// Prompt 299 (spec Rev 337 OB-V1) - the interactive figure `viewer.html` with a package's data embedded. Pure: no Electron, no file system; P300 calls it for the package's
// viewer.html and for `Export interactive figure (HTML)`. The template is built from src/main/openblot/viewer/ by scripts/build-openblot-pages.mjs.
//   data null: the empty viewer (`Drop an .openblot.zip here`; it reads a dropped package itself).
//   data.files: the package's files by path (every file may be given; only those the viewer reads are embedded): openblot.json, signature/signature.json, figure/figure.png,
//   figure/passport.json, panels/*/{panel.png, recipe.json, quantification.json}, sources/*/preview.png and, while the package's region.bin files total at most 60 MB,
//   sources/*/region.bin. Above that the viewer carries the 8-bit renderings only and says `Raw pixels are in the package. Drop the .openblot.zip here to load them.`
import { VIEWER_TEMPLATE } from './viewer/viewerTemplate'

export const VIEWER_RAW_EMBED_LIMIT_BYTES = 60 * 1024 * 1024
export const VIEWER_DATA_FORMAT = 'openblot-viewer-data'
const DATA_BLOCK = '<script type="application/json" id="openblot-data">null</script>'
const VERSION_MARK = '__BLOTSTUDIO_VERSION__'

export interface ViewerFile {
  path: string
  bytes: Uint8Array
}
export interface ViewerData {
  files: ViewerFile[] | Record<string, Uint8Array>
}
export interface BuildViewerOptions {
  // the footer's `Made with BlotStudio <version>` for the empty viewer (a package's own openblot.json createdWith.version wins once one is open)
  appVersion?: string
  // tests only: a lower raw-sample limit than 60 MB
  rawLimitBytes?: number
}

// the files the viewer reads (every other file stays in the package only)
export function isViewerFile(p: string): boolean {
  return (
    p === 'openblot.json' ||
    p === 'signature/signature.json' ||
    p === 'figure/figure.png' ||
    p === 'figure/passport.json' ||
    /^panels\/[^/]+\/(panel\.png|recipe\.json|quantification\.json)$/.test(p) ||
    /^sources\/[^/]+\/(preview\.png|region\.bin)$/.test(p)
  )
}
const isRegion = (p: string): boolean => /^sources\/[^/]+\/region\.bin$/.test(p)

function listOf(files: ViewerData['files']): ViewerFile[] {
  return Array.isArray(files) ? files : Object.keys(files).map((p) => ({ path: p, bytes: files[p] }))
}
function base64(bytes: Uint8Array): string {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64')
}
// nothing in the block may close the script element or open a comment
function safeJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')
}
function escapeText(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

export function viewerEmbedPlan(data: ViewerData, options: BuildViewerOptions = {}): { embedded: string[]; rawOmitted: boolean; rawBytes: number } {
  const limit = options.rawLimitBytes ?? VIEWER_RAW_EMBED_LIMIT_BYTES
  const list = listOf(data.files)
  const rawBytes = list.filter((f) => isRegion(f.path)).reduce((n, f) => n + f.bytes.byteLength, 0)
  const rawOmitted = rawBytes > limit
  const embedded = list.filter((f) => isViewerFile(f.path) && !(rawOmitted && isRegion(f.path))).map((f) => f.path)
  return { embedded, rawOmitted, rawBytes }
}

export function buildViewerHtml(data: ViewerData | null, options: BuildViewerOptions = {}): string {
  const version = escapeText(options.appVersion ?? 'unknown')
  let html = VIEWER_TEMPLATE.split(VERSION_MARK).join(version)
  if (!data) return html
  const plan = viewerEmbedPlan(data, options)
  const keep = new Set(plan.embedded)
  const files: Record<string, string> = {}
  for (const f of listOf(data.files)) if (keep.has(f.path)) files[f.path] = base64(f.bytes)
  const block = `<script type="application/json" id="openblot-data">${safeJson({ format: VIEWER_DATA_FORMAT, version: 1, rawOmitted: plan.rawOmitted, files })}</script>`
  const at = html.indexOf(DATA_BLOCK)
  if (at < 0) throw new Error('viewer template: no data block')
  html = html.slice(0, at) + block + html.slice(at + DATA_BLOCK.length)
  return html
}
