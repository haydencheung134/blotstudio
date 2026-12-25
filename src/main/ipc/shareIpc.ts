// Prompt 273 (spec Rev 326 SH-1, SH-2, SH-3, SH-10) - the share IPC: the dialog's preview (counts, size, missing stored files), the `Save to` folder picker,
// making the share folder (main-side, streamed; the renderer polls `share:progress`) and `Cancel`. Refused in a review package (view only) and while paused.
import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { getProjectDb, getProjectRoot } from '../project/currentProject'
import { readSettings, writeSettingsPartial } from '../settings/appSettings'
import { isViewOnly } from '../viewOnly'
import { isPaused } from '../library/autoRelease'
import { assertOutsideProtected } from '../viewOnly'
import { cancelShare, createShare, previewShare, ShareCancelled, shareProgress } from '../share/createShare'
import { normalizeFigureBackground, normalizePdfPageSize } from '../../shared/appSettingsTypes'
import { SHARE_PAUSED_TEXT, SHARE_VIEW_ONLY_TEXT, type ShareAddOutcome, type ShareAddPreview, type SharedFromRecord, type ShareOutcome, type SharePreview, type ShareRequest, type ShareTarget } from '../../shared/shareTypes'
import { addShare, closeShare, inspectShare, openedShare, openShare, prepareLookInside, ShareAddRefusal, sharedFromOf } from '../share/addShare'
import { freshOtherNote } from '../library/openNote'
import { isProjectOpen } from '../project/currentProject'
import { openShareLookInside, reviewCacheBase } from '../reviewPackage/reviewSession'
import { SCHEMA_VERSION } from '../db/schema'
import { noteSentForWelcome } from './welcomeIpc'

// Prompt 274 (SH-4): the share waiting to be added: from `Open shared file`, a drop, or (Prompt 275) the open-from-Windows queue. With no library open it waits until the
// chooser has opened one; the shell takes it when it mounts (or when told).
let pendingAdd: string | null = null
export function requestAddShare(sharePath: string): void {
  pendingAdd = path.resolve(sharePath)
  if (!app.isReady()) return // a launch's own .blotshare: the shell takes it when it mounts
  for (const win of BrowserWindow.getAllWindows()) win.webContents.send('share:addPending')
}

// SH-4 / item 6: refused while paused, view-only, or while another computer holds the library (the RN-3 / FF-1 words)
function addRefusal(): string | null {
  const plain = refusal()
  if (plain) return plain
  const other = freshOtherNote(getProjectRoot())
  if (other) return `Not added: the library is open on another computer (${other.note.computer}).`
  return null
}

function refusal(): string | null {
  if (isViewOnly()) return SHARE_VIEW_ONLY_TEXT
  if (isPaused()) return SHARE_PAUSED_TEXT
  return null
}

async function defaultFolder(): Promise<string> {
  const last = (await readSettings()).shareLastFolder
  if (last && fs.existsSync(last)) return last
  return app.getPath('desktop')
}

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

