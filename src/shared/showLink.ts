// Prompt 307 (spec Rev 338 FP-3) - the `blotstudio://show` link of the Library index: its words and its shape, shared by main (the handler, the index page) and the
// renderer (the refusal toast). `blotstudio://show?library=<library id>&path=<library-relative path, URL-encoded>`.
export const SHOW_LINK_SCHEME = 'blotstudio'
export const SHOW_LINK_HOST = 'show'
export const OPEN_IN_FILE_EXPLORER = 'Open in File Explorer'
export const SHOW_LINK_REFUSED = 'This link points outside a library BlotStudio knows.'
export const SHOW_LINK_NOTE = 'Open in File Explorer links work on a computer with BlotStudio installed.'

// the link to a file or folder inside a library (`rel` with forward or back slashes; the whole path is one encoded query value)
export function showLinkUrl(libraryId: string, rel: string): string {
  const clean = rel.split(/[\\/]+/).filter((s) => s.length > 0).join('/')
  return `${SHOW_LINK_SCHEME}://${SHOW_LINK_HOST}?library=${encodeURIComponent(libraryId)}&path=${encodeURIComponent(clean)}`
}

export interface ShowLinkApi {
  // refusals that happened before the window could show them (a cold start); each is given once
  takeRefusals(): Promise<string[]>
  onRefused(listener: (message: string) => void): () => void
}
