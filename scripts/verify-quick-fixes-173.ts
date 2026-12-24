// Prompt 173 - the quick fixes UI-28, UI-29, UI-31..UI-36 (UI-27 is verify-tint-polarity, UI-30 / UI-37 are verify-figure-display-refresh). On a SYNTHETIC library in a
// lane-named temporary folder (never a user library):
//   UI-28 Verify on a PNG with no passport returns the reason the window shows; the Gallery renders ONE Verify window at a stable place; a cancelled picker closes silently.
//   UI-29 the view-slider ticks / labels from the knob width (the knob is drawn by the app at that width).
//   UI-31 the toast-action mechanism (buttons, ~10 s); the export toast's buttons; the passport report path; merge then `Undo` (only while it is the latest step).
//   UI-32 no native confirm / alert / prompt in src/renderer.   UI-33 the Compare arrows.   UI-34 step sizes; a click / a hold = one undo step.
//   UI-35 Clear content keeps formatting and is one undo step.   UI-36 Gallery select mode.
//   npx tsc -p tsconfig.scripts.json && npx electron out-scripts/scripts/verify-quick-fixes-173.js
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { commitImport } from '../src/main/import/importPipeline'
import { sha256Stream } from '../src/main/import/hash'
import { createAnnotation } from '../src/main/db/annotationRepository'
import { applyCellStylePatch, clearCellContent, createBlankPanel, getPanelWithContents, insertCropIntoCell, mergeCells, updateCellText } from '../src/main/db/figurePanelRepository'
import { getHistoryStatus, redo, undo } from '../src/main/db/mutate'
import { isLatestStep, latestStepToken, undoIfLatest } from '../src/main/ipc/historyLatest'
import { passportReportPath } from '../src/main/ipc/passportIpc'
import { verifyPassport } from '../src/main/passport/verifyPassport'
import { isLayoutVisible } from '../src/shared/figureLayout'
import { CROP_BROWSER_MODES, CROP_VIEW_KNOB_PX, placeViewLabels, viewLabelAnchor, viewStopCss, viewStopX } from '../src/shared/cropBrowserView'
import { GAMMA_STEPPER_STEP, stepperStep } from '../src/shared/displayPanel'
import { DisplayEditSession } from '../src/shared/displayEditSession'
import { gallerySelecting, plainCardClick } from '../src/shared/gallerySelection'
import { currentToasts, dismissToast, runToastAction, showToast, TOAST_MS, TOAST_WITH_ACTIONS_MS, toastLifetime } from '../src/renderer/src/state/toast'
import { clearableCellIds } from '../src/renderer/src/components/figures/figureOpenRefresh'
import { PASSPORT_HTML_NAME, PASSPORT_PDF_NAME } from '../src/shared/passport/reportHtml'
import type Database from 'better-sqlite3'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const root = path.join(__dirname, '..', '..')
const read = (...p: string[]): string => fs.readFileSync(path.join(root, ...p), 'utf8')
const renderer = (...p: string[]): string => read('src', 'renderer', 'src', ...p)

function emptyCells(db: Database.Database, panelId: string): Array<{ id: string; row_id: string; column_start: number }> {
  const c = getPanelWithContents(db, panelId)!
  const groups = new Map(c.groups.map((g) => [g.id, g]))
  return c.cells.filter((x) => x.content_type === 'empty' && isLayoutVisible(x, groups))
}
const cellRow = (db: Database.Database, id: string): { content_type: string; text_value: string | null; crop_annotation_id: string | null; style_json: string | null; cell_shape_type: string | null; cell_group_id: string | null } =>
  db.prepare('SELECT content_type, text_value, crop_annotation_id, style_json, cell_shape_type, cell_group_id FROM figure_cells WHERE id = ?').get(id) as never

// every .ts / .tsx file under a folder
function sourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) out.push(...sourceFiles(p))
    else if (/\.(ts|tsx)$/.test(e.name)) out.push(p)
  }
  return out
}
// code without // and /* */ comments (strings kept; good enough for a call scan)
const stripComments = (code: string): string => code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1')

