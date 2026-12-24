import { ipcMain } from 'electron'
import { getProjectDb } from '../project/currentProject'
import { getSuggestionCorpus, getTagSuggestionCorpus } from '../db/suggestionRepository'
import type { SuggestionKind } from '../../shared/suggestionTypes'

export function registerSuggestionsIpc(): void {
  // §8.3.10 — read-only; the starter list is merged renderer-side.
  ipcMain.handle('suggestions:corpus', (_event, kind: SuggestionKind) => getSuggestionCorpus(getProjectDb(), kind))
  ipcMain.handle('suggestions:tags', () => getTagSuggestionCorpus(getProjectDb()))
}
