// Prompt 193 - starts the REAL built app (out/main/index.js: real renderer, preload and IPC) inside an Electron test or dev script, on a temp userData folder, and gives a small driver
// (DOM clicks through executeJavaScript, real mouse events for hover, capturePage). The lesson of Prompt 190: a test that reads CSS text cannot see a button that draws invisibly; a test that
// asks the real window for the computed result can. Needs `npm run build` first (level 0 does it); `buildProblem()` says when the build is older than the source.
import { app, BrowserWindow } from 'electron'
import fs from 'node:fs'
import path from 'node:path'

function newest(dir: string, re: RegExp): number {
  let t = 0
  if (!fs.existsSync(dir)) return t
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) t = Math.max(t, newest(p, re))
    else if (re.test(e.name)) t = Math.max(t, fs.statSync(p).mtimeMs)
  }
  return t
}

// null = the build is there and newer than every source file; else the sentence to fail with
export function buildProblem(): string | null {
  const main = path.resolve('out/main/index.js')
  const html = path.resolve('out/renderer/index.html')
  if (!fs.existsSync(main) || !fs.existsSync(html)) return 'there is no build (out/): run `npm run build` first'
  const built = Math.min(fs.statSync(main).mtimeMs, newest(path.resolve('out/renderer/assets'), /\.(js|css)$/))
  const source = Math.max(newest(path.resolve('src'), /\.(ts|tsx|css)$/))
  return source > built + 1000 ? 'the build (out/) is older than the source: run `npm run build` first' : null
}

// call at the top level of the script, BEFORE the app is ready
export function prepareRealApp(userData: string): void {
  // Prompt 258 (OC-10): auto-release is Off in every real-app test unless the test asks for it (BS_AUTO_RELEASE=on before this call), so no slow test is ever paused
  if (process.env['BS_AUTO_RELEASE'] === undefined || process.env['BS_AUTO_RELEASE'] === '') process.env['BS_AUTO_RELEASE'] = 'off'
  // Prompt 272 (LI-1): the timed Library index rewrite is Off in every real-app test unless the test asks for it (BS_LIBRARY_INDEX=on), so no test's library gets extra files or work
  if (process.env['BS_LIBRARY_INDEX'] === undefined || process.env['BS_LIBRARY_INDEX'] === '') process.env['BS_LIBRARY_INDEX'] = 'off'
  // Prompt 338 (AS-1): every real-app test runs at the Standard animation speed unless it asks for another (BS_ANIMATION_SPEED before this call, or the app's own setting)
  if (process.env['BS_ANIMATION_SPEED'] === undefined || process.env['BS_ANIMATION_SPEED'] === '') process.env['BS_ANIMATION_SPEED'] = 'standard'
  // Prompt 322 (spec Rev 343 WN-2): BS_WELCOME_AT_START is gone with the start-time welcome view (the app always opens on its restored tab; Prepare with nothing selected
  // shows the welcome page in its canvas)
  app.setPath('userData', userData)
  app.setPath('sessionData', path.join(userData, 'session'))
  app.commandLine.appendSwitch('force-device-scale-factor', '1')
  app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion')
  app.commandLine.appendSwitch('disable-renderer-backgrounding')
  app.on('window-all-closed', () => undefined)
}

