// Prompt 190 - DEV-ONLY: screenshots of the REAL built app (out/main/index.js + out/renderer, the real preload and IPC) on the SYNTHETIC library from qa-lib-190. Nothing here is a mock.
// A tiny Electron wrapper: it points the app's userData at a lane temp folder (so the user's real settings and library are never read or written), `require`s the built main bundle,
// takes the window it opens, then drives it (DOM clicks through executeJavaScript, real mouse events for hover) and saves `webContents.capturePage()` pictures.
//   npm run build   (the pictures show what the last build holds)
//   npx tsc -p tsconfig.scripts.json --outDir out-scripts-190
//   env -u ELECTRON_RUN_AS_NODE QA_ROOT=<qa-lib-190 --out folder> QA_SESSION=light QA_SHOTS=qa-shots/190 npx electron out-scripts-190/scripts/dev/qa-shots-190.js
// QA_SESSION: light | dark | review | tutorial (one app run each: view-only and the tutorial are process state). QA_EXPLORE=<file.js> runs a driver file instead of the session.
import { app, BrowserWindow } from 'electron'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { unpackReviewPackage } from '../../src/main/reviewPackage/openPackage'

const root = process.env['QA_ROOT'] ?? ''
const session = process.env['QA_SESSION'] ?? 'light'
const shotsDir = path.resolve(process.env['QA_SHOTS'] ?? 'qa-shots/190')
const explore = process.env['QA_EXPLORE'] ?? ''
// the tutorial sessions (tutorial1 / tutorial5 / tutorial6 = start at that step) share one app folder
const udName = session.startsWith('tutorial') ? 'tutorial' : session
if (!root || !fs.existsSync(path.join(root, `ud-${udName}`))) throw new Error(`QA_ROOT/ud-${udName} not found (run qa-lib-190 first)`)

// the app's folders live in the lane temp folder; set BEFORE the app's own main code runs
const userData = path.join(root, `ud-${udName}`)
app.setPath('userData', userData)
app.setPath('sessionData', path.join(userData, 'session'))
app.commandLine.appendSwitch('force-device-scale-factor', '1')
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion')
app.commandLine.appendSwitch('disable-renderer-backgrounding')
app.on('window-all-closed', () => undefined)

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
fs.mkdirSync(shotsDir, { recursive: true })
const manifest: string[] = []

export interface Driver {
  win: BrowserWindow
  js: <T = unknown>(code: string) => Promise<T>
  shot: (name: string, rect?: { x: number; y: number; width: number; height: number }) => Promise<void>
  size: (w: number, h: number) => Promise<void>
  hover: (x: number, y: number) => Promise<void>
  mouseClick: (x: number, y: number) => Promise<void>
  rightClick: (x: number, y: number) => Promise<void>
  key: (name: string) => Promise<void>
  clickEl: (predicate: string, selector?: string) => Promise<boolean>
  waitFor: (code: string, timeoutMs?: number) => Promise<boolean>
  clickText: (text: string, within?: string) => Promise<boolean>
  centerOf: (selector: string) => Promise<{ x: number; y: number } | null>
  sleep: (ms: number) => Promise<void>
  log: (...a: unknown[]) => void
  userData: string
}

function makeDriver(win: BrowserWindow): Driver {
  const wc = win.webContents
  const js = <T = unknown>(code: string): Promise<T> => wc.executeJavaScript(code, true) as Promise<T>
  const d: Driver = {
    win,
    userData,
    js,
    log: (...a) => console.log('[qa]', ...a),
    sleep,
    async shot(name, rect) {
      await sleep(350)
      const img = rect ? await wc.capturePage(rect) : await wc.capturePage()
      const file = path.join(shotsDir, `${name}.png`)
      fs.writeFileSync(file, img.toPNG())
      const s = img.getSize()
      manifest.push(`${name}.png ${s.width}x${s.height}`)
      console.log('[qa] shot', name, `${s.width}x${s.height}`)
    },
    async size(w, h) {
      win.setContentSize(w, h)
      await sleep(500)
    },
    async hover(x, y) {
      wc.sendInputEvent({ type: 'mouseMove', x: Math.round(x), y: Math.round(y) })
      await sleep(250)
    },
    async mouseClick(x, y) {
      wc.sendInputEvent({ type: 'mouseMove', x: Math.round(x), y: Math.round(y) })
      wc.sendInputEvent({ type: 'mouseDown', x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 })
      wc.sendInputEvent({ type: 'mouseUp', x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 })
      await sleep(300)
    },
    async rightClick(x, y) {
      wc.sendInputEvent({ type: 'mouseMove', x: Math.round(x), y: Math.round(y) })
      wc.sendInputEvent({ type: 'mouseDown', x: Math.round(x), y: Math.round(y), button: 'right', clickCount: 1 })
      wc.sendInputEvent({ type: 'mouseUp', x: Math.round(x), y: Math.round(y), button: 'right', clickCount: 1 })
      await sleep(400)
    },
    async key(name) {
      wc.sendInputEvent({ type: 'keyDown', keyCode: name })
      wc.sendInputEvent({ type: 'keyUp', keyCode: name })
      await sleep(300)
    },
    // click the first VISIBLE element (default: buttons) for which the predicate source (e.g. "b => b.title === 'X'") is true
    async clickEl(predicate, selector = 'button, [role=button], [role=menuitem], [role=menuitemradio], [role=tab]') {
      const ok = await js<boolean>(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(selector)})].filter((b) => b.offsetParent).find(${predicate}); if (!e) return false; e.click(); return true })()`)
      await sleep(450)
      return ok
    },
    async waitFor(code, timeoutMs = 15000) {
      const t0 = Date.now()
      while (Date.now() - t0 < timeoutMs) {
        if (await js<boolean>(`Boolean(${code})`).catch(() => false)) return true
        await sleep(200)
      }
      return false
    },
    async clickText(text, within) {
      const ok = await js<boolean>(`(() => {
        const scope = ${within ? `document.querySelector(${JSON.stringify(within)})` : 'document'}
        if (!scope) return false
        const want = ${JSON.stringify(text)}
        const els = [...scope.querySelectorAll('button, [role=button], [role=menuitem], [role=menuitemradio], [role=tab], a, label, li, summary')]
        const el = els.find((e) => (e.textContent || '').replace(/\\s+/g, ' ').trim() === want) || els.find((e) => (e.textContent || '').replace(/\\s+/g, ' ').trim().startsWith(want))
        if (!el) return false
        el.click()
        return true
      })()`)
      await sleep(350)
      return ok
    },
    async centerOf(selector) {
      return js<{ x: number; y: number } | null>(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()`)
    }
  }
  return d
}

