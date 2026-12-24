// Prompt 184 (spec 10C RP-16, RP-20, RP-21, RP-22) - a review package: every control that cannot act is greyed with its value showing and `View only` on hover; no `View only`
// toasts; a right-click menu lists only entries that work (and does not open when none does); a selected crop has its frame but no resize / rotate handles; Explore stays live.
// Part 1 (source, no browser): no toast says `View only`; every right-click entry marked as working in a package is on the allowed list; the handle gates.
// Part 2 (real Chromium, Electron): the REAL CropToolbar, ContextMenu, drawCropOverlay and the shared greyed group, bundled with esbuild and rendered with the app's own CSS.
//   npm run verify -- --lane 184 --only review-greyed
import { app, BrowserWindow } from 'electron'
import { build } from 'esbuild'
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = process.cwd()
let passed = 0
const failures: string[] = []
function check(condition: unknown, message: string): void {
  if (condition) passed++
  else failures.push(message)
}
const R = 'src/renderer/src'
const read = (rel: string): string => readFileSync(join(root, rel), 'utf8')
function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) walk(full, out)
    else if (/\.(ts|tsx)$/.test(name)) out.push(full)
  }
  return out
}

// ---------- part 1: source ----------
{
  const files = walk(join(root, R))
  const toastCalls = files.filter((f) => /showToast\(\s*VIEW_ONLY_TIP/.test(readFileSync(f, 'utf8')))
  check(toastCalls.length === 0, `no \`View only\` toast anywhere in the renderer (found in: ${toastCalls.map((f) => f.slice(root.length + 1)).join(', ') || 'none'})`)
  const runner = read(`${R}/state/mutationRunner.ts`)
  check(/isViewOnlyNow\(\)\) \{[^}]*Promise\.reject/s.test(runner) && !/isViewOnlyNow\(\)\) \{\s*showToast/.test(runner), 'a write reaching runMutation in a package is refused with no toast')
  const app = read(`${R}/App.tsx`)
  check(/isViewOnlyError\(event\.reason\)\) return\s*\n\s*event\.preventDefault\(\)/.test(app) && !/showToast\(VIEW_ONLY_TIP/.test(app), 'App: a refused write is swallowed, with no toast')
  check(!/showToast\(VIEW_ONLY_TIP|View only\)/.test(read(`${R}/components/canvas/useAnnotations.ts`)), 'pressing a drawing tool in a package shows no toast')

  // every entry marked `inPackage: true` is one of the entries that work in a package
  const allowed = new Set([
    'Copy', 'Copy as image', 'Go to figure', 'Go to figure', 'Go to source', 'Open', 'Copy as one image', 'Copy as SVG', 'Compare', 'Save as PNG', 'Save as SVG', 'Save as TIFF', 'Copy region',
    'Switch to Background', 'Delete', 'Paste regions',
    'Re-draw and compare', // Prompt 236 (IR-2): Finish ▾ in a package; it only reads
    'Save as PDF', // Prompt 269 (PDF-1): a file the user picks, like Save as PNG (found by Prompt 272's review-area run)
    'Save as' // Prompt 284 (K-12): the Gallery's one `Save as` in the format row's format replaces Save as PNG / SVG / TIFF / PDF
  ])
  const dynamic = [/Copy \$\{[^}]+\} (figures|regions)/, /Compare \$\{[^}]+\} figures/, /Delete \$\{[^}]+\} regions/]
  const bad: string[] = []
  let flagged = 0
  for (const f of files) {
    const text = readFileSync(f, 'utf8')
    for (const m of text.matchAll(/label: ([^,\n]+),\s*inPackage: true/g)) {
      flagged++
      const label = m[1].trim()
      // GO_TO_SOURCE_LABEL is the shared constant for `Go to source` (navigateToImage.ts, Prompt 194)
      // REDRAW_COMPARE_LABEL is the shared constant for `Re-draw and compare` (shared/redrawCompare.ts, Prompt 236)
      const plain = label === 'GO_TO_SOURCE_LABEL' ? 'Go to source' : label === 'REDRAW_COMPARE_LABEL' ? 'Re-draw and compare' : /^['"](.*)['"]$/.exec(label)?.[1]
      const ok = plain !== undefined ? allowed.has(plain) : dynamic.some((d) => d.test(label)) || /\?\s*[`'"]/.test(label)
      if (!ok) bad.push(`${f.slice(root.length + 1)}: ${label}`)
    }
  }
  check(flagged >= 12 && bad.length === 0, `every right-click entry marked as working in a package is on the allowed list (${flagged} marked; not allowed: ${bad.join('; ') || 'none'})`)
  const writing = ['Rename', 'Delete crop', 'Save as new image', 'Group MW marker', 'Edit tags', 'Duplicate', 'Lock figure', 'Merge cells', 'Replace image', 'Star', 'Delete album', 'New folder']
  const marked = files.flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/label: ([^,\n]+),\s*inPackage: true/g)].map((m) => m[1]))
  check(!marked.some((l) => writing.some((w) => l.includes(w))), 'no entry that writes (rename, delete crop, tags, lock, merge, replace, star, ...) is marked as working in a package')
  const menu = read(`${R}/state/contextMenu.ts`)
  check(/isViewOnlyNow\(\)\)[\s\S]{0,200}kept\.length === 0\) return/.test(menu), 'a menu with nothing that works does not open')
  check(!/viewOnlyMenu/.test(read(`${R}/components/canvas/useCropCanvasInteraction.ts`)), 'the old greyed-entries filter is gone (RP-20 supersedes it)')

  // RP-21: no handles, no resize / rotate cursor
  check(/showHandles: [^\n]*&& !isViewOnlyNow\(\)/.test(read(`${R}/components/canvas/ImageCanvas.tsx`)), 'the canvas does not ask for crop handles in a package')
  check(/selected\.is_locked === 0 && !isViewOnlyNow\(\)\) \{/.test(read(`${R}/components/canvas/useCropCanvasInteraction.ts`)), 'hovering where a handle would be shows no resize / rotate cursor in a package')
  // the old Gallery / chart toasts
  check(/if \(isViewOnlyNow\(\)\) return(?! showToast)/.test(read(`${R}/components/gallery/GalleryView.tsx`)), 'Gallery: star / save-album in a package do nothing silently')
}

// ---------- part 2: Chromium ----------
interface PageResult {
  pickers: { disabled: boolean; ariaDisabled: string | null; title: string | null; shown: string; opened: boolean; clicks: number }[]
  ordinaryPickers: { disabled: boolean; clicks: number }[]
  quantify: { disabled: boolean; clicks: number; hasRegionsOutline: boolean }
  group: {
    selectValue: string
    selectText: string
    selectDisabled: boolean
    inputValue: string
    inputDisabled: boolean
    textareaDisabled: boolean
    buttonDisabled: boolean
    buttonClicks: number
    ariaDisabled: string | null
    titles: string[]
    opacity: string
    typed: string
  }
  groupOrdinary: { allEnabled: boolean; ariaDisabled: string | null; titles: (string | null)[]; buttonClicks: number }
  groupAfter: { titles: (string | null)[]; ariaDisabled: string | null }
  menu: {
    writing: number
    mixed: string[]
    dividers: string[]
    ordinary: string[]
    afterClose: number
    disabledReadOnly: number
  }
  overlay: { frameDrawn: boolean; handlesDrawn: boolean; samePixelsWithoutHandles: boolean }
  errs: string[]
}

async function runPage(dir: string): Promise<PageResult> {
  const entry = join(dir, 'entry.tsx')
  const rr = join(root, R).replace(/\\/g, '/')
  writeFileSync(entry, `
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import CropToolbar from '${rr}/components/canvas/CropToolbar'
import ContextMenu from '${rr}/components/ContextMenu'
import ViewOnlyFieldset from '${rr}/components/common/ViewOnlyFieldset'
import { setReviewSession } from '${rr}/state/viewOnly'
import { showContextMenu, hideContextMenu } from '${rr}/state/contextMenu'
import { drawCropOverlay } from '${rr}/components/canvas/cropRender'
const w = window as unknown as Record<string, unknown>
const errs: string[] = []
window.addEventListener('error', (e) => errs.push(e.message))
w.errs = errs
w.api = new Proxy(function () {}, { get: () => w.api, apply: () => Promise.resolve(undefined) })
const calls = { tool: 0, group: 0 }
const noop = (): void => {}
const toolbarProps = (activeTool: string | null, regions: number) => ({ activeTool, onSelectTool: () => { calls.tool++ }, quantDrawRole: 'signal', onSetQuantDrawRole: noop, quantDrawTool: null, onSetQuantDrawTool: noop, fullImageOn: false, fullImageDisabled: false, onToggleFullImage: noop, quantRegionCount: regions, useAsControl: null })
function Group(): JSX.Element {
  return createElement(ViewOnlyFieldset, null,
    createElement('select', { id: 'sel', defaultValue: 'b', title: 'Font' }, createElement('option', { value: 'a' }, 'Arial'), createElement('option', { value: 'b' }, 'Calibri'), createElement('option', { value: 'c' }, 'Times')),
    createElement('input', { id: 'inp', defaultValue: 'abc', title: 'Name' }),
    createElement('textarea', { id: 'ta', defaultValue: 'notes' }),
    createElement('button', { id: 'btn', onClick: () => { calls.group++ }, title: 'Bold' }, 'B'))
}
w.bs = {
  mountToolbar(host: HTMLElement, activeTool: string | null, regions: number) { flushSync(() => createRoot(host).render(createElement(CropToolbar as never, toolbarProps(activeTool, regions) as never))) },
  mountGroup(host: HTMLElement) { flushSync(() => createRoot(host).render(createElement(Group))) },
  mountMenu(host: HTMLElement) { flushSync(() => createRoot(host).render(createElement(ContextMenu))) },
  session(on: boolean) { flushSync(() => setReviewSession(on ? { name: 'p', fileName: 'p.blotreview', sha256: '0123456789abcdef'.repeat(4), altered: [], madeWith: '0.2.2', migratedFromSchema: null } : null)) },
  menu(entries: unknown[]) { flushSync(() => showContextMenu(10, 10, entries as never)) },
  closeMenu() { flushSync(() => hideContextMenu()) },
  overlay(canvas: HTMLCanvasElement, showHandles: boolean) {
    const ctx = canvas.getContext('2d')!
    drawCropOverlay(ctx, canvas.width, canvas.height, 1, [{ tool: 'rectangle', geometry: { x: 40, y: 40, width: 120, height: 80, rotationDeg: 0 }, isLocked: false, isOrphaned: false, isSelected: true, showHandles }] as never, null, null, null)
  },
  calls
}
`)
  const out = await build({ entryPoints: [entry], bundle: true, write: false, format: 'iife', platform: 'browser', jsx: 'automatic', loader: { '.css': 'empty' }, nodePaths: [join(root, 'node_modules')], logLevel: 'silent', define: { 'process.env.NODE_ENV': '"production"' } })
  writeFileSync(join(dir, 'bundle.js'), out.outputFiles[0].text)
  const css = ['styles/tokens.css', 'App.css', 'components/canvas/CropToolbar.css', 'components/canvas/ToolPicker.css', 'components/ContextMenu.css', 'components/common/ViewOnlyFieldset.css']
    .map((f) => {
      try {
        return readFileSync(join(root, R, f), 'utf8')
      } catch {
        return ''
      }
    })
    .join('\n')
  writeFileSync(join(dir, 'index.html'), `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body style="margin:0"><div id="root"></div><div id="menu"></div><script src="bundle.js"></script></body></html>`)
  const win = new BrowserWindow({ show: false, width: 1200, height: 800 })
  try {
    await win.loadFile(join(dir, 'index.html'))
    return (await win.webContents.executeJavaScript(`(${async function () {
      type Bs = {
        mountToolbar: (h: HTMLElement, tool: string | null, regions: number) => void
        mountGroup: (h: HTMLElement) => void
        mountMenu: (h: HTMLElement) => void
        session: (on: boolean) => void
        menu: (entries: unknown[]) => void
        closeMenu: () => void
        overlay: (c: HTMLCanvasElement, show: boolean) => void
        calls: { tool: number; group: number }
      }
      const bs = (window as unknown as { bs: Bs }).bs
      const wait = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms))
      const frames = async (): Promise<void> => {
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
        await wait(30)
      }
      const mk = (): HTMLElement => {
        const h = document.createElement('div')
        document.body.appendChild(h)
        return h
      }
      const fire = (el: Element, type: string): void => {
        el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0 }))
      }
      const click = (el: Element): void => (el as HTMLElement).click()

      // ---- the canvas bar ----
      const bar = mk()
      bs.session(true)
      bs.mountToolbar(bar, null, 2)
      await frames()
      const pickerEls = [...bar.querySelectorAll<HTMLElement>('.bs-tool-picker')].filter((el) => el.closest('.bs-toolbar-subbar') === null)
      const before = bs.calls.tool
      const pickers: Array<{ disabled: boolean; ariaDisabled: string | null; title: string | null; shown: string; opened: boolean; clicks: number }> = []
      for (const el of pickerEls) {
        const entryBtn = el.querySelector<HTMLButtonElement>('.bs-tool-picker__entry')!
        const c0 = bs.calls.tool
        click(entryBtn)
        click(el)
        fire(el, 'pointerdown')
        await wait(450) // longer than the press-and-hold delay
        fire(el, 'pointerup')
        entryBtn.dispatchEvent(new PointerEvent('pointerenter', { bubbles: true }))
        await wait(500) // longer than the hover delay
        pickers.push({
          disabled: entryBtn.disabled,
          ariaDisabled: el.getAttribute('aria-disabled'),
          title: el.getAttribute('title'),
          shown: (el.querySelector('.bs-tool-picker__label')?.textContent ?? '').trim(),
          opened: document.querySelector('.bs-tool-picker__list') !== null,
          clicks: bs.calls.tool - c0
        })
      }
      void before
      const quantBtn = bar.querySelector<HTMLButtonElement>('.bs-crop-toolbar-btn--quantify')!
      const q0 = bs.calls.tool
      click(quantBtn)
      const quantify = { disabled: quantBtn.disabled, clicks: bs.calls.tool - q0, hasRegionsOutline: quantBtn.classList.contains('bs-crop-toolbar-btn--quantify-regions') }

      bs.session(false)
      await frames()
      const ordinaryPickers: Array<{ disabled: boolean; clicks: number }> = []
      for (const el of [...bar.querySelectorAll<HTMLElement>('.bs-tool-picker')].filter((e) => e.closest('.bs-toolbar-subbar') === null)) {
        const entryBtn = el.querySelector<HTMLButtonElement>('.bs-tool-picker__entry')!
        const c0 = bs.calls.tool
        click(entryBtn)
        ordinaryPickers.push({ disabled: entryBtn.disabled, clicks: bs.calls.tool - c0 })
      }
      bs.session(true)
      await frames()

      // ---- the shared greyed group ----
      const g = mk()
      bs.mountGroup(g)
      await frames()
      const sel = g.querySelector<HTMLSelectElement>('#sel')!
      const inp = g.querySelector<HTMLInputElement>('#inp')!
      const ta = g.querySelector<HTMLTextAreaElement>('#ta')!
      const btn = g.querySelector<HTMLButtonElement>('#btn')!
      const fs = g.querySelector('fieldset')!
      const g0 = bs.calls.group
      click(btn)
      inp.focus()
      document.execCommand('insertText', false, 'zzz')
      const group = {
        selectValue: sel.value,
        selectText: sel.selectedOptions[0].textContent ?? '',
        selectDisabled: sel.matches(':disabled'),
        inputValue: inp.value,
        inputDisabled: inp.matches(':disabled'),
        textareaDisabled: ta.matches(':disabled'),
        buttonDisabled: btn.matches(':disabled'),
        buttonClicks: bs.calls.group - g0,
        ariaDisabled: fs.getAttribute('aria-disabled'),
        titles: [sel, inp, ta, btn].map((e) => e.getAttribute('title') ?? ''),
        opacity: getComputedStyle(fs).opacity,
        typed: inp.value
      }
      bs.session(false)
      await frames()
      const g1 = bs.calls.group
      click(btn)
      const groupOrdinary = {
        allEnabled: !sel.matches(':disabled') && !inp.matches(':disabled') && !ta.matches(':disabled') && !btn.matches(':disabled'),
        ariaDisabled: fs.getAttribute('aria-disabled'),
        titles: [sel, inp, ta, btn].map((e) => e.getAttribute('title')),
        buttonClicks: bs.calls.group - g1
      }
      bs.session(true)
      await frames()
      bs.session(false)
      await frames()
      const groupAfter = { titles: [sel, inp, ta, btn].map((e) => e.getAttribute('title')), ariaDisabled: fs.getAttribute('aria-disabled') }

      // ---- the right-click menu ----
      bs.session(true)
      const menuHost = mk()
      bs.mountMenu(menuHost)
      const items = (): string[] => [...document.querySelectorAll('[role="menu"] [role="menuitem"], .bs-context-menu button')].map((e) => (e.textContent ?? '').trim()).filter(Boolean)
      const dividers = (): number => document.querySelectorAll('[role="separator"], .bs-context-menu-divider').length
      const op = (): void => {}
      bs.menu([{ label: 'Rename', onClick: op }, { label: 'Delete', onClick: op }])
      await frames()
      const writing = items().length
      bs.closeMenu()
      bs.menu([{ label: 'Delete crop', onClick: op }, { divider: true }, { label: 'Copy', inPackage: true, onClick: op }, { divider: true }, { label: 'Rename', onClick: op }, { divider: true }, { label: 'Copy as image', inPackage: true, onClick: op }, { divider: true }])
      await frames()
      const mixed = items()
      const dividerAfterMixed = dividers()
      bs.closeMenu()
      bs.menu([{ label: 'Go to figure', inPackage: true, disabled: true, onClick: op }])
      await frames()
      const disabledReadOnly = items().length
      bs.closeMenu()
      bs.session(false)
      bs.menu([{ label: 'Delete crop', onClick: op }, { divider: true }, { label: 'Copy', inPackage: true, onClick: op }, { label: 'Rename', onClick: op }])
      await frames()
      const ordinary = items()
      bs.closeMenu()
      await frames()
      const afterClose = items().length

      // ---- the crop frame without handles ----
      const mkCanvas = (): HTMLCanvasElement => {
        const c = document.createElement('canvas')
        c.width = 220
        c.height = 160
        return c
      }
      const a = mkCanvas()
      const b = mkCanvas()
      bs.overlay(a, true)
      bs.overlay(b, false)
      const px = (c: HTMLCanvasElement, x: number, y: number): number => c.getContext('2d')!.getImageData(x, y, 1, 1).data[3]
      const frameDrawn = px(b, 100, 40) > 0 && px(b, 40, 80) > 0 // the top and left edges of the frame, no handles
      let diff = 0
      const da = a.getContext('2d')!.getImageData(0, 0, 220, 160).data
      const db = b.getContext('2d')!.getImageData(0, 0, 220, 160).data
      for (let i = 3; i < da.length; i += 4) if (da[i] !== db[i]) diff++
      bs.session(false)
      return {
        pickers,
        ordinaryPickers,
        quantify,
        group,
        groupOrdinary,
        groupAfter,
        menu: { writing, mixed, dividers: [String(dividerAfterMixed)], ordinary, afterClose, disabledReadOnly },
        overlay: { frameDrawn, handlesDrawn: diff > 0, samePixelsWithoutHandles: frameDrawn },
        errs: (window as unknown as { errs: string[] }).errs
      }
    }})()`)) as PageResult
  } finally {
    win.destroy()
  }
}

async function main(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'bs-184-'))
  try {
    const p = await runPage(dir)
    check(p.errs.length === 0, `no page error (${p.errs.join('; ')})`)
    // RP-16: the canvas bar
    check(p.pickers.length === 2, `the Crop and MW marker pickers are on the bar (found ${p.pickers.length})`)
    for (const [i, k] of p.pickers.entries()) {
      check(k.disabled && k.ariaDisabled === 'true', `picker ${i + 1}: disabled and aria-disabled in a package`)
      check(k.title === 'View only', `picker ${i + 1}: hover title \`View only\` (got "${k.title}")`)
      check(k.shown.length > 0, `picker ${i + 1}: still shows its current entry ("${k.shown}")`)
      check(!k.opened, `picker ${i + 1}: does not open (hover, press-and-hold or click)`)
      check(k.clicks === 0, `picker ${i + 1}: a click does nothing (no tool selected)`)
    }
    check(p.ordinaryPickers.length === 2 && p.ordinaryPickers.every((k) => !k.disabled && k.clicks >= 1), 'an ordinary library: both pickers are live')
    check(!p.quantify.disabled && p.quantify.clicks === 1, 'Quantify stays live in a package (Explore measurement)')
    check(p.quantify.hasRegionsOutline, 'Quantify keeps its orange outline for an image with regions')
    // RP-16: the shared greyed group
    const g = p.group
    check(g.selectDisabled && g.inputDisabled && g.textareaDisabled && g.buttonDisabled, 'the greyed group: dropdown, field, text area and button are all disabled')
    check(g.selectValue === 'b' && g.selectText === 'Calibri', `the dropdown shows its current value and not a blank (${g.selectText})`)
    check(g.inputValue === 'abc' && g.typed === 'abc', 'a field keeps its text and takes no typing')
    check(g.buttonClicks === 0, 'a click on a greyed button does nothing')
    check(g.ariaDisabled === 'true', 'the group is aria-disabled')
    check(g.titles.every((t) => t === 'View only'), `every control says \`View only\` on hover, whatever title it had (${g.titles.join(' | ')})`)
    check(Number(g.opacity) < 1, `the group is visibly greyed (opacity ${g.opacity})`)
    check(p.groupOrdinary.allEnabled && p.groupOrdinary.ariaDisabled === null && p.groupOrdinary.buttonClicks === 1, 'an ordinary library: the group changes nothing (all enabled, a click acts)')
    check(p.groupOrdinary.titles.join('|') === 'Font|Name||Bold'.replace('||', '|') || p.groupOrdinary.titles.join('|') === 'Font|Name||Bold', `closing the package restores each control's own title (${p.groupOrdinary.titles.join(' | ')})`)
    check(p.groupAfter.ariaDisabled === null, 'after the package closes the group is not aria-disabled')
    // RP-20: menus
    check(p.menu.writing === 0, 'a menu with only writing entries does not open')
    check(p.menu.mixed.join('|') === 'Copy|Copy as image', `a mixed menu lists only what works (got ${p.menu.mixed.join(' | ')})`)
    check(p.menu.dividers[0] === '1', `a divider only between entries that remain, none at an end (${p.menu.dividers[0]})`)
    check(p.menu.disabledReadOnly === 0, 'an entry that works but is unavailable (Go to figure with no figure) is not listed')
    check(p.menu.ordinary.join('|') === 'Delete crop|Copy|Rename', `an ordinary library lists every entry (got ${p.menu.ordinary.join(' | ')})`)
    check(p.menu.afterClose === 0, 'closing hides the menu')
    // RP-21
    check(p.overlay.frameDrawn, 'a selected crop draws its frame without handles')
    check(p.overlay.handlesDrawn, 'with handles asked for, the overlay draws more than the frame (so the gate in the canvas is what removes them)')
  } catch (error) {
    failures.push(`page run failed: ${error instanceof Error ? error.message : String(error)}`)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
  for (const f of failures) console.error(`FAIL: ${f}`)
  console.log(failures.length === 0 ? `verify-review-greyed: all ${passed} checks passed` : `verify-review-greyed: ${failures.length} failed, ${passed} passed`)
  app.exit(failures.length === 0 ? 0 : 1)
}

void app.whenReady().then(main)