export interface RealApp {
  win: BrowserWindow
  js: <T = unknown>(code: string) => Promise<T>
  sleep: (ms: number) => Promise<void>
  size: (w: number, h: number) => Promise<void>
  hover: (x: number, y: number) => Promise<void>
  centerOf: (selector: string) => Promise<{ x: number; y: number } | null>
  clickEl: (predicate: string, selector?: string) => Promise<boolean>
  waitFor: (code: string, timeoutMs?: number) => Promise<boolean>
  shot: (file: string, rect?: { x: number; y: number; width: number; height: number }) => Promise<void>
  libraryPath: () => Promise<string | null>
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

// `mustBeUnder`: the app must have opened a library whose path is under this folder (the test's temp folder) - never a user's library
// Prompt 245: `held` = the library is expected to be held for the split dialog (Prompt 257: or the open-on-another-computer warning; nothing open); its held path must be under the test folder instead
export async function launchRealApp(mustBeUnder: string, options: { held?: boolean } = {}): Promise<RealApp> {
  const win = await new Promise<BrowserWindow>((resolve) => {
    app.once('browser-window-created', (_e, w) => resolve(w))
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require(path.resolve('out/main/index.js'))
  })
  win.webContents.setBackgroundThrottling(false)
  win.setContentSize(1280, 800)
  await new Promise<void>((resolve) => win.webContents.once('did-finish-load', () => resolve()))
  const wc = win.webContents
  const js = <T = unknown>(code: string): Promise<T> => wc.executeJavaScript(code, true) as Promise<T>
  const r: RealApp = {
    win,
    js,
    sleep,
    async size(w, h) {
      win.setContentSize(w, h)
      await sleep(500)
    },
    async hover(x, y) {
      wc.sendInputEvent({ type: 'mouseMove', x: Math.round(x), y: Math.round(y) })
      await sleep(250)
    },
    async centerOf(selector) {
      return js<{ x: number; y: number } | null>(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 } })()`)
    },
    async clickEl(predicate, selector = 'button, [role=button], [role=menuitem], [role=menuitemradio], [role=tab], label') {
      const ok = await js<boolean>(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(selector)})].filter((b) => b.offsetParent).find(${predicate}); if (!e) return false; e.click(); return true })()`)
      await sleep(450)
      return ok
    },
    // Prompt 262 (E-3): the code may give a promise (an IPC call such as window.api.tutorial.progress().then(...)); it is awaited in the page and its VALUE tested.
    // Before, `Boolean(promise)` was always true, so such a wait returned at once.
    async waitFor(code, timeoutMs = 15000) {
      const t0 = Date.now()
      while (Date.now() - t0 < timeoutMs) {
        if (await js<boolean>(`(async () => Boolean(await (${code})))()`).catch(() => false)) return true
        await sleep(200)
      }
      return false
    },
    async shot(file, rect) {
      await sleep(350)
      const img = rect ? await wc.capturePage(rect) : await wc.capturePage()
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, img.toPNG())
    },
    async libraryPath() {
      const s = await js<{ currentPath: string | null } | null>('window.api.library.getStatus()').catch(() => null)
      return s?.currentPath ?? null
    }
  }
  await sleep(2500)
  if (options.held) {
    const s = await js<{ isOpen: boolean; split?: { libraryPath: string } | null; openElsewhere?: { libraryPath: string } | null; syncWait?: { libraryPath: string } | null } | null>('window.api.library.getStatus()').catch(() => null)
    const heldPath = s?.split?.libraryPath ?? s?.openElsewhere?.libraryPath ?? s?.syncWait?.libraryPath ?? '' // Prompt 257: or held for the open-on-another-computer warning; Prompt 258: or `Waiting for OneDrive…`
    if (s?.isOpen || !heldPath.toLowerCase().startsWith(path.resolve(mustBeUnder).toLowerCase())) throw new Error(`the app did not hold a library under the test folder ("${heldPath}"): stopping before anything is read or written`)
    return r
  }
  const opened = (await r.libraryPath()) ?? ''
  if (!opened.toLowerCase().startsWith(path.resolve(mustBeUnder).toLowerCase())) throw new Error(`the app opened "${opened}", which is not under the test folder: stopping before anything is read or written`)
  return r
}

// Prompt 250 (SP-1): Settings shows one page at a time. Opens the window when it is closed (the title-bar gear), then shows the page whose list entry reads `title`.
export async function showSettingsPage(a: RealApp, title: string): Promise<boolean> {
  if (!(await a.js<boolean>(`document.querySelector('.bs-settings-modal') !== null`))) {
    await a.clickEl(`(b) => b.getAttribute('aria-label') === 'Settings'`, 'button')
    if (!(await a.waitFor(`document.querySelector('.bs-settings-modal') !== null`, 8000))) return false
  }
  await a.clickEl(`(b) => b.textContent.trim() === ${JSON.stringify(title)}`, '.bs-settings-nav [role="tab"]')
  return a.waitFor(`document.querySelector('.bs-settings-nav [aria-selected="true"]')?.textContent.trim() === ${JSON.stringify(title)}`, 4000)
}

