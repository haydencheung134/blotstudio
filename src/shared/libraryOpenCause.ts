// UI-9 (Prompt 170, spec Rev 272 amendment) - why a library could not be opened. Main finds the cause (library/libraryOpenCheck.ts) and sends the code;
// the chooser shows the matching sentence. An unknown cause keeps the plain sentence. Review packages keep their own refusals (RP-5).

export type LibraryOpenCause = 'missing-folder' | 'not-library' | 'newer' | 'locked' | 'no-permission'

export const LIBRARY_OPEN_FAILED = 'Could not open that library.'

// `format` = the library's format number (SQLite user_version) and `supported` = the newest this BlotStudio reads, for `newer`.
export function libraryOpenMessage(cause: LibraryOpenCause | null | undefined, detail: { format?: number; supported?: number } = {}): string {
  switch (cause) {
    case 'missing-folder':
      return 'Could not open that library: the folder no longer exists.'
    case 'not-library':
      return 'Could not open that library: this folder is not a BlotStudio library (there is no project.sqlite in it).'
    case 'newer':
      return `Could not open that library: it was made by a newer BlotStudio${detail.format !== undefined && detail.supported !== undefined ? ` (library format ${detail.format}; this version reads up to ${detail.supported})` : ''}. Update BlotStudio to open it.`
    case 'locked':
      return 'Could not open that library: its database is in use or locked by another program. Close it there and try again.'
    case 'no-permission':
      return 'Could not open that library: BlotStudio does not have permission to read it.'
    default:
      return LIBRARY_OPEN_FAILED
  }
}