// The review session: the launch flow consumes open.json ONCE, so every run unpacks the package afresh (the same thing `Open review package` does before it relaunches).
async function prepareReviewSession(): Promise<void> {
  const cacheBase = path.join(userData, 'review-packages')
  fs.rmSync(cacheBase, { recursive: true, force: true })
  fs.mkdirSync(cacheBase, { recursive: true })
  const target = path.join(root, 'pkg', 'My paper.blotreview')
  const un = await unpackReviewPackage(target, cacheBase)
  fs.writeFileSync(
    path.join(cacheBase, 'open.json'),
    JSON.stringify({ name: un.name, fileName: path.basename(target), sha256: un.sha256, altered: un.altered, madeWith: un.manifest.app?.version ?? null, migratedFromSchema: null, cacheDir: un.cacheDir, libraryRoot: un.libraryRoot })
  )
}

async function main(): Promise<void> {
  const settingsPath = path.join(userData, 'settings.json')
  const realSettings = path.join(process.env['APPDATA'] ?? '', 'BlotStudio', 'settings.json')
  const hash = (p: string): string => (fs.existsSync(p) ? createHash('sha256').update(fs.readFileSync(p)).digest('hex') : 'absent')
  const realBefore = hash(realSettings)
  if (session === 'review') await prepareReviewSession()
  const win = await new Promise<BrowserWindow>((resolve) => {
    app.once('browser-window-created', (_e, w) => resolve(w))
    // the app's own main bundle (built by `npm run build`): the real renderer, preload and IPC
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require(path.resolve('out/main/index.js'))
  })
  win.webContents.setBackgroundThrottling(false)
  win.setContentSize(1280, 800)
  await new Promise<void>((resolve) => win.webContents.once('did-finish-load', () => resolve()))
  const d = makeDriver(win)
  await d.sleep(2500)
  // the guard: the app must have opened a library UNDER the lane temp folder (never the user's)
  const status = await d.js<{ path?: string; libraryPath?: string } | null>(`window.api.library.getStatus ? window.api.library.getStatus() : null`).catch(() => null)
  const opened = JSON.stringify(status ?? {})
  d.log('library status', opened.slice(0, 300))
  const under = (opened.toLowerCase().replace(/\\\\/g, '\\') ).includes(path.resolve(root).toLowerCase())
  if (!under) {
    d.log('GUARD: the app did not open a library under the lane folder; stopping before any picture')
    app.exit(3)
    return
  }
  d.log('settings seed', fs.existsSync(settingsPath) ? 'present' : 'missing')
  if (explore) {
    const fn = new Function('d', 'fs', 'path', `return (async () => { ${fs.readFileSync(explore, 'utf8')} })()`) as (d: Driver, fs: typeof import('node:fs'), path: typeof import('node:path')) => Promise<void>
    await fn(d, fs, path)
  } else {
    const steps = await import('./qa-shots-190-steps')
    await steps.runSession(session, d)
  }
  fs.appendFileSync(path.join(shotsDir, '_manifest.txt'), manifest.map((m) => `${session}: ${m}`).join('\n') + (manifest.length ? '\n' : ''))
  const realAfter = hash(realSettings)
  console.log(`[qa] the user's real settings.json unchanged: ${realBefore === realAfter} (${realBefore.slice(0, 12)})`)
  app.exit(0)
}

void app.whenReady().then(() => {
  main().catch((error) => {
    console.error('[qa] failed', error)
    app.exit(1)
  })
})
