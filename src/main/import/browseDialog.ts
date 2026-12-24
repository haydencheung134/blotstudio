import { IMAGE_EXTENSION_LIST, SCAN_ARCHIVE_EXTENSIONS } from '../../shared/fileNavTypes'

// §8.2.1 (rev 235) — the argument shaping of the native Browse dialog, pure so it is testable with the dialog mocked.
export interface BrowseDialogOptions {
  title: string
  properties: Array<'openFile' | 'multiSelections'>
  defaultPath?: string
  filters: Array<{ name: string; extensions: string[] }>
}

// `defaultPath` is the strip's folder only when it exists and is a folder; otherwise it is omitted and the OS picks its own start.
// `instrumentExtensions`: the offered registered instrument formats' extensions (Prompt 136; from the registry, so `.1sc` is always there and `.gel` only with the experimental switch on).
export function buildBrowseOptions(startDir: string | undefined, isDirectory: (path: string) => boolean, instrumentExtensions: readonly string[] = []): BrowseDialogOptions {
  const options: BrowseDialogOptions = {
    title: 'Import files',
    properties: ['openFile', 'multiSelections'],
    filters: [
      // the default: everything the Import strip lists (images, scan archives, offered instrument files); then images alone; then anything
      { name: 'Images and scan archives', extensions: [...IMAGE_EXTENSION_LIST, ...SCAN_ARCHIVE_EXTENSIONS, ...instrumentExtensions] },
      { name: 'Images only', extensions: [...IMAGE_EXTENSION_LIST] },
      { name: 'All files', extensions: ['*'] }
    ]
  }
  if (startDir && startDir.trim() !== '' && isDirectory(startDir)) options.defaultPath = startDir
  return options
}
