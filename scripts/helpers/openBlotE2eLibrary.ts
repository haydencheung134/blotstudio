// Prompt 300 - the SYNTHETIC library of the Open Blot end-to-end tests (never a user's), in a temp folder, and the steps that drive the real app to the
// `Export for a data repository` dialog. One figure `Fig E2E`, two crops:
//   A: a 16-bit scan with smooth Gaussian bands, one clipped flat at 48,213 (a plateau, DC-2), with quantification (2 signals + a background), an antibody record
//      (anti-GAPDH), the protein GAPDH and two MW marks;
//   B: a crop of a DUPLICATE of that image (Duplicate image, DU-2), protein Actin, antibody anti-Actin.
import fs from 'node:fs'
import path from 'node:path'
import type Database from 'better-sqlite3'
import { openOrCreateProjectDatabase } from '../../src/main/db/connection'
import { createAnnotation, updateAnnotation } from '../../src/main/db/annotationRepository'
import { createBlankPanel, getPanelWithContents, insertCropIntoCell } from '../../src/main/db/figurePanelRepository'
import { updateDisplay } from '../../src/main/db/imageRepository'
import { createQuantRegion } from '../../src/main/db/quantificationRepository'
import { createMwMark } from '../../src/main/db/mwMarkRepository'
import { setAntibody } from '../../src/main/db/cropAntibodyRepository'
import { duplicateImages } from '../../src/main/db/duplicateImage'
import { isLayoutVisible } from '../../src/shared/figureLayout'
import { completeTokens, resolveTheme, THEME_TOKEN_NAMES } from '../../src/shared/themes'
import { importOne, makeTiff16 } from './passportLibrary'
import type { RealApp } from './realApp'

export const E2E_FIGURE = 'Fig E2E'
export const PLATEAU = 48213

const gauss = (x: number, c: number, s: number): number => Math.exp(-((x - c) ** 2) / (2 * s * s))

function nextEmptyCell(db: Database.Database, panelId: string, rowIndex: number): string {
  const c = getPanelWithContents(db, panelId)!
  const groups = new Map(c.groups.map((g) => [g.id, g]))
  const row = c.rows[rowIndex]
  const cell = c.cells.filter((x) => x.row_id === row.id && x.content_type === 'empty' && isLayoutVisible(x, groups)).sort((a, b) => a.column_start - b.column_start)[0]
  if (!cell) throw new Error(`no empty cell in row ${rowIndex}`)
  return cell.id
}

export interface E2eLibrary {
  library: string
  figureId: string
  imageId: string
  copyId: string
}