async function run(): Promise<void> {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-173-quick-'))
  const lib = path.join(base, 'lib')
  const src = path.join(base, 'src')
  fs.mkdirSync(lib)
  fs.mkdirSync(src)
  const db = openOrCreateProjectDatabase(lib)
  try {
    // ---------------- UI-28 Verify with no passport
    const plain = path.join(src, 'no-passport.png')
    await sharp({ create: { width: 8, height: 8, channels: 3, background: '#808080' } }).png().toFile(plain)
    const outcome = await verifyPassport(plain, { db, projectRoot: lib })
    check(!outcome.ok && outcome.reason === 'No Figure Passport was found in this file or beside it.', `UI-28: a PNG with no passport returns the reason (${outcome.ok ? 'ok?' : outcome.reason})`)
    const dialog = renderer('components', 'passport', 'VerifyPassportDialog.tsx')
    check(/if \(outcome\.ok\) setResult\(outcome\.result\)\s*else \{\s*setResult\(null\)\s*setError\(outcome\.reason\)/.test(dialog) && /\{error && <p [^>]*role="alert">\{error\}<\/p>\}/.test(dialog), 'UI-28: the Verify window shows that reason (role="alert")')
    check(/const picked = await window\.api\.passport\.pickVerifyInput\(\)\s*if \(!picked\) \{\s*onClose\(\)\s*return/.test(dialog), 'UI-28: a cancelled picker closes silently (by design)')
    const gallery = renderer('components', 'gallery', 'GalleryView.tsx')
    // GA-3 (Prompt 186) REPLACED the two UI-28 checks that were here: `Verify passport` left the Gallery, so there is no window in it to remount. UI-28's aim (a result is never lost to a
    // remount, and the window is never inside the Gallery's `visibility: hidden`) is now met by mounting it once at the top of the app (VerifyPassportHost); verify-gallery-chrome checks
    // that the result survives Settings closing (Prompt 262: verify-tutorial-spotlight, which checked it too, is retired).
    check(!gallery.includes('VerifyPassportDialog') && !gallery.includes('verifyDialog'), 'UI-28 / GA-3: the Gallery holds no Verify window of its own (it is mounted once at app level)')
    const appSrc173 = renderer('App.tsx')
    check((appSrc173.match(/<VerifyPassportHost \/>/g) ?? []).length === 1, 'UI-28 / GA-3: the Verify window is rendered once, at the top of the app, outside any Gallery or Settings window')

    // ---------------- UI-29 view slider ticks
    const n = CROP_BROWSER_MODES.length
    const xs = CROP_BROWSER_MODES.map((_, i) => viewStopX(i, n, 214, 14))
    check(xs[0] === 7 && xs[n - 1] === 207 && Math.abs(xs[1] - (7 + 200 / 3)) < 1e-9 && Math.abs(xs[2] - (7 + 400 / 3)) < 1e-9, `UI-29: stops at knob/2 + (width - knob) x i/(n-1) (${xs.map((x) => x.toFixed(2)).join(', ')})`)
    check(viewStopX(0, n, 300, 20) === 10 && viewStopX(n - 1, n, 300, 20) === 290, 'UI-29: the inset follows the knob width (20 px knob -> 10 px)')
    check(viewLabelAnchor(0, n) === 'start' && viewLabelAnchor(1, n) === 'middle' && viewLabelAnchor(2, n) === 'middle' && viewLabelAnchor(n - 1, n) === 'end', 'UI-29: Details starts at its tick, Large cards ends at its tick, the middle labels are centred')
    check(viewStopCss(1, 4) === 'calc(var(--bs-crop-view-knob) / 2 + (100% - var(--bs-crop-view-knob)) * 0.333333)', 'UI-29: the CSS position is the same formula')
    const css = renderer('components', 'figures', 'CropBrowser.css')
    check(new RegExp(`--bs-crop-view-knob: ${CROP_VIEW_KNOB_PX}px`).test(css) && /::-webkit-slider-thumb \{[^}]*width: var\(--bs-crop-view-knob\)/.test(css), 'UI-29: the knob is drawn by the app at --bs-crop-view-knob, the width the positions use')
    check(!/left: 7px/.test(css) && !/\.bs-crop-view-labels \{[^}]*space-between/.test(css), 'UI-29: no hard-coded 7 px inset and no space-between labels')
    const browser = renderer('components', 'figures', 'CropBrowser.tsx')
    check((browser.match(/left: viewStopCss\(i, CROP_BROWSER_MODES\.length\)/g) ?? []).length === 2 && /bs-crop-view-label--\$\{viewLabelAnchor\(i, CROP_BROWSER_MODES\.length\)\}/.test(browser), 'UI-29: ticks and labels are placed by the same position')
    // follow-up (user decision: nudge only on collision): label widths ~ Details 36, List 18, Grid 25, Cards 30 px at 11 px (GA-4 renamed Cards -> Grid and Large cards -> Cards)
    const widths = [36, 18, 25, 30] // GA-4 (Prompt 186): Details, List, Grid, Cards (measured in verify-gallery-chrome with the real CSS)
    const wide = placeViewLabels(400, widths)
    const xw = CROP_BROWSER_MODES.map((_, i) => viewStopX(i, n, 400))
    check(wide[0] === xw[0] && Math.abs(wide[1] - (xw[1] - 9)) < 1e-9 && Math.abs(wide[2] - (xw[2] - 12.5)) < 1e-9 && Math.abs(wide[3] - (xw[3] - 30)) < 1e-9, 'UI-29: a wide track: every label exactly on its tick (start / centred / centred / end)')
    const narrow = placeViewLabels(196, widths) // the default 220 px crop browser pane less the strip padding
    const xn = CROP_BROWSER_MODES.map((_, i) => viewStopX(i, n, 196))
    check(narrow[0] === xn[0] && Math.abs(narrow[3] - (xn[3] - 30)) < 1e-9, 'UI-29: at the default width the first and last labels stay on their ticks')
    check(Math.abs(narrow[2] - (xn[2] - 12.5)) < 1e-9 && Math.abs(narrow[1] - (xn[1] - 9)) < 1e-9, 'UI-29 / GA-4: the shorter labels (Grid, Cards) now fit the default width with no nudging at all')
    const tight = placeViewLabels(150, widths) // narrower than any real pane: the nudge still works
    const xt = CROP_BROWSER_MODES.map((_, i) => viewStopX(i, n, 150))
    check(tight[2] + 25 + 4 <= tight[3] + 1e-9 && tight[2] < xt[2] - 12.5 && tight[1] + 18 + 4 <= tight[2] + 1e-9, 'UI-29: on a very narrow track `Grid` moves left just enough to clear `Cards` (no overlap)')
    check(Math.abs(tight[2] - (tight[3] - 4 - 25)) < 1e-9, 'UI-29: ...by exactly the needed amount (4 px gap)')
    check(/placeViewLabels\(box\.clientWidth, widths\)/.test(browser) && /new ResizeObserver\(measure\)/.test(browser), 'UI-29: the slider measures its labels and re-places them when the pane is resized')

    // ---------------- UI-31 toast actions
    check(toastLifetime(undefined) === TOAST_MS && toastLifetime([]) === TOAST_MS && toastLifetime([{ label: 'Undo', onClick: () => undefined }]) === TOAST_WITH_ACTIONS_MS && TOAST_WITH_ACTIONS_MS === 10000, 'UI-31: a toast with buttons stays 10 s, without 4 s')
    let clicked = 0
    showToast('Exported', 'info', { actions: [{ label: 'Show in folder', onClick: () => clicked++ }] })
    const t = currentToasts().find((x) => x.message === 'Exported')
    check(t !== undefined && t.actions?.[0].label === 'Show in folder', 'UI-31: a toast carries its action buttons')
    if (t?.actions) runToastAction(t.id, t.actions[0])
    check(clicked === 1 && !currentToasts().some((x) => x.message === 'Exported'), 'UI-31: clicking a button runs it and closes the toast')
    showToast('Plain')
    const plainToast = currentToasts().find((x) => x.message === 'Plain')
    check(plainToast !== undefined && plainToast.actions === undefined, 'UI-31: a toast without buttons is unchanged')
    if (plainToast) dismissToast(plainToast.id)
    const host = renderer('components', 'ToastHost.tsx')
    check(/t\.actions\.map\(\(action\) =>/.test(host) && /className="bs-toast-actions"/.test(host) && /onClick=\{\(\) => runToastAction\(t\.id, action\)\}/.test(host), 'UI-31: ToastHost draws the buttons')
    // the export toast's buttons (figureToasts imports the renderer undo path, so it is read as source here; its logic is two branches)
    const toasts = renderer('components', 'figures', 'figureToasts.ts')
    // Prompt 307 (FP-1): renamed `Show figure` / `Show passport` (the passport folder from the result)
    check(/label: SHOW_FIGURE_LABEL/.test(toasts) && /if \(outcome\.state === 'written' && outcome\.passportFolder\)/.test(toasts) && /label: SHOW_PASSPORT_LABEL/.test(toasts), 'UI-31: `Show figure` always; `Show passport` only when a passport was written')
    const grid = renderer('components', 'figures', 'FigureGridCanvas.tsx')
    check((grid.match(/, \{ actions(, ms: FINISH_TOAST_MS)? \}\)/g) ?? []).length === 2 && /exportToastActions\(chosenPath, outcome, window\.api\.passport\)/.test(grid), 'UI-31: both export toasts (clean / with blank cells) carry the buttons')
    // the report path main returns: the PDF when written, else the HTML, else none
    const exportDir = path.join(base, 'export')
    const folderName = 'Fig 1 passport'
    fs.mkdirSync(path.join(exportDir, folderName), { recursive: true })
    check(passportReportPath(path.join(exportDir, folderName)) === null, 'UI-31: no report written -> no `Open passport`')
    fs.writeFileSync(path.join(exportDir, folderName, PASSPORT_HTML_NAME), '<html></html>')
    check(passportReportPath(path.join(exportDir, folderName)) === path.join(exportDir, folderName, PASSPORT_HTML_NAME), 'UI-31: only the HTML -> the HTML')
    fs.writeFileSync(path.join(exportDir, folderName, PASSPORT_PDF_NAME), '%PDF')
    check(passportReportPath(path.join(exportDir, folderName)) === path.join(exportDir, folderName, PASSPORT_PDF_NAME), 'UI-31: the PDF when it was written')
    const ipc = read('src', 'main', 'ipc', 'passportIpc.ts')
    check(/if \(!exportedThisSession\.has\(String\(filePath\)\)\) throw/.test(ipc) && /shell\.showItemInFolder\(String\(filePath\)\)/.test(ipc) && /if \(!reportsThisSession\.has\(String\(reportPath\)\)\)/.test(ipc) && /shell\.openPath\(String\(reportPath\)\)/.test(ipc), 'UI-31: main shows / opens only what this session exported (show-item-in-folder; default app)')

    // ---------------- UI-31 merge + Undo (main side, synthetic library)
    const fig = createBlankPanel(db, { parentId: null, title: 'Fig merge', numLanes: 3, notes: '', tagNames: [] }).id
    const row0 = getPanelWithContents(db, fig)!.rows[0].id
    const rowCells = emptyCells(db, fig).filter((c) => c.row_id === row0).sort((a, b) => a.column_start - b.column_start)
    const [m1, m2, m3] = rowCells
    updateCellText(db, m1.id, 'top-left', '[]')
    updateCellText(db, m2.id, 'cleared by the merge', '[]')
    const merged = mergeCells(db, fig, [m1.id, m2.id])
    check(merged.ok === true && cellRow(db, m2.id).text_value === null, 'UI-31: merging cells that hold content happens at once (no question) and clears the other cell')
    const token = latestStepToken(db)
    check(token !== null && isLatestStep(db, token), 'UI-31: right after the merge it is the latest undo step')
    const undone = undoIfLatest(db, token)
    check(undone !== null && cellRow(db, m2.id).text_value === 'cleared by the merge' && cellRow(db, m1.id).cell_group_id === null, 'UI-31: `Undo` undoes the merge (content back, cells unmerged)')
    check(!isLatestStep(db, token) && undoIfLatest(db, token) === null, 'UI-31: a second `Undo` does nothing (the merge is now a redo step)')
    redo(db)
    check(isLatestStep(db, token) && cellRow(db, m2.id).text_value === null, 'UI-31: after Ctrl+Shift+Z (redo) the merge is the latest step again')
    updateCellText(db, m3.id, 'a later edit', '[]')
    const before = getHistoryStatus(db)
    check(undoIfLatest(db, token) === null && cellRow(db, m3.id).text_value === 'a later edit' && getHistoryStatus(db).canRedo === before.canRedo, 'UI-31: after a later edit `Undo` undoes NOTHING (not the later edit, not the merge)')
    undo(db) // the later edit
    updateCellText(db, m3.id, 'another edit at the same step number', '[]') // undo + a new write reuses the step number, never the id
    check(undoIfLatest(db, token) === null && cellRow(db, m3.id).text_value === 'another edit at the same step number', 'UI-31: undo + a new write at the same step number is not mistaken for the merge')
    check(!/window\.confirm/.test(grid) && /showMergeUndoToast\(withContent\.length, token\)/.test(grid) && /await window\.api\.history\.latestStep\(\)/.test(grid), 'UI-31: the merge has no native confirm; it shows the Undo toast with the token read in the same queued mutation')
    check(/'history:undoIfLatest'/.test(read('src', 'main', 'ipc', 'viewOnlyGate.ts')), 'UI-31: the toast Undo is refused in a review package like Ctrl+Z')

    // ---------------- UI-32 no native dialogs in the renderer
    const offenders = sourceFiles(path.join(root, 'src', 'renderer')).filter((f) => /\b(window\.)?(confirm|alert|prompt)\s*\(/.test(stripComments(fs.readFileSync(f, 'utf8')).replace(/\.(confirm|alert|prompt)\(/g, (m, _g, off, all: string) => (all.slice(Math.max(0, off - 6), off) === 'window' ? m : '.x(')).replace(/\b(confirm|alert|prompt)[A-Za-z_]+\(/g, 'x(')))
    check(offenders.length === 0, `UI-32: no window.confirm / alert / prompt in src/renderer${offenders.length ? ` (${offenders.map((f) => path.relative(root, f)).join(', ')})` : ''}`)

    // ---------------- UI-33 Compare arrows
    const slots = renderer('components', 'gallery', 'GallerySlots.tsx')
    check(/>‹<\/button>/.test(slots) && />›<\/button>/.test(slots) && !/>←<\/button>/.test(slots) && !/>→<\/button>/.test(slots), 'UI-33: the slot header arrows are ‹ ›')
    check(/\.bs-gallery-slot-head \.bs-btn\.bs-gallery-slot-step[^{]*\{[^}]*width: 48px; height: 48px;[^}]*font-size: 32px/.test(renderer('components', 'gallery', 'GalleryView.css')), 'UI-33 / UI-45 (Prompt 223 doubled them): 32 px glyphs in 48 px buttons')

    // ---------------- UI-34 display steppers
    check(stepperStep('uchar', { dataMin: 0, dataMax: 255 }) === 1 && stepperStep('ushort', { dataMin: 100, dataMax: 60000 }) === 1, 'UI-34: integer data steps 1 raw unit')
    check(Math.abs(stepperStep('float', { dataMin: -2, dataMax: 8 }) - 0.1) < 1e-12, 'UI-34: float data steps 1% of the data range')
    check(GAMMA_STEPPER_STEP === 0.01, 'UI-34: Gamma steps 0.01')
    const controls = renderer('components', 'adjustments', 'DisplayControls.tsx')
    check((controls.match(/stacked\s+onHoldBegin=\{begin\}\s+onHoldEnd=\{endStep\}/g) ?? []).length === 3 && /step=\{GAMMA_STEPPER_STEP\} decimals=\{2\} disabled=\{disabled\} stacked onHoldBegin=\{begin\} onHoldEnd=\{endStep\}/.test(controls), 'UI-34: Min, Max and Gamma get the stacked arrows, each wrapped in begin / end')
    check(/const endStep = \(\): void => onGestureEnd\(false\)/.test(controls) && /bs-display-params[^]*repeat\(3, minmax\(0, 1fr\)\)/.test(renderer('components', 'adjustments', 'AdjustmentsPanel.css')), 'UI-34: the fields stay three equal columns')
    const stepper = renderer('components', 'common', 'Stepper.tsx')
    check(/paramsRef\.current\.onHoldBegin\?\.\(\)/.test(stepper) && /paramsRef\.current\.onHoldEnd\?\.\(\)/.test(stepper) && /if \(e\.button !== 0 \|\| holdRef\.current\) return/.test(stepper), 'UI-34: one press = one begin; release / leave / cancel = one end')
    // the session: a click (begin, one step, end) and a hold (begin, many steps, end) are ONE write each; a click at a limit (no change) writes nothing
    const writes: Array<Record<string, number>> = []
    let live = { min: 100 }
    const session = new DisplayEditSession<{ min: number }, { min?: number }>(
      {
        snapshot: () => ({ ...live }),
        changed: (start, patch) => (patch.min !== undefined && patch.min !== start.min ? { min: patch.min } : null),
        applyLive: (_s, patch) => { if (patch.min !== undefined) live = { min: patch.min } },
        restoreLive: (_s, start) => { live = { ...start } },
        write: (_s, patch) => { writes.push(patch as Record<string, number>) },
        setGesturing: () => undefined
      },
      { setTimeout: () => 0, clearTimeout: () => undefined }
    )
    session.begin(['img'])
    session.edit(['img'], { min: 101 })
    session.end(false)
    check(writes.length === 1 && writes[0].min === 101, 'UI-34: a click = one step = one undo step')
    session.begin(['img'])
    for (let k = 2; k <= 30; k++) session.edit(['img'], { min: 100 + k })
    session.end(false)
    check(writes.length === 2 && writes[1].min === 130, 'UI-34: holding repeats as ONE gesture (one undo step, DP-10)')
    session.begin(['img'])
    session.end(false)
    check(writes.length === 2, 'UI-34: a click that changes nothing (at a limit) writes nothing')

    // ---------------- UI-35 Clear content (synthetic library)
    await sharp(Buffer.alloc(32 * 16 * 3, 120), { raw: { width: 32, height: 16, channels: 3 } }).png().toFile(path.join(src, 'blot.png'))
    const blot = path.join(src, 'blot.png')
    const imp = await commitImport(db, lib, [{ path: blot, fileSizeBytes: fs.statSync(blot).size, hash: await sha256Stream(blot), mimeType: 'image/png' }], null)
    const imageId = imp.imageIds[0]
    const fig2 = createBlankPanel(db, { parentId: null, title: 'Fig clear', numLanes: 3, notes: '', tagNames: [] }).id
    const cells2 = emptyCells(db, fig2).sort((a, b) => a.column_start - b.column_start)
    const [textCell, cropCell] = cells2
    updateCellText(db, textCell.id, 'Actin', '[]')
    applyCellStylePatch(db, [textCell.id, cropCell.id], JSON.stringify({ bold: true, fillColor: '#ffee00', borderTop: { width: 1, color: '#000000' } }))
    const ann = createAnnotation(db, { imageId, tool: 'rectangle', geometry: { x: 2, y: 2, width: 20, height: 10, rotationDeg: 0 } })
    insertCropIntoCell(db, cropCell.id, ann.id, 100)
    const styleBefore = [cellRow(db, textCell.id).style_json, cellRow(db, cropCell.id).style_json]
    const ids = clearableCellIds([{ id: textCell.id, content_type: 'text', cell_shape_type: null }, { id: cropCell.id, content_type: 'crop', cell_shape_type: null }, { id: 'e', content_type: 'empty', cell_shape_type: null }, { id: 's', content_type: 'empty', cell_shape_type: 'triangle' }])
    check(ids.join() === `${textCell.id},${cropCell.id},s`, 'UI-35: cells with text, a crop or a shape are cleared; empty ones are skipped')
    const statusBefore = getHistoryStatus(db)
    clearCellContent(db, [textCell.id, cropCell.id])
    const tAfter = cellRow(db, textCell.id)
    const cAfter = cellRow(db, cropCell.id)
    check(tAfter.content_type === 'empty' && tAfter.text_value === null && cAfter.content_type === 'empty' && cAfter.crop_annotation_id === null, 'UI-35: Clear content removes the text and the crop')
    const keep = (json: string | null): string => { const o = JSON.parse(json ?? '{}'); return JSON.stringify({ bold: o.bold, fillColor: o.fillColor, borderTop: o.borderTop }) }
    check(keep(tAfter.style_json) === keep(styleBefore[0]) && keep(cAfter.style_json) === keep(styleBefore[1]) && JSON.parse(tAfter.style_json ?? '{}').bold === true, 'UI-35: ...and keeps the formatting (bold, fill, borders)')
    check(statusBefore.canUndo && getHistoryStatus(db).canUndo, 'UI-35: it is an undoable step')
    undo(db)
    check(cellRow(db, textCell.id).text_value === 'Actin' && cellRow(db, cropCell.id).crop_annotation_id === ann.id, 'UI-35: ONE undo restores both cells (one step)')
    check(/label: 'Clear content', disabled: clearableIds\.length === 0/.test(grid) && /window\.api\.figurePanels\.clearCellContent\(clearableIds\)\) \},/.test(grid), 'UI-35: the cell right-click menu offers `Clear content` (no toast, no confirmation)')

    // ---------------- UI-36 Gallery select mode
    check(!gallerySelecting(false, 0) && gallerySelecting(true, 0) && gallerySelecting(false, 2), 'UI-36: tick boxes on every card in select mode, or once anything is ticked')
    check(plainCardClick(true) === 'toggle' && plainCardClick(false) === null, 'UI-36: in select mode a plain click ticks a card; otherwise it only moves the focus')
    check(/className=\{selecting \? 'bs-btn bs-gallery-btn bs-gallery-selectbtn' : 'bs-btn bs-btn--primary bs-gallery-btn bs-gallery-btn--primary bs-gallery-selectbtn'\}/.test(gallery) && /\{selecting \? 'Done' : 'Select'\}/.test(gallery), 'UI-36 (Prompt 290 added the selectbtn class): a filled `Select` button in the toolbar (it reads `Done` while select mode is on)')
    check(/setSelectMode\(true\) \/\/ UI-36: ticking any figure turns select mode on/.test(gallery), 'UI-36: ticking any figure turns select mode on')
    const bar = renderer('components', 'gallery', 'GallerySelectionBar.tsx')
    // Prompt 284 (K-10) changed this check: the bar is in the top strip, beside the strip's own `Done`, and its hint gives way when the strip is too narrow (hideHint)
    check(/if \(\(count === 0 \|\| folded\) && !job\) return null/.test(bar) && /Create review package<\/button>/.test(bar), 'UI-36 (Prompt 290: the hint is gone; the bar shows once figures are ticked): the selection controls carry `Create review package` once figures are ticked')
  } finally {
    db.close()
    fs.rmSync(base, { recursive: true, force: true })
  }
}

app.on('window-all-closed', () => undefined)
void app.whenReady().then(async () => {
  try {
    await run()
    console.log(log.join('\n'))
    if (failures > 0) {
      console.log(`\n${failures} check(s) FAILED`)
      app.exit(1)
      return
    }
    console.log('\nAll checks passed')
    app.exit(0)
  } catch (error) {
    console.log(log.join('\n'))
    console.error(error)
    app.exit(1)
  }
})
