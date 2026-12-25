// Prompt 300 (spec Rev 337 OB-D1, OB-D2) - `Export Open Blot package` and `Export interactive figure (HTML)` from the Finish menu. The save dialogs run here; the
// writers accept only a path this session's dialog returned. The renderer draws the figure with the same exporters as Save (a 3x white PNG + its layout, the SVG);
// everything else (passport, region samples, viewer, signature, zip) is main's. Progress: the passport job (`passport:progress`), shown as `Writing the package…`.
import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { getProjectDb, getProjectRoot } from '../project/currentProject'
import { readSettings, writeSettingsPartial } from '../settings/appSettings'
import { assertOutsideProtected } from '../viewOnly'
import { cleanLayout } from './passportIpc'
import { noteSentForWelcome } from './welcomeIpc'
import { exportSigner, keyInfoNow, keySigner } from './signingIpc'
import { figureLegendPassport } from '../passport/exportWithPassport'
import { writeInteractiveFigure, writeOpenBlotPackage } from '../openblot/openBlotExport'
import { safeFileName } from '../../shared/galleryFileNames'
import { OPENBLOT_ZIP_SUFFIX } from '../../shared/openblot/openBlotTypes'
import {
  DEFAULT_DEPOSIT_LICENCE,
  INTERACTIVE_SUFFIX,
  creatorsText,
  defaultKeywords,
  depositOf,
  normalizeLicence,
  parseCreators,
  type DepositDefaults,
  type OpenBlotExportOutcome,
  type OpenBlotInteractiveRequest,
  type OpenBlotPackageRequest,
  type OpenBlotRenderPayload
} from '../../shared/openblot/openBlotExportApi'

const picked = new Set<string>()
const written = new Set<string>()
const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error)).split('\n')[0]
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

function figureNameOf(panelId: string): string {
  const row = getProjectDb().prepare("SELECT name FROM filesystem_items WHERE id = ? AND type = 'figurePanel'").get(panelId) as { name: string } | undefined
  return row?.name?.trim() || 'figure'
}

// OB-D2 defaults: Title = the figure name; Creators = the remembered list (first line the signer when a key exists); Description = the legend; Licence = the remembered
// one (CC BY 4.0 the first time); Keywords = the figure's proteins, then its antibodies, de-duplicated
export async function depositDefaults(panelId: string): Promise<DepositDefaults> {
  const db = getProjectDb()
  const root = getProjectRoot()
  const settings = await readSettings()
  const name = figureNameOf(panelId)
  const json = await figureLegendPassport(db, root, panelId, null, app.getVersion())
  const key = keyInfoNow()
  let creators = parseCreators(settings.depositCreators).creators
  if (key) {
    const rest = creators.filter((c) => c.name.toLowerCase() !== key.name.toLowerCase() && (key.orcid === null || c.orcid !== key.orcid))
    creators = [{ name: key.name, orcid: key.orcid }, ...rest]
  }
  const file = safeFileName(name, 'figure')
  return {
    title: name,
    creators: creatorsText(creators),
    description: json.legend.legendText,
    licence: normalizeLicence(settings.depositLicence) ?? DEFAULT_DEPOSIT_LICENCE,
    keywords: defaultKeywords(
      json.panels.map((p) => p.label.protein),
      json.panels.map((p) => p.antibody?.antibody)
    ),
    canSign: key !== null,
    signerName: key?.name ?? null,
    fileName: `${file}${OPENBLOT_ZIP_SUFFIX}`,
    interactiveFileName: `${file}${INTERACTIVE_SUFFIX}`
  }
}

async function pickPath(title: string, fileName: string, filter: { name: string; extensions: string[] }, suffix: string): Promise<string | null> {
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
  // DEFAULT (prompt): the last export folder (the one `Save as` remembers)
  const last = (await readSettings()).lastFigureSaveFolder
  const folder = last && fs.existsSync(last) ? last : app.getPath('documents')
  const options = { title, defaultPath: path.join(folder, fileName), filters: [filter] }
  const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
  if (result.canceled || !result.filePath) return null
  let target = result.filePath
  if (!target.toLowerCase().endsWith(suffix.toLowerCase())) target = target.replace(/\.zip$|\.html?$/i, '') + suffix
  assertOutsideProtected(target)
  await writeSettingsPartial({ lastFigureSaveFolder: path.dirname(target) }).catch(() => undefined)
  picked.add(target)
  return target
}