export function registerShareIpc(): void {
  ipcMain.handle('share:preview', async (_event, target: ShareTarget, everyChannel: boolean): Promise<SharePreview> => {
    const refused = refusal()
    if (refused) return { ok: false, reason: refused }
    try {
      const p = previewShare(getProjectDb(), getProjectRoot(), target, everyChannel !== false)
      if (p.problems.length > 0) return { ok: false, reason: p.problems.length === 1 ? p.problems[0] : `${p.problems.length} problems:\n${p.problems.join('\n')}` }
      if (p.figureCount === 0 && p.imageCount === 0) return { ok: false, reason: `There is nothing to share in "${p.name}".` }
      return { ok: true, name: p.name, figures: p.figures, figureCount: p.figureCount, imageCount: p.imageCount, setCount: p.setCount, sizeBytes: p.sizeBytes, missing: p.missing, dropped: p.dropped, defaultFolder: await defaultFolder() }
    } catch (error) {
      return { ok: false, reason: reasonOf(error) }
    }
  })

  ipcMain.handle('share:pickFolder', async (_event, current: string): Promise<string | null> => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const options = { title: 'Save the share to', defaultPath: typeof current === 'string' && current ? current : await defaultFolder(), properties: ['openDirectory' as const, 'createDirectory' as const] }
    const picked = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    if (picked.canceled || picked.filePaths.length === 0) return null
    return picked.filePaths[0]
  })

  ipcMain.handle('share:create', async (_event, request: ShareRequest): Promise<ShareOutcome> => {
    const refused = refusal()
    if (refused) return { ok: false, reason: refused }
    const folder = String(request.folder ?? '')
    try {
      if (!path.isAbsolute(folder)) return { ok: false, reason: 'Choose a folder to save the share to.' }
      assertOutsideProtected(folder)
      const settings = await readSettings()
      const result = await createShare(getProjectDb(), getProjectRoot(), {
        target: request.target,
        folder,
        figures: (Array.isArray(request.figures) ? request.figures : []).map((f) => ({
          panelId: String(f.panelId),
          title: String(f.title),
          png: new Uint8Array(f.png),
          svg: String(f.svg),
          layout: f.layout ?? null,
          failedCropCells: Number(f.failedCropCells) || 0,
          sourceChangedSinceLock: f.sourceChangedSinceLock === true
        })),
        includeNames: request.includeNames === true, // SH-2 DEFAULT off: only exactly true includes them
        everyChannel: request.everyChannel !== false,
        zip: request.zip === true,
        withoutMissing: request.withoutMissing === true,
        appVersion: app.getVersion(),
        pdfPageSize: normalizePdfPageSize(settings.pdfPageSize),
        background: normalizeFigureBackground(settings.figureBackground),
        jobId: String(request.jobId)
      })
      await writeSettingsPartial({ shareLastFolder: folder })
      await noteSentForWelcome() // Prompt 317 (WP-3): `Package sent` at the next start
      return { ok: true, result }
    } catch (error) {
      if (error instanceof ShareCancelled) return { ok: false, reason: error.message, cancelled: true }
      return { ok: false, reason: reasonOf(error) }
    }
  })

  // ---------------------------------------------------------------- Prompt 274 (SH-4..SH-7): adding a share
  ipcMain.handle('share:pickToAdd', async (): Promise<string | null> => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const options = { title: 'Open shared file', properties: ['openFile' as const], filters: [{ name: 'BlotStudio share', extensions: ['blotshare'] }] }
    const picked = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    if (picked.canceled || picked.filePaths.length === 0) return null
    pendingAdd = picked.filePaths[0]
    return pendingAdd
  })
  ipcMain.handle('share:requestAdd', (_event, sharePath: string) => {
    if (typeof sharePath === 'string' && path.isAbsolute(sharePath)) requestAddShare(sharePath)
  })
  ipcMain.handle('share:takePending', (): string | null => {
    if (!isProjectOpen()) return null
    const p = pendingAdd
    pendingAdd = null
    return p
  })
  ipcMain.handle('share:inspect', async (_event, sharePath: string): Promise<ShareAddPreview> => {
    const refused = addRefusal()
    if (refused) return { ok: false, reason: refused }
    try {
      const share = await openShare(String(sharePath))
      const p = inspectShare(getProjectDb(), share)
      return { ok: true, token: share.token, ...p }
    } catch (error) {
      return { ok: false, reason: reasonOf(error) }
    }
  })
  ipcMain.handle('share:add', async (_event, token: string, intoFolderId: string | null): Promise<ShareAddOutcome> => {
    const refused = addRefusal()
    if (refused) return { ok: false, reason: refused }
    const share = openedShare(String(token))
    if (!share) return { ok: false, reason: 'That shared file is no longer open: open it again.' }
    try {
      const experimentalFormats = (await readSettings()).experimentalInstrumentFormats === true
      const result = await addShare(getProjectDb(), getProjectRoot(), share, { intoFolderId: typeof intoFolderId === 'string' ? intoFolderId : null, experimentalFormats })
      await closeShare(share.token)
      return { ok: true, result }
    } catch (error) {
      return { ok: false, reason: reasonOf(error), details: error instanceof ShareAddRefusal ? error.details : undefined }
    }
  })
  ipcMain.handle('share:lookInside', async (_event, token: string): Promise<{ ok: true } | { ok: false; reason: string }> => {
    const share = openedShare(String(token))
    if (!share) return { ok: false, reason: 'That shared file is no longer open: open it again.' }
    // SH-8: a newer share is read without migrating; opening it as a library (view only) would need its newer schema, so `Look inside` is not offered for it
    if (share.newer) return { ok: false, reason: `Made by a newer BlotStudio (${share.manifest.app?.version ?? `schema ${share.schemaVersion}`}): it can be added, but not looked inside.` }
    try {
      const prepared = await prepareLookInside(share, reviewCacheBase())
      await closeShare(share.token)
      return await openShareLookInside(prepared, { name: share.manifest.name, fileName: path.basename(share.sharePath), madeWith: share.manifest.app?.version ?? null, migratedFromSchema: share.schemaVersion < SCHEMA_VERSION ? share.schemaVersion : null })
    } catch (error) {
      return { ok: false, reason: reasonOf(error) }
    }
  })
  ipcMain.handle('share:close', (_event, token: string) => closeShare(String(token)))
  ipcMain.handle('share:sharedFrom', (_event, itemId: string): SharedFromRecord | null => (isProjectOpen() ? sharedFromOf(getProjectDb(), String(itemId)) : null))

  ipcMain.handle('share:progress', (_event, jobId: string) => shareProgress(String(jobId)))
  ipcMain.handle('share:cancel', (_event, jobId: string) => cancelShare(String(jobId)))
}