export async function buildE2eLibrary(root: string, userDataDirs: Array<{ dir: string; theme: string }>): Promise<E2eLibrary> {
  const library = path.join(root, 'E2E blot library')
  const src = path.join(root, 'src')
  for (const d of [library, src]) fs.mkdirSync(d, { recursive: true })
  const db = openOrCreateProjectDatabase(library)
  let out: E2eLibrary
  try {
    const W = 320
    const H = 200
    const tif = path.join(src, 'blot 16-bit.tif')
    // bands at x 60 / 130 / 200 / 270 (row y 80); the one at 200 is twice as strong and clipped flat at the plateau; a second band row at y 140
    await makeTiff16(tif, W, H, (x, y) => {
      const v = 2500 + x * 6 + y * 4 + 30000 * (gauss(x, 60, 11) + gauss(x, 130, 11) + 2.4 * gauss(x, 200, 13) + gauss(x, 270, 11)) * gauss(y, 80, 7) + 18000 * gauss(x, 160, 40) * gauss(y, 140, 8)
      return Math.round(Math.min(PLATEAU, v))
    })
    const imageId = await importOne(db, library, tif, 'image/tiff')
    updateDisplay(db, imageId, { min: 2000, max: 46000, gamma: 1.2 })
    const dup = duplicateImages(db, library, [imageId])
    if (dup.copies.length !== 1) throw new Error(`Duplicate image failed: ${JSON.stringify(dup.failed)}`)
    const copyId = dup.copies[0].copyId
    const figureId = createBlankPanel(db, { parentId: null, title: E2E_FIGURE, numLanes: 2, notes: '', tagNames: [] }).id
    const a = createAnnotation(db, { imageId, tool: 'rectangle', geometry: { x: 30, y: 60, width: 270, height: 40, rotationDeg: 0 } })
    insertCropIntoCell(db, nextEmptyCell(db, figureId, 0), a.id, 100)
    const b = createAnnotation(db, { imageId: copyId, tool: 'rectangle', geometry: { x: 100, y: 118, width: 130, height: 40, rotationDeg: 6 } })
    insertCropIntoCell(db, nextEmptyCell(db, figureId, 0), b.id, 100)
    updateAnnotation(db, a.id, { proteinName: 'GAPDH', entryName: 'Experiment 1' })
    updateAnnotation(db, b.id, { proteinName: 'Actin', entryName: 'Experiment 1' })
    setAntibody(db, a.id, { antibody: 'anti-GAPDH', productCode: 'sc-47724', dilution: '1:5000', supplier: 'Santa Cruz' })
    setAntibody(db, b.id, { antibody: 'anti-Actin', productCode: 'A5441', dilution: '1:10000', supplier: 'Sigma' })
    createQuantRegion(db, { imageId, role: 'signal', tool: 'rectangle', geometry: { x: 48.4, y: 68.3, width: 24, height: 22, rotationDeg: 0 } })
    createQuantRegion(db, { imageId, role: 'signal', tool: 'rectangle', geometry: { x: 186, y: 67, width: 28, height: 24, rotationDeg: 5 } })
    createQuantRegion(db, { imageId, role: 'background', tool: 'rectangle', geometry: { x: 150, y: 10, width: 30, height: 14, rotationDeg: 0 } })
    createMwMark(db, { imageId, position: { x: 34, y: 70 }, annotationIds: [a.id], valueKda: 55 })
    createMwMark(db, { imageId, position: { x: 34, y: 92 }, annotationIds: [a.id], valueKda: 35 })
    out = { library, figureId, imageId, copyId }
  } finally {
    db.close()
    fs.rmSync(src, { recursive: true, force: true })
  }
  for (const u of userDataDirs) {
    fs.mkdirSync(u.dir, { recursive: true })
    fs.writeFileSync(path.join(u.dir, 'settings.json'), JSON.stringify({ lastOpenedLibraryPath: library, recentLibraries: [{ path: library, name: 'E2E blot library', lastOpenedAt: '2026-12-24T12:00:00.000Z' }], theme: u.theme }))
  }
  return out
}

export async function openE2eFigure(a: RealApp): Promise<boolean> {
  await a.clickEl(`b => (b.textContent || '').trim() === 'My Figures'`)
  await a.sleep(700)
  await a.js(`(() => { const rows = [...document.querySelectorAll('.bs-tree-cell--name')].filter((e) => (e.textContent || '').trim().startsWith(${JSON.stringify(E2E_FIGURE)})); if (rows[0]) rows[0].click() })()`)
  return a.waitFor(`!!document.querySelector('.bs-figure-grid-finish-wrap')`, 15000)
}

export async function openFinishMenu(a: RealApp): Promise<boolean> {
  for (let i = 0; i < 3; i++) {
    if (await a.js<boolean>(`Boolean(document.querySelector('.bs-figure-grid-export-menu'))`)) return true
    await a.clickEl(`b => (b.textContent || '').trim() === '▾'`, '.bs-figure-grid-finish-wrap button')
  }
  return a.js<boolean>(`Boolean(document.querySelector('.bs-figure-grid-export-menu'))`)
}

export async function runFinishEntry(a: RealApp, id: string): Promise<boolean> {
  if (!(await openFinishMenu(a))) return false
  return a.js<boolean>(`(() => { const b = document.querySelector('[data-finish-entry="${id}"]'); if (!b) return false; b.click(); return true })()`)
}

export async function setTheme(a: RealApp, id: string): Promise<void> {
  const theme = resolveTheme(id, false)
  const tokens = completeTokens(theme)
  const entries = THEME_TOKEN_NAMES.map((name) => [`--bs-${name}`, tokens[name]])
  await a.js(`(() => { const root = document.documentElement; for (const [k, v] of ${JSON.stringify(entries)}) root.style.setProperty(k, v); root.style.colorScheme = ${JSON.stringify(theme.type)}; root.dataset.theme = ${JSON.stringify(theme.id)} })()`)
  await a.sleep(300)
}

// sets a React-controlled field (input, textarea or select) the way typing does
export const setFieldJs = (field: string, value: string): string =>
  `(() => { const e = document.querySelector('[data-deposit-field="${field}"]'); const proto = e.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : e.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(e, ${JSON.stringify(value)}); e.dispatchEvent(new Event(e.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })) })()`