const renderOf = (r: OpenBlotRenderPayload): { panelId: string; png: Uint8Array; pngLayout: NonNullable<ReturnType<typeof cleanLayout>>; svg: string; failedCropCells: number; sourceChangedSinceLock: boolean; jobId: string } => {
  const layout = cleanLayout(r.pngLayout)
  if (!layout) throw new Error('The figure could not be laid out')
  return { panelId: String(r.panelId), png: new Uint8Array(r.png), pngLayout: layout, svg: String(r.svg), failedCropCells: num(r.failedCropCells), sourceChangedSinceLock: r.sourceChangedSinceLock === true, jobId: String(r.jobId) }
}

export function registerOpenBlotIpc(): void {
  ipcMain.handle('openblot:depositDefaults', (_event, panelId: string) => depositDefaults(String(panelId)))

  ipcMain.handle('openblot:pickPackagePath', (_event, fileName: string) =>
    pickPath(`Export Open Blot package`, String(fileName || `figure${OPENBLOT_ZIP_SUFFIX}`), { name: 'Open Blot package', extensions: ['zip'] }, OPENBLOT_ZIP_SUFFIX)
  )

  ipcMain.handle('openblot:pickInteractivePath', (_event, fileName: string) =>
    pickPath('Export interactive figure', String(fileName || `figure${INTERACTIVE_SUFFIX}`), { name: 'Interactive figure (HTML)', extensions: ['html'] }, '.html')
  )

  ipcMain.handle('openblot:writePackage', async (_event, request: OpenBlotPackageRequest): Promise<OpenBlotExportOutcome> => {
    const filePath = String(request.filePath)
    if (!picked.has(filePath)) return { ok: false, reason: 'That file was not chosen' }
    const { deposit, errors } = depositOf(request.form)
    if (!deposit) return { ok: false, reason: errors[0] }
    try {
      const signer = request.sign === true ? keySigner() : null
      if (request.sign === true && !signer) return { ok: false, reason: 'There is no signing key on this computer: export without signing, or create a key in Settings > Signing.' }
      // OB-D2: Creators and Licence remembered app-wide (last used)
      await writeSettingsPartial({ depositCreators: String(request.form.creators ?? ''), depositLicence: deposit.licence }).catch(() => undefined)
      const r = renderOf(request)
      const result = await writeOpenBlotPackage(getProjectDb(), getProjectRoot(), filePath, { ...r, appVersion: app.getVersion(), deposit, signer })
      written.add(filePath)
      await noteSentForWelcome() // Prompt 317 (WP-3): `Package sent` at the next start
      return { ok: true, filePath, fileName: path.basename(filePath), sizeBytes: result.sizeBytes, signed: result.signed, warnings: result.warnings }
    } catch (error) {
      return { ok: false, reason: reasonOf(error) }
    }
  })

  // DEFAULTED: the interactive figure takes the remembered Creators / Licence and the figure's own title, legend and keywords (no dialog), and is signed when
  // `Sign everything I export` is on and a key exists (the same rule as every other export)
  ipcMain.handle('openblot:writeInteractive', async (_event, request: OpenBlotInteractiveRequest): Promise<OpenBlotExportOutcome> => {
    const filePath = String(request.filePath)
    if (!picked.has(filePath)) return { ok: false, reason: 'That file was not chosen' }
    try {
      const defaults = await depositDefaults(String(request.panelId))
      const parsed = depositOf(defaults)
      const deposit = parsed.deposit ?? { title: defaults.title, creators: [], description: defaults.description, licence: defaults.licence, keywords: [] }
      const r = renderOf(request)
      const result = await writeInteractiveFigure(getProjectDb(), getProjectRoot(), filePath, { ...r, appVersion: app.getVersion(), deposit, signer: await exportSigner() })
      written.add(filePath)
      return { ok: true, filePath, fileName: path.basename(filePath), sizeBytes: result.sizeBytes, signed: result.signed, warnings: result.warnings }
    } catch (error) {
      return { ok: false, reason: reasonOf(error) }
    }
  })

  ipcMain.handle('openblot:showFile', (_event, filePath: string) => {
    if (!written.has(String(filePath))) throw new Error('That file was not exported in this session')
    shell.showItemInFolder(String(filePath))
  })
}
