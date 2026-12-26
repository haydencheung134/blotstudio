// Prompt 186 (spec Rev 287 amendment GA-1..GA-5, UI-39) - Gallery and chrome, on the REAL components in a hidden Chromium window with the app's own CSS:
//   GA-2  the selection bar has one `Copy ▾` menu (Copy; Copy as one image for several figures; Copy as SVG for one) and no separate copy buttons; `Save to folder ▾` lists PNG, SVG, TIFF
//   GA-3  `Verify passport` is gone from the Gallery and lives in Settings > Save; its window is mounted at app level and stays (with its result) when Settings closes
//   GA-4  the crop browser slider says Details, List, Grid, Cards; the stored ids are unchanged; the labels sit clear of each other at the narrow default width
//   GA-5  in `Cards` (id largeCards) the picture fills its card inside the CB-1 6 px inset (Prompt 197): no see-through margin, no checkerboard; the card keeps its column width
//   UI-39 the four title-bar icons share ONE stroke weight (thinner than before) and one size; the Recycle Bin is an original bin-with-arrows drawing
//   (GA-1's TIFF in a folder is in verify-figure-tiff; the context-menu entry carries `inPackage` here)
//   npm run verify -- --lane 186 --only gallery-chrome
import { app, BrowserWindow } from 'electron'
import { build } from 'esbuild'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CROP_BROWSER_MODES, normalizeCropBrowserViewMode } from '../src/shared/cropBrowserView'

const root = process.cwd()
let passed = 0
const failures: string[] = []
function check(condition: unknown, message: string): void {
  if (condition) passed++
  else failures.push(message)
}
const R = 'src/renderer/src'
const read = (rel: string): string => readFileSync(join(root, rel), 'utf8')

// ---------- plain checks ----------
{
  check(CROP_BROWSER_MODES.map((m) => m.label).join() === 'Details,List,Grid,Cards', 'GA-4: the labels are Details, List, Grid, Cards')
  check(CROP_BROWSER_MODES.map((m) => m.mode).join() === 'details,list,cards,largeCards', 'GA-4: the stored ids are unchanged (cards = Grid, largeCards = Cards)')
  for (const id of ['details', 'list', 'cards', 'largeCards']) check(normalizeCropBrowserViewMode(id) === id, `GA-4: a stored "${id}" still reads back`)
  check(normalizeCropBrowserViewMode('Large cards') === 'list' && normalizeCropBrowserViewMode('grid') === 'list', 'GA-4: a label is not an id (the old and new label texts are not stored values)')
  const galleryFiles = readdirSync(join(root, R, 'components/gallery')).filter((f) => /\.tsx?$/.test(f)).map((f) => read(`${R}/components/gallery/${f}`)).join('\n')
  check(!/Verify passport|verify-passport|VerifyPassportDialog|setVerifying/.test(galleryFiles), 'GA-3: nothing in the Gallery mentions Verify passport (not in either toolbar state)')
  const settings = read(`${R}/components/SettingsModal.tsx`)
  const exportSection = settings.slice(settings.indexOf('<SettingsSection page="save">'), settings.indexOf('<SettingsSection page="display">'))
  // IR-8 (Prompt 239): the passport switch is gone; its note (now about the library's passports folder) still comes right before `Verify passport`
  check(/passports folder[\s\S]*Get Figure Passport[\s\S]*Verify passport/.test(exportSection) && !/Write a Figure Passport with every/.test(exportSection), 'GA-3: Settings > Save holds `Verify passport` right after the passport note (IR-8: no switch)')
  check(/onClick=\{openVerifyPassport\}/.test(exportSection), 'GA-3: the Settings button opens the app-level window')
  const app = read(`${R}/App.tsx`)
  check((app.match(/<VerifyPassportHost \/>/g) ?? []).length === 1 && app.indexOf('<VerifyPassportHost />') > app.indexOf('<SettingsModal '), 'GA-3: the check window is mounted ONCE at the top of the app, after (above) Settings')
  const users = readdirSync(join(root, R), { recursive: true, withFileTypes: false }).map(String).filter((f) => /\.tsx?$/.test(f) && /import \{[^}]*openVerifyPassport/.test(read(`${R}/${f}`))).map((f) => f.replace(/\\/g, '/'))
  check(users.sort().join() === 'components/SettingsModal.tsx', `GA-3: only Settings opens it through the app-level state (${users.join(', ')})`)
  const menu = read(`${R}/components/gallery/GalleryView.tsx`)
  // Prompt 284 (K-12) changed these checks: `Save as TIFF` and `Copy as SVG` became the one `Save as` / `Copy` in the format chosen in the menu's format row
  const saveAs = menu.match(/label: 'Save as',\s*inPackage: true/)
  check(saveAs !== null && /\{ key: 'format', custom: <FormatRow key="format" \/>, inPackage: true \}/.test(menu), 'Prompt 184 reconcile: the context-menu `Save as` (and its format row) work in a review package, so they carry inPackage: true')
  check(/label: several \? `Copy \$\{targets\.length\} figures` : 'Copy',\s*inPackage: true/.test(menu) && /label: 'Copy as one image', inPackage: true/.test(menu), 'Prompt 184 reconcile: the right-click Copy entries still carry inPackage: true')
  const css = read(`${R}/components/figures/CropBrowser.css`)
  const largeRule = css.slice(css.indexOf('.bs-crop-browser-item--largeCards .bs-crop-browser-card-thumb {'))
  const ruleBody = largeRule.slice(0, largeRule.indexOf('}'))
  check(/height: auto/.test(ruleBody) && /width: 100%/.test(ruleBody) && /background: none/.test(ruleBody) && !/height: 150px/.test(ruleBody), 'GA-5: the Cards picture is the card width at its own aspect, no fixed 150 px box, no checkerboard')
  const top = read(`${R}/components/TopBar.tsx`)
  check(!/<svg/.test(top) && /<SearchIcon \/>/.test(top) && /<SettingsIcon \/>/.test(top) && /<RecycleBinIcon \/>/.test(top) && /<ClipboardIcon \/>/.test(top), 'UI-39: the title bar draws its four icons from the one icon set (no inline svg left)')
  check(/title="Search library/.test(top) && /title="Settings"/.test(top) && /Recycle Bin/.test(top) && /title="Clipboard: the latest things you copied/.test(top), 'UI-39: the tooltips and labels are kept')
}

