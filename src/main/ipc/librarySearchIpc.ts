import { ipcMain } from 'electron'
import { getProjectDb } from '../project/currentProject'
import { searchLibrary } from '../db/librarySearchRepository'
import type { LibrarySearchRequest } from '../../shared/librarySearchTypes'

export function registerLibrarySearchIpc(): void {
  // §7.1.10 — read-only global search; no writes, no history.
  ipcMain.handle('librarySearch:query', (_event, request: LibrarySearchRequest) => searchLibrary(getProjectDb(), request))
}
