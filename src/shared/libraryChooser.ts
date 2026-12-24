// UI-25 (Prompt 172, spec Rev 275 amendment): the library chooser's ONE primary (filled) button. A returning user (any recent library listed) most likely
// opens one, so `Open existing library` is primary; with no recent libraries `Create new library` is.
export type ChooserPrimary = 'open' | 'create'

export function chooserPrimary(recentLibraryCount: number): ChooserPrimary {
  return recentLibraryCount > 0 ? 'open' : 'create'
}
