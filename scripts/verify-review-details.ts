// Prompt 196 (spec 10C RP-25, RP-26, RP-27) - the review package's details in the Library window (replaces the title-bar chip, Prompt 183 RP-18): the block `Open now:
// review package` at the top of Library ▾ (name, file, made-with, the older-format note, `Unique identifier (SHA-256)` with the full hash and Copy, the compare line,
// `Close package`); absent with no package; the recent list shows a package entry with a `Review package` tag and opens it through openPath; a missing file gives the
// sentence from main. Part 1 (source): the chip is gone, the chooser mounts the block, the texts. Part 2 (real Chromium, Electron): the REAL components bundled with esbuild,
// rendered with the app's own CSS and a recording stand-in for window.api.
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-review-details.js
import { app, BrowserWindow } from 'electron'
import { build } from 'esbuild'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = process.cwd()
const R = 'src/renderer/src'
const failures: string[] = []
let passed = 0
function check(cond: boolean, label: string): void {
  if (cond) passed++
  else failures.push(label)
}
const read = (file: string): string => readFileSync(join(root, file), 'utf8')

const HASH = '0123456789abcdef'.repeat(4)
const SESSION = { name: 'Western blot review paper', fileName: 'Western blot review paper.blotreview', sha256: HASH, altered: [], madeWith: '0.2.2', migratedFromSchema: 3 }
const RECENTS = [
  { path: 'C:/labs/QA blot library', name: 'QA blot library', lastOpenedAt: '2026-12-08T12:00:00.000Z', found: true },
  { path: 'C:/shared/paper.blotreview', name: 'paper', lastOpenedAt: '2026-12-09T09:00:00.000Z', found: true, kind: 'reviewPackage' },
  { path: 'C:/gone/old.blotreview', name: 'old', lastOpenedAt: '2026-12-01T09:00:00.000Z', found: false, kind: 'reviewPackage' }
]

interface PageResult {
  blockPresent: boolean
  heading: string
  block: string
  hashInBlock: boolean
  labelInBlock: boolean
  copied: string | null
  copiedShown: boolean
  closeCalls: number
  rowTags: string[]
  rowNames: string[]
  openPathCalls: string[]
  closedBlockWithoutPackage: boolean
  errors: string[]
}

// The page script runs in the renderer; the data it needs is passed in as JSON text
function pageScript(data: string): string {
  return `(async function () {
    const DATA = ${data}
    const RECENTS_IN = DATA.recents
    const SESSION_IN = DATA.session
    const bs = window.bs
    const frame = () => new Promise((done) => requestAnimationFrame(() => setTimeout(done, 30)))
    const mountWith = async (status) => {
      const host = document.createElement('div')
      document.getElementById('root').appendChild(host)
      bs.mount(host, status)
      await frame()
      return host
    }
    const base = { isOpen: true, currentPath: 'C:/labs/QA blot library', currentName: 'Western blot review paper' }
    const withPackage = await mountWith({ ...base, recentLibraries: RECENTS_IN, reviewPackage: SESSION_IN })
    const block = withPackage.querySelector('.bs-review-details')
    const buttonNamed = (host, text) => Array.from(host.querySelectorAll('.bs-review-details button')).find((b) => b.textContent === text)
    buttonNamed(withPackage, 'Copy').click()
    await frame()
    const copiedShown = buttonNamed(withPackage, 'Copied') !== undefined
    buttonNamed(withPackage, 'Close package').click()
    await frame()
    const rows = Array.from(withPackage.querySelectorAll('.bs-library-chooser-row'))
    rows.find((r) => (r.textContent || '').includes('paper')).click()
    await frame()
    rows.find((r) => (r.textContent || '').includes('old')).click()
    await frame()
    const noPackage = await mountWith({ ...base, recentLibraries: RECENTS_IN, reviewPackage: null })
    const calls = bs.calls()
    return {
      blockPresent: block !== null,
      heading: block ? block.querySelector('.bs-review-details__heading').textContent : '',
      block: block ? block.textContent : '',
      hashInBlock: block ? block.querySelector('.bs-review-details__hash').textContent === SESSION_IN.sha256 : false,
      labelInBlock: block ? block.querySelector('.bs-review-details__label').textContent === 'Unique identifier (SHA-256)' : false,
      copied: bs.copied(),
      copiedShown,
      closeCalls: calls.filter((c) => c.path === 'api.reviewPackage.close').length,
      rowTags: rows.map((r) => (r.querySelector('.bs-library-chooser-row-tag') || {}).textContent || ''),
      rowNames: rows.map((r) => (r.querySelector('.bs-library-chooser-row-name') || {}).textContent || ''),
      openPathCalls: calls.filter((c) => c.path === 'api.reviewPackage.openPath').map((c) => String(c.args[0])),
      closedBlockWithoutPackage: noPackage.querySelector('.bs-review-details') === null,
      errors: window.errs.slice()
    }
  })()`
}

