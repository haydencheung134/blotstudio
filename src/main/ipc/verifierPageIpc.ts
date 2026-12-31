// Prompt 243 (spec Rev 312 IR-11) - Settings > Export `Save offline verifier`: the page for editors and reviewers, written where the user chooses. The app never puts it inside a
// package or a passport folder (a checker shipped inside what it checks proves nothing). Its own file (not passportIpc.ts): the page is a Vite `?raw` import, bundled as text
// into the main build, so the packaged app saves the same bytes; the verify scripts compile passportIpc.ts with tsc, which cannot read `?raw`.
import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { assertOutsideProtected } from '../viewOnly'
import { OFFLINE_VERIFIER_FILE_NAME } from '../../shared/passport/verifyTypes'
import verifierPage from '../passport/BlotStudio passport verifier.html?raw'

export function registerVerifierPageIpc(): void {
  let lastFolder: string | null = null
  ipcMain.handle('passport:saveOfflineVerifier', async (): Promise<{ ok: true; filePath: string } | { ok: false; reason: string } | null> => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const options = {
      title: 'Save offline verifier',
      defaultPath: path.join(lastFolder ?? app.getPath('documents'), OFFLINE_VERIFIER_FILE_NAME),
      filters: [{ name: 'Web page', extensions: ['html'] }]
    }
    const picked = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
    if (picked.canceled || !picked.filePath) return null
    try {
      assertOutsideProtected(picked.filePath)
      await fs.promises.writeFile(picked.filePath, verifierPage, 'utf8')
      lastFolder = path.dirname(picked.filePath)
      return { ok: true, filePath: picked.filePath }
    } catch (error) {
      return { ok: false, reason: error instanceof Error ? error.message : String(error) }
    }
  })
}
