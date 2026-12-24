// Prompt 266 (spec Rev 323 SG-3, SG-4) - the `Suggestions (<n>)` button and panel: count, list, accept, reject for the OPEN library. The file lives in the app's user-data folder
// (ai-suggestions/<library key>.json); Accept writes the library only through the repositories' normal edit path (suggestionAccept.ts). Nothing shows in a review package
// (view only): its cache copy has its own library key, and Accept refuses with the view-only message as every edit does.
import { app, ipcMain } from 'electron'
import { getProjectDb, getProjectRoot, isProjectOpen } from '../project/currentProject'
import { isViewOnly, VIEW_ONLY_MESSAGE } from '../viewOnly'
import { acceptSuggestions, countSuggestions, listSuggestions, previewFigureSuggestion, rejectSuggestions } from '../aiSuggestions/suggestionAccept'
import type { AcceptOutcome, NewFigurePreview, SuggestionList } from '../../shared/aiSuggestionTypes'

const EMPTY: SuggestionList = { rows: [], dropped: 0 }
const ids = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

export function registerAiSuggestionsIpc(): void {
  const userData = (): string => app.getPath('userData')
  ipcMain.handle('aiSuggestions:count', (): number => (isProjectOpen() && !isViewOnly() ? countSuggestions(userData(), getProjectRoot()) : 0))
  ipcMain.handle('aiSuggestions:list', (): SuggestionList => (isProjectOpen() && !isViewOnly() ? listSuggestions(getProjectDb(), userData(), getProjectRoot()) : EMPTY))
  ipcMain.handle('aiSuggestions:accept', (_event, wanted: unknown): AcceptOutcome => {
    if (!isProjectOpen()) return { accepted: 0, refused: [], list: EMPTY }
    if (isViewOnly()) return { accepted: 0, refused: ids(wanted).map((id) => ({ id, message: VIEW_ONLY_MESSAGE })), list: EMPTY }
    return acceptSuggestions(getProjectDb(), userData(), getProjectRoot(), ids(wanted))
  })
  // Prompt 306 (AF-2): a new figure's preview, in memory
  ipcMain.handle('aiSuggestions:previewFigure', (_event, id: unknown): NewFigurePreview | null => (isProjectOpen() && !isViewOnly() && typeof id === 'string' ? previewFigureSuggestion(getProjectDb(), userData(), getProjectRoot(), id) : null))
  // Prompt 306 (AF-3): the name the assistant finds the picture by (its name in the library tree)
  ipcMain.handle('aiSuggestions:imageName', (_event, id: unknown): string | null =>
    isProjectOpen() && typeof id === 'string' ? ((getProjectDb().prepare("SELECT name FROM filesystem_items WHERE id = ? AND type = 'image'").get(id) as { name: string } | undefined)?.name ?? null) : null
  )
  ipcMain.handle('aiSuggestions:reject', (_event, wanted: unknown): SuggestionList => (isProjectOpen() && !isViewOnly() ? rejectSuggestions(getProjectDb(), userData(), getProjectRoot(), ids(wanted)) : EMPTY))
}