// ST-2 (Prompt 343): the X at the top right closes Settings (there is no `Close` button at the bottom any more).
export async function closeSettings(a: RealApp): Promise<boolean> {
  await a.clickEl('() => true', '.bs-settings-modal:not(.bs-motion-ghost) .bs-settings-x')
  return a.waitFor(`document.querySelector('.bs-settings-modal:not(.bs-motion-ghost)') === null`, 4000)
}
// ST-4 (Prompt 343): an on / off row of the shown page, by its label: its state (null = no such row), and a click on it.
export function settingsSwitch(a: RealApp, label: string): Promise<{ on: boolean; disabled: boolean; note: string } | null> {
  return a.js(`(() => { const i = [...document.querySelectorAll('.bs-settings-body [role="switch"]')].find((x) => x.offsetParent && x.getAttribute('aria-label') === ${JSON.stringify(label)}); return i ? { on: i.checked, disabled: i.disabled, note: i.closest('label').querySelector('.bs-settings-row-note')?.textContent ?? '' } : null })()`)
}
export function clickSettingsSwitch(a: RealApp, label: string): Promise<boolean> {
  return a.clickEl(`(i) => i.getAttribute('aria-label') === ${JSON.stringify(label)}`, '.bs-settings-body [role="switch"]')
}
// a choice of a segmented control or a theme picture of the shown page: `group` is the control's accessible name
export function clickSettingsChoice(a: RealApp, group: string, choice: string): Promise<boolean> {
  return a.clickEl(`(l) => l.textContent.trim() === ${JSON.stringify(choice)}`, `.bs-settings-body [role="radiogroup"][aria-label="${group}"] label`)
}

// ST-6 (Prompt 344): `Speed` and `Follow Windows` on Settings > Appearance; false = the page or the choice is not there
export async function chooseSpeed(a: RealApp, choice: 'Off' | 'Fades only' | 'Standard' | 'Relaxed' | 'Slow'): Promise<boolean> {
  return (await showSettingsPage(a, 'Appearance')) && (await clickSettingsChoice(a, 'Animation speed', choice))
}