async function runPage(dir: string): Promise<PageResult> {
  const entry = join(dir, 'entry.tsx')
  const rr = join(root, R).replace(/\\/g, '/')
  writeFileSync(entry, `
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import LibraryChooserScreen from '${rr}/components/library/LibraryChooserScreen'
const w = window as unknown as Record<string, unknown>
const calls: { path: string; args: unknown[] }[] = []
const errors: string[] = []
window.addEventListener('error', (e) => errors.push(e.message))
const make = (path: string): unknown => new Proxy(function () {}, { get: (_t, k) => make(path + '.' + String(k)), apply: (_f, _this, args) => { calls.push({ path, args }); return Promise.resolve({ ok: true }) } })
w.api = make('api')
w.errs = errors
let copied: string | null = null
Object.defineProperty(navigator, 'clipboard', { value: { writeText: (t: string) => { copied = t; return Promise.resolve() } }, configurable: true })
w.bs = {
  mount(host: HTMLElement, status: unknown) {
    flushSync(() => createRoot(host).render(createElement(LibraryChooserScreen as never, { status: status as never, onStatusChange: () => {}, onClose: () => {} })))
  },
  copied: () => copied,
  calls: () => calls
}
`)
  const out = await build({ entryPoints: [entry], bundle: true, write: false, format: 'iife', platform: 'browser', jsx: 'automatic', loader: { '.css': 'empty' }, nodePaths: [join(root, 'node_modules')], logLevel: 'silent', define: { 'process.env.NODE_ENV': '"production"' } })
  writeFileSync(join(dir, 'bundle.js'), out.outputFiles[0].text)
  const css = ['styles/tokens.css', 'components/library/LibraryChooserScreen.css', 'components/reviewPackage/ReviewPackageDetails.css'].map((f) => read(join(R, f))).join('\n')
  writeFileSync(join(dir, 'index.html'), `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body style="margin:0"><div id="root"></div><script src="bundle.js"></script></body></html>`)
  const win = new BrowserWindow({ show: false, width: 1000, height: 900 })
  try {
    await win.loadFile(join(dir, 'index.html'))
    return (await win.webContents.executeJavaScript(pageScript(JSON.stringify({ recents: RECENTS, session: SESSION })), true)) as PageResult
  } finally {
    win.destroy()
    rmSync(dir, { recursive: true, force: true })
  }
}

async function main(): Promise<void> {
  // Part 1: source
  const chooser = read(`${R}/components/library/LibraryChooserScreen.tsx`)
  const details = read(`${R}/components/reviewPackage/ReviewPackageDetails.tsx`)
  const done = read(`${R}/components/gallery/ReviewPackageDoneDialog.tsx`)
  const topBar = read(`${R}/components/TopBar.tsx`)
  check(!/ReviewChip/.test(topBar), 'part 1: the title-bar chip is not mounted')
  check(/<ReviewPackageDetails session=\{status\.reviewPackage\} \/>/.test(chooser), 'part 1: the chooser mounts the package block above the recent list')
  // Prompt 280 (MOT-5): Copy confirms on its own button (`Copied` for 1.5 s); the `Unique identifier copied` toast that said only the same is dropped
  check(/Unique identifier \(SHA-256\)/.test(details) && /<CopiedLabel copied=\{copied\} label="Copy" \/>/.test(details) && !/Unique identifier copied'/.test(details), 'part 1: the block names the hash `Unique identifier (SHA-256)`; Copy says `Copied` on itself (no toast)')
  check(/<CopiedLabel copied=\{copied\} label="Copy hash" \/>/.test(done) && !/showToast\('Unique identifier copied'/.test(done) && /Unique identifier \(SHA-256\), also saved beside it as a \.sha256\.txt file/.test(done), 'part 1: the package-created dialog uses the same name')
  check(/Open now: review package/.test(details) && /Close package/.test(details) && /COMPARE_HASH_LINE/.test(details), 'part 1: the block says `Open now: review package`, the compare line and `Close package`')
  check(/reviewPackage:openPath/.test(read('src/main/ipc/reviewPackageIpc.ts')), 'part 1: the main process has the openPath channel')

  // Part 2: the real components
  const dir = mkdtempSync(join(tmpdir(), 'bs-196-details-'))
  const src = await runPage(dir)
  check(src.blockPresent, 'part 2: with a package open, the Library window shows the block')
  check(src.heading === 'Open now: review package', `part 2: the block heading is "Open now: review package" (got "${src.heading}")`)
  check(src.labelInBlock, 'part 2: the hash is labelled `Unique identifier (SHA-256)`')
  check(src.hashInBlock, 'part 2: the block shows the FULL 64-character hash')
  check(/Made with BlotStudio 0\.2\.2/.test(src.block) && /older format/.test(src.block), 'part 2: made-with version and the older-format note')
  check(src.copied === HASH, 'part 2: Copy copies the full hash')
  check(src.copiedShown, 'part 2: after Copy the button reads `Copied` (MOT-5)')
  check(src.closeCalls === 1, 'part 2: Close package calls reviewPackage.close once')
  check(src.rowNames.join('|') === 'QA blot library|paper|old', `part 2: the recent list shows the library, the package and the missing package (got ${src.rowNames.join('|')})`)
  check(src.rowTags.join('|') === '|Review package|Review package', 'part 2: only the package rows carry the `Review package` tag')
  check(src.openPathCalls[0] === 'C:/shared/paper.blotreview', `part 2: choosing the package row calls openPath with its .blotreview path (calls: ${src.openPathCalls.join(', ') || 'none'})`)
  check(src.closedBlockWithoutPackage, 'part 2: with no package open the block is absent')
  check(src.errors.length === 0, `part 2: no page errors (${src.errors.join(' ')})`)

  console.log(failures.length === 0 ? `verify-review-details: all ${passed} checks passed` : `verify-review-details: ${failures.length} failed, ${passed} passed\n  ${failures.join('\n  ')}`)
  app.exit(failures.length === 0 ? 0 : 1)
}

void app.whenReady().then(main)
