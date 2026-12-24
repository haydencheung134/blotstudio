// Prompt 191 (AB-3, AB-4) - the catalogue channels (app-level: no library needed, nothing written inside a library) and the suggestions (the open library's earlier entries + the catalogue).
// `annotations:setAntibody` (the one WRITE into a library) is in annotationsIpc and in the view-only list.
import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import { antibodySuggestions } from '../db/cropAntibodyRepository'
import { getProjectDb } from '../project/currentProject'
import { importCatalogueFile, loadCatalogue, saveCatalogue } from '../antibody/catalogueStore'
import type { AntibodyField } from '../../shared/antibodyTypes'

export function registerAntibodyIpc(): void {
  const dir = (): string => app.getPath('userData')
  ipcMain.handle('antibodyCatalogue:status', () => ({ count: loadCatalogue(dir()).length }))
  ipcMain.handle('antibodyCatalogue:import', async (event, mode: 'add' | 'replace') => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const options = { title: mode === 'replace' ? 'Replace the antibody catalogue' : 'Import an antibody list', properties: ['openFile' as const], filters: [{ name: 'CSV list', extensions: ['csv', 'txt'] }, { name: 'All files', extensions: ['*'] }] }
    const picked = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    if (picked.canceled || picked.filePaths.length === 0) return { ok: false, canceled: true, count: loadCatalogue(dir()).length }
    return importCatalogueFile(dir(), picked.filePaths[0], mode)
  })
  ipcMain.handle('antibodyCatalogue:clear', () => {
    saveCatalogue(dir(), [])
    return { count: 0 }
  })
  ipcMain.handle('annotations:antibodySuggest', (_event, field: AntibodyField, text: string, antibody: string) => antibodySuggestions(getProjectDb(), loadCatalogue(dir()), field, String(text ?? ''), String(antibody ?? '')))
}