// colour helpers for the contrast checks: 'rgb(r, g, b)' / 'rgba(r, g, b, a)' -> [r, g, b, a]
export function parseColour(c: string): [number, number, number, number] {
  // Prompt 278: a color-mix() result computes to `color(srgb r g b / a)` (0..1 channels)
  const srgb = c.match(/color\(srgb ([\d.e-]+) ([\d.e-]+) ([\d.e-]+)(?: \/ ([\d.e-]+))?\)/)
  if (srgb) return [Number(srgb[1]) * 255, Number(srgb[2]) * 255, Number(srgb[3]) * 255, srgb[4] === undefined ? 1 : Number(srgb[4])]
  const m = c.match(/rgba?\(([^)]+)\)/)
  if (!m) return [0, 0, 0, 0]
  const p = m[1].split(',').map((x) => Number(x.trim()))
  return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1]
}
export function luminance([r, g, b]: [number, number, number, number]): number {
  const f = (v: number): number => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
  }
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
}
export function contrastRatio(a: [number, number, number, number], b: [number, number, number, number]): number {
  const la = luminance(a)
  const lb = luminance(b)
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

// Prompt 202 (design laws: text 12 px or larger, contrast 4.5:1, nothing cut off) - read from the DRAWN page of the real app, for the element `selector` and every element inside it that holds its own text.
// Runs in the page: the colour behind a text is composited from its ancestors' painted backgrounds (the first opaque one ends the walk; white when none). Disabled controls are exempt (WCAG). Returns the problems; an empty list means none.
function drawnTextScan(selector: string): string[] {
  const problems: string[] = []
  const root = document.querySelector(selector) as HTMLElement | null
  if (!root) return ['no element ' + selector]
  const parse = (c: string): number[] | null => {
    const m = c.match(/rgba?\(([^)]+)\)/)
    if (!m) return null
    const p = m[1].split(',').map(Number)
    return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1]
  }
  const lum = (c: number[]): number => {
    const f = (v: number): number => {
      const s = v / 255
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
    }
    return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2])
  }
  const behind = (el: HTMLElement): number[] => {
    const layers: number[][] = []
    for (let e: HTMLElement | null = el; e; e = e.parentElement) {
      const c = parse(getComputedStyle(e).backgroundColor)
      if (c && c[3] > 0) {
        layers.push(c)
        if (c[3] >= 1) break
      }
    }
    let base = [255, 255, 255, 1]
    for (let i = layers.length - 1; i >= 0; i--) {
      const c = layers[i]
      base = [c[0] * c[3] + base[0] * (1 - c[3]), c[1] * c[3] + base[1] * (1 - c[3]), c[2] * c[3] + base[2] * (1 - c[3]), 1]
    }
    return base
  }
  const rootRect = root.getBoundingClientRect()
  if (rootRect.left < -0.5 || rootRect.top < -0.5 || rootRect.right > window.innerWidth + 0.5 || rootRect.bottom > window.innerHeight + 0.5) problems.push(`${selector} is not inside the window`)
  if (root.scrollWidth > root.clientWidth + 1) problems.push(`${selector} scrolls sideways (${root.scrollWidth} of ${root.clientWidth})`)
  const all = [root, ...Array.from(root.querySelectorAll<HTMLElement>('*'))]
  for (const el of all) {
    const own = Array.from(el.childNodes).some((n) => n.nodeType === Node.TEXT_NODE && (n.textContent || '').trim() !== '')
    if (!own || !el.offsetParent) continue
    if (el.closest(':disabled, [aria-disabled="true"]')) continue
    const cs = getComputedStyle(el)
    const label = ((el.textContent || '').trim().slice(0, 40) || el.tagName).replace(/\s+/g, ' ')
    const size = parseFloat(cs.fontSize)
    if (size < 12) problems.push(`"${label}" is ${size} px (12 px or larger)`)
    const fg = parse(cs.color)
    const bg = behind(el)
    if (fg) {
      const a = fg[3]
      const mixed = [fg[0] * a + bg[0] * (1 - a), fg[1] * a + bg[1] * (1 - a), fg[2] * a + bg[2] * (1 - a), 1]
      const hi = Math.max(lum(mixed), lum(bg))
      const lo = Math.min(lum(mixed), lum(bg))
      const ratio = (hi + 0.05) / (lo + 0.05)
      if (ratio < 4.5) problems.push(`"${label}" reads at ${ratio.toFixed(2)}:1 (${cs.color} on ${bg.slice(0, 3).map(Math.round).join(', ')})`)
    }
    // Prompt 207: a text cut with an ellipsis is a deliberate truncation (CB-2: the one tag that does not fit); it passes when the full text is the hover title of its row
    const ellipsised = cs.textOverflow === 'ellipsis' && (el.closest('[title]')?.getAttribute('title') || '').includes((el.textContent || '').trim())
    if (el.scrollWidth > el.clientWidth + 1 && cs.overflowX !== 'visible' && cs.overflowX !== 'clip' && !ellipsised) problems.push(`"${label}" is cut off sideways (${el.scrollWidth} of ${el.clientWidth})`)
  }
  return problems
}

// the drawn-text rules above, asked of the running app (see drawnTextScan)
export async function drawnTextProblems(a: RealApp, selector: string): Promise<string[]> {
  return a.js<string[]>(`(${drawnTextScan.toString()})(${JSON.stringify(selector)})`)
}