async function runPage(dir: string): Promise<Record<string, unknown>> {
  const rr = join(root, R).replace(/\\/g, '/')
  const entry = join(dir, 'entry.tsx')
  writeFileSync(
    entry,
    `
import { createElement, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import GallerySelectionBar from '${rr}/components/gallery/GallerySelectionBar'
import SettingsModal from '${rr}/components/SettingsModal'
import VerifyPassportHost from '${rr}/components/passport/VerifyPassportHost'
import { ClipboardIcon, RecycleBinIcon, SearchIcon, SettingsIcon, TOPBAR_ICON_STROKE, TOPBAR_ICON_SIZE } from '${rr}/components/TopBarIcons'
import { placeViewLabels, viewStopX, viewLabelAnchor, CROP_BROWSER_MODES } from '${root.replace(/\\/g, '/')}/src/shared/cropBrowserView'
const w = window as unknown as Record<string, unknown>
const errs: string[] = []
window.addEventListener('error', (e) => errs.push(e.message))
w.errs = errs
const make = (path: string): unknown => new Proxy(function () {}, { get: (_t, k) => (k === 'then' ? undefined : make(path + '.' + String(k))), apply: () => Promise.resolve(path.startsWith('api.storage.') ? null : path === 'api.fileNav.readSettings' ? {} : path === 'api.passport.pickVerifyInput' ? 'C:/synthetic/figure.png' : path === 'api.passport.verify' ? { ok: false, reason: 'synthetic result: not a figure' } : undefined) })
w.api = make('api')
const calls: string[] = []
w.calls = calls
const noop = (name: string) => () => { calls.push(name) }
w.bs = {
  mountBar(host: HTMLElement, count: number) {
    calls.length = 0
    flushSync(() => createRoot(host).render(createElement(GallerySelectionBar as never, {
      count, allStarred: false, onCopy: noop('copy'), onCopyOne: noop('copyOne'), onCopySvg: noop('copySvg'), onSave: (f: string) => calls.push('save:' + f), onStar: noop('star'), onClear: noop('clear'), onCreatePackage: noop('pkg')
    } as never)))
  },
  mountSettings(host: HTMLElement) {
    function Shell(): JSX.Element {
      const [open, setOpen] = useState(true)
      w.setSettingsOpen = setOpen
      return createElement('div', null, createElement(SettingsModal as never, { isOpen: open, onClose: () => setOpen(false) } as never), createElement(VerifyPassportHost as never))
    }
    flushSync(() => createRoot(host).render(createElement(Shell)))
  },
  mountIcons(host: HTMLElement) {
    flushSync(() => createRoot(host).render(createElement('div', null, createElement(SearchIcon), createElement(SettingsIcon), createElement(RecycleBinIcon), createElement(ClipboardIcon))))
  },
  strokeConst: TOPBAR_ICON_STROKE,
  sizeConst: TOPBAR_ICON_SIZE,
  place: (track: number, widths: number[]) => placeViewLabels(track, widths),
  stopX: (i: number, n: number, track: number) => viewStopX(i, n, track),
  anchor: (i: number, n: number) => viewLabelAnchor(i, n),
  labels: CROP_BROWSER_MODES.map((m) => m.label)
}
`
  )
  const out = await build({ entryPoints: [entry], bundle: true, write: false, format: 'iife', platform: 'browser', jsx: 'automatic', loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' }, nodePaths: [join(root, 'node_modules')], logLevel: 'silent', define: { 'process.env.NODE_ENV': '"production"' } })
  writeFileSync(join(dir, 'bundle.js'), out.outputFiles[0].text)
  const cssFiles = ['styles/tokens.css', 'components/gallery/GalleryView.css', 'components/figures/CropBrowser.css', 'components/SettingsModal.css', 'components/import/DuplicateResolutionModal.css', 'components/transfer/PasteEditsDialog.css', 'components/passport/VerifyPassportDialog.css']
  const css = cssFiles.map((c) => readFileSync(join(root, R, c), 'utf8')).join('\n')
  writeFileSync(join(dir, 'index.html'), `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body style="margin:0;font:13px sans-serif"><div id="root" style="width:900px;height:700px;position:relative"></div><script src="bundle.js"></script></body></html>`)
  const win = new BrowserWindow({ show: false, width: 1000, height: 800 })
  try {
    await win.loadFile(join(dir, 'index.html'))
    return (await win.webContents.executeJavaScript(`(${async function () {
      const bs = (window as unknown as { bs: Record<string, (...a: never[]) => unknown> & { strokeConst: number; sizeConst: number; labels: string[] } }).bs
      const calls = (window as unknown as { calls: string[] }).calls
      const wait = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms))
      const settle = async (): Promise<void> => {
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
        await wait(60)
      }
      const root = document.getElementById('root')!
      const fresh = (): HTMLElement => {
        root.replaceChildren()
        const h = document.createElement('div')
        root.appendChild(h)
        return h
      }
      const out: Record<string, unknown> = {}
      const buttons = (): string[] => [...document.querySelectorAll('.bs-gallery-selbar button')].map((b) => (b.textContent ?? '').trim())
      const menuItems = (): string[] => [...document.querySelectorAll('.bs-gallery-savemenu button')].map((b) => (b.textContent ?? '').trim())
      const click = async (text: string, scope = '.bs-gallery-selbar'): Promise<void> => {
        ;([...document.querySelectorAll<HTMLButtonElement>(scope + ' button')].find((b) => (b.textContent ?? '').trim() === text))?.click()
        await settle()
      }

      // ---- GA-2: one figure
      bs.mountBar(fresh() as never, 1 as never)
      await settle()
      out.bar1 = buttons()
      await click('Copy ▾')
      out.menu1 = menuItems()
      await click('Copy as SVG', '.bs-gallery-savemenu')
      out.calls1 = [...calls]
      // several figures
      bs.mountBar(fresh() as never, 3 as never)
      await settle()
      out.bar3 = buttons()
      await click('Copy ▾')
      out.menu3 = menuItems()
      await click('Copy as one image', '.bs-gallery-savemenu')
      await click('Copy ▾')
      await click('Copy', '.bs-gallery-savemenu')
      out.calls3 = [...calls]
      // Save to folder
      await click('Save ▾') // Prompt 287 (I-24): the tray icon and the word Save
      out.saveMenu = menuItems()
      await click('As TIFF files', '.bs-gallery-savemenu')
      out.callsSave = [...calls]
      // one menu open at a time
      await click('Copy ▾')
      await click('Save ▾') // Prompt 287 (I-24): the tray icon and the word Save
      out.menusOpen = document.querySelectorAll('.bs-gallery-savemenu').length

      // ---- GA-3: Settings, then the window above it
      const host = fresh()
      bs.mountSettings(host as never)
      await settle()
      // Prompt 250 (SP-1): Settings shows one page at a time; `Verify passport` is on the Save page
      document.querySelector<HTMLButtonElement>('[data-settings-page="save"]')?.click()
      await settle()
      const verifyBtn = document.querySelector<HTMLButtonElement>('[data-tutorial="verify-passport"]')
      out.verifyInSettings = !!verifyBtn && !!document.querySelector('.bs-settings-modal')?.contains(verifyBtn)
      const exportSection = [...document.querySelectorAll('.bs-settings-section')].find((s) => s.querySelector('.bs-settings-section-title')?.textContent === 'Save')
      out.verifyInExport = !!exportSection && !!verifyBtn && exportSection.contains(verifyBtn)
      verifyBtn?.click()
      await settle()
      const dialogText = (): string => document.querySelector('.bs-verify')?.textContent ?? ''
      out.dialogOpened = dialogText().includes('synthetic result')
      // Settings closes (Settings' own Escape is ignored while the check window is on top; closing from outside, as App does)
      ;(window as unknown as { setSettingsOpen: (v: boolean) => void }).setSettingsOpen(false)
      await settle()
      out.settingsGone = document.querySelector('.bs-settings-modal') === null
      out.resultSurvives = dialogText().includes('synthetic result')
      ;[...document.querySelectorAll<HTMLButtonElement>('.bs-verify .bs-paste-edits-btn')].find((b) => b.textContent === 'Close')?.click()
      await settle()
      out.dialogClosed = document.querySelector('.bs-verify') === null

      // ---- GA-4: the slider labels at the default 196 px track, with the real CSS and font
      const widthsAt = (): number[] => {
        const box = document.createElement('div')
        box.className = 'bs-crop-view-labels'
        box.style.width = '196px'
        root.replaceChildren(box)
        const widths = bs.labels.map((label) => {
          const b = document.createElement('button')
          b.className = 'bs-crop-view-label'
          b.textContent = label
          box.appendChild(b)
          return b.offsetWidth
        })
        return widths
      }
      const widths = widthsAt()
      out.labelWidths = widths
      const gaps: Record<string, number[]> = {}
      for (const track of [196, 150, 120]) {
        const lefts = bs.place(track as never, widths as never) as number[]
        gaps[track] = lefts.slice(0, -1).map((l, i) => lefts[i + 1] - (l + widths[i]))
      }
      out.gaps = gaps
      const lefts196 = bs.place(196 as never, widths as never) as number[]
      const n = widths.length
      out.firstOnTick = Math.abs(lefts196[0] - (bs.stopX(0 as never, n as never, 196 as never) as number)) < 1e-9
      out.lastOnTick = Math.abs(lefts196[n - 1] + widths[n - 1] - (bs.stopX(n - 1 as never, n as never, 196 as never) as number)) < 1e-9
      out.wideNoNudge = (() => {
        const l = bs.place(400 as never, widths as never) as number[]
        return [1, 2].every((i) => Math.abs(l[i] - ((bs.stopX(i as never, n as never, 400 as never) as number) - widths[i] / 2)) < 1e-9)
      })()

      // ---- GA-5: a Cards (largeCards) card and a Grid (cards) card with a wide picture
      const png = (() => {
        const c = document.createElement('canvas')
        c.width = 300
        c.height = 80
        const g = c.getContext('2d')!
        g.fillStyle = '#336'
        g.fillRect(0, 0, 300, 80)
        return c.toDataURL()
      })()
      const cardPage = (kind: 'largeCards' | 'cards'): { scroll: HTMLElement; card: HTMLElement; img: HTMLElement } => {
        const scroll = document.createElement('div')
        scroll.className = 'bs-crop-browser-scroll--' + kind
        scroll.style.width = '260px'
        const card = document.createElement('button')
        card.className = 'bs-crop-browser-item bs-crop-browser-item--' + kind
        const img = document.createElement('img')
        img.className = 'bs-crop-browser-card-thumb'
        img.src = png
        const text = document.createElement('span')
        text.className = 'bs-crop-browser-card-text'
        text.textContent = 'Crop name'
        card.append(img, text)
        scroll.appendChild(card)
        root.replaceChildren(scroll)
        return { scroll, card, img }
      }
      const big = cardPage('largeCards')
      await new Promise((done) => { (big.img as HTMLImageElement).onload = () => done(null) })
      await settle()
      const cr = big.card.getBoundingClientRect()
      const ir = big.img.getBoundingClientRect()
      const cs = getComputedStyle(big.card)
      const is = getComputedStyle(big.img)
      const inner = cr.width - parseFloat(cs.borderLeftWidth) - parseFloat(cs.borderRightWidth) - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)
      out.cards = {
        cardWidth: cr.width,
        columnWidth: big.scroll.getBoundingClientRect().width - 16, // the grid's padding 2 x 8 px
        imgWidth: ir.width,
        innerWidth: inner,
        imgHeight: ir.height,
        wantHeight: (inner * 80) / 300,
        padding: cs.paddingLeft + ' ' + cs.paddingTop,
        insetLeft: parseFloat(cs.paddingLeft),
        insetTop: parseFloat(cs.paddingTop),
        imgBackground: is.backgroundImage + '|' + is.backgroundColor,
        imgLeftGap: ir.left - cr.left - parseFloat(cs.borderLeftWidth),
        imgTopGap: ir.top - cr.top - parseFloat(cs.borderTopWidth)
      }
      const grid = cardPage('cards')
      await new Promise((done) => { (grid.img as HTMLImageElement).onload = () => done(null) })
      await settle()
      out.gridHeight = grid.img.getBoundingClientRect().height // Grid keeps its 72 px box

      // ---- UI-39: the icons
      bs.mountIcons(fresh() as never)
      await settle()
      const svgs = [...document.querySelectorAll<SVGElement>('svg.bs-topbar-icon')]
      out.icons = svgs.map((s) => ({ w: s.getAttribute('width'), h: s.getAttribute('height'), vb: s.getAttribute('viewBox'), sw: getComputedStyle(s).strokeWidth, fill: s.getAttribute('fill'), paths: s.querySelectorAll('path,circle,rect').length }))
      out.strokeConst = bs.strokeConst
      out.sizeConst = bs.sizeConst
      out.errs = (window as unknown as { errs: string[] }).errs
      return out
    }})()`)) as Record<string, unknown>
  } finally {
    win.destroy()
  }
}

async function main(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'bs-186-'))
  try {
    const p = (await runPage(dir)) as Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
    check((p.errs as string[]).length === 0, `no page error (${(p.errs as string[]).join('; ')})`)
    // GA-2
    check(p.bar1.includes('Copy ▾') && !p.bar1.includes('Copy') && !p.bar1.includes('Copy as SVG') && !p.bar1.includes('Copy as one image'), `GA-2: one figure: the bar has \`Copy ▾\` and no separate copy button (${p.bar1.join(' | ')})`)
    check(p.menu1.join('|') === 'Copy|Copy as SVG', `GA-2: one figure: Copy ▾ holds Copy and Copy as SVG (${p.menu1.join(' | ')})`)
    check(p.calls1.join() === 'copySvg', 'GA-2: Copy as SVG in the menu copies as SVG')
    check(p.bar3.includes('Copy ▾') && !p.bar3.includes('Copy as one image') && !p.bar3.includes('Copy as SVG'), `GA-2: several figures: no separate copy buttons (${p.bar3.join(' | ')})`)
    check(p.menu3.join('|') === 'Copy|Copy as one image', `GA-2: several figures: Copy ▾ holds Copy and Copy as one image (${p.menu3.join(' | ')})`)
    check(p.calls3.join() === 'copyOne,copy', 'GA-2: the menu entries do what they say')
    check(p.saveMenu.join('|') === 'As PNG files|As SVG files|As TIFF files', `GA-1: Save to folder lists PNG, SVG and TIFF (${p.saveMenu.join(' | ')})`)
    check(p.callsSave.at(-1) === 'save:tiff', 'GA-1: `As TIFF files` saves as tiff')
    check(p.menusOpen === 1, 'GA-2: only one of the two menus is open at a time')
    // GA-3
    check(p.verifyInSettings && p.verifyInExport, 'GA-3: the real Settings window has `Verify passport` in its Save section')
    check(p.dialogOpened, 'GA-3: the button opens the check window with its result')
    check(p.settingsGone && p.resultSurvives, 'GA-3: the check window and its result are still there after Settings closes')
    check(p.dialogClosed, 'GA-3: `Close` closes the check window')
    // GA-4
    for (const [track, gaps] of Object.entries(p.gaps as Record<string, number[]>)) {
      if (track === '120') continue // narrower than any real pane; only that nothing is hidden
      check(gaps.every((g) => g >= 4 - 1e-6), `GA-4/UI-29: at a ${track} px track the labels (${(p.labelWidths as number[]).map((w) => Math.round(w)).join(' / ')} px wide) keep a gap of at least 4 px (${gaps.map((g) => g.toFixed(1)).join(', ')})`)
    }
    check(p.firstOnTick && p.lastOnTick, 'GA-4/UI-29: `Details` still starts at its tick and `Cards` still ends at its tick')
    check(p.wideNoNudge, 'GA-4/UI-29: on a wide track the middle labels sit exactly on their ticks (nothing moves unless two would touch)')
    // GA-5
    const c = p.cards
    // CB-1 (Prompt 197) changed this on purpose: the card has a 6 px inset (4 + 2 scale tokens) on top and both sides, and the picture fills the inside of that inset.
    // So the picture is the card's inner width, and the only margin left is the inset itself (no see-through gap beyond it).
    check(Math.abs(c.imgWidth - c.innerWidth) <= 2 && Math.abs(c.imgLeftGap - c.insetLeft) <= 0.5 && Math.abs(c.imgTopGap - c.insetTop) <= 0.5 && c.insetLeft >= 5.5 && c.insetLeft <= 6.5, `GA-5/CB-1: the picture fills the card inside its 6 px inset (img ${c.imgWidth.toFixed(1)} of inner ${c.innerWidth.toFixed(1)} px; gap left ${c.imgLeftGap.toFixed(1)} top ${c.imgTopGap.toFixed(1)}; inset ${c.insetLeft} ${c.insetTop}; card padding ${c.padding})`)
    check(Math.abs(c.imgHeight - c.wantHeight) <= 1.5, `GA-5: at its own aspect, no letterbox above or below (height ${c.imgHeight.toFixed(1)}, want ${c.wantHeight.toFixed(1)})`)
    check(/none/.test(c.imgBackground.split('|')[0]) && /rgba\(0, 0, 0, 0\)|transparent/.test(c.imgBackground.split('|')[1]), `GA-5: no checkerboard behind the picture (${c.imgBackground})`)
    check(Math.abs(c.cardWidth - c.columnWidth) <= 1, `GA-5: the card keeps its width, the whole column (${c.cardWidth.toFixed(1)} vs ${c.columnWidth.toFixed(1)})`)
    check(Math.abs(p.gridHeight - 72) <= 1, `GA-5: Grid (id cards) keeps its 72 px picture box (${p.gridHeight})`)
    // UI-39
    const icons = p.icons as Array<{ w: string; h: string; vb: string; sw: string; fill: string; paths: number }>
    check(icons.length === 4, `UI-39: four icons (search, settings, Recycle Bin, Clipboard) (${icons.length})`)
    check(new Set(icons.map((i) => i.sw)).size === 1 && parseFloat(icons[0].sw) === p.strokeConst, `UI-39: ONE stroke weight on all four (${icons.map((i) => i.sw).join(' / ')})`)
    check(p.strokeConst < 1.3, `UI-39: thinner than before (the old weights were 1.8 / 1.5 / 1.3 / 1.3; now ${p.strokeConst})`)
    check(new Set(icons.map((i) => `${i.w}x${i.h}:${i.vb}`)).size === 1 && icons[0].w === String(p.sizeConst), `UI-39: one size and one grid, so the rendered weight matches too (${icons[0].w}x${icons[0].h} on ${icons[0].vb})`)
    check(icons.every((i) => i.fill === 'none'), 'UI-39: all four are line icons (no fills)')
    check(icons[2].paths >= 2, 'UI-39: the Recycle Bin is drawn as a bin plus recycling arrows (two groups of strokes)')
  } catch (error) {
    failures.push(`page run failed: ${error instanceof Error ? error.message : String(error)}`)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
  for (const f of failures) console.error(`FAIL: ${f}`)
  console.log(failures.length === 0 ? `verify-gallery-chrome: all ${passed} checks passed` : `verify-gallery-chrome: ${failures.length} failed, ${passed} passed`)
  app.exit(failures.length === 0 ? 0 : 1)
}

void app.whenReady().then(main)
