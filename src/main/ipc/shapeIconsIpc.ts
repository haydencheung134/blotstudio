import { ipcMain } from 'electron'
import { getProjectDb } from '../project/currentProject'
import { createShapeIconFromPath, deleteShapeIcon, getShapeIconPngData, listShapeIcons } from '../db/shapeIconRepository'

export function registerShapeIconsIpc(): void {
  ipcMain.handle('shapeIcons:list', () => listShapeIcons(getProjectDb()))
  ipcMain.handle('shapeIcons:createFromPath', (_event, filePath: string) => createShapeIconFromPath(getProjectDb(), filePath))
  ipcMain.handle('shapeIcons:getPngData', (_event, id: string) => getShapeIconPngData(getProjectDb(), id))
  ipcMain.handle('shapeIcons:remove', (_event, id: string) => deleteShapeIcon(getProjectDb(), id))
}
