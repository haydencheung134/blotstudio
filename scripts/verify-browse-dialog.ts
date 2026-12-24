// Prompt 121 — the native Browse dialog's argument shaping (pure; the dialog itself is not opened). Plain node.
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-browse-dialog.js
import { buildBrowseOptions } from '../src/main/import/browseDialog'
import { IMAGE_EXTENSION_LIST } from '../src/shared/fileNavTypes'
import { isImageExtension } from '../src/renderer/src/components/fileNav/imageExtensions'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

const exists = (p: string): boolean => p === '/images'
const withDir = buildBrowseOptions('/images', exists)
assert(withDir.defaultPath === '/images', 'an existing strip folder is the start folder')
assert(buildBrowseOptions('/gone', exists).defaultPath === undefined, 'a missing folder falls back to no defaultPath')
assert(buildBrowseOptions(undefined, exists).defaultPath === undefined, 'no folder: no defaultPath')
assert(buildBrowseOptions('  ', () => true).defaultPath === undefined, 'a blank folder: no defaultPath')
assert(withDir.properties.includes('openFile') && withDir.properties.includes('multiSelections') && withDir.properties.length === 2, 'file picker, several files, nothing else')
// Prompt 136: Images and scan archives (the default) -> Images only -> All files
assert(withDir.filters.length === 3, 'three filters')
assert(withDir.filters[0].name === 'Images and scan archives' && withDir.filters[0].extensions.includes('zip') && IMAGE_EXTENSION_LIST.every((e) => withDir.filters[0].extensions.includes(e)), 'the default filter = the image list + zip')
assert(withDir.filters[1].name === 'Images only' && JSON.stringify(withDir.filters[1].extensions) === JSON.stringify([...IMAGE_EXTENSION_LIST]), 'Images only = the accepted extension list')
assert(withDir.filters[2].name === 'All files' && withDir.filters[2].extensions[0] === '*', 'All files last')
for (const ext of IMAGE_EXTENSION_LIST) assert(isImageExtension(`x.${ext.toUpperCase()}`), `the navigator's Images-only filter accepts .${ext} (same list)`)
assert(!isImageExtension('x.gif') && !isImageExtension('x.zip'), 'list unchanged: no gif / zip in the image list')
console.log('verify-browse-dialog: all checks passed')
