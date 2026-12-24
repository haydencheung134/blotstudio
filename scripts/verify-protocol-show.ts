// Prompt 307 (spec Rev 338 FP-3) - the `blotstudio://show` link, pure (plain Node, no window, no shell): parsing and the path check against real temp folders.
//   1. a good link to a file and to a folder parses and resolves inside the library (the kind is right; the link the index writes round-trips);
//   2. refused: other schemes / hosts, two paths, a bad library id, `..` and `.` names, `...` and trailing dots, absolute paths (`/x`, `C:\x`, `C:/x`, `\\server`),
//      another drive, backslashes and encoded backslashes, a double-encoded separator (stays one name: not found), a NUL / colon (streams);
//   3. an unknown library (not open, not recent), a path that is not there, and a symlink / junction inside the library that points outside it;
//   4. the command line: only blotstudio: arguments are links, and they are never taken as files; a second launch's handoff is read safely.
//   npm run verify -- --lane 307 --only protocol-show
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { isInside, parseShowLink, resolveShowLink, showLinksFromCommandLine, type ShowLinkDeps } from '../src/main/protocol/showLink'
import { filesFromCommandLine, linksOfHandoff } from '../src/main/openFiles/openFileQueue'
import { libraryKey } from '../src/main/aiFigurePictures/pictureFiles'
import { showLinkUrl, SHOW_LINK_NOTE, SHOW_LINK_REFUSED, OPEN_IN_FILE_EXPLORER } from '../src/shared/showLink'

let failures = 0
const log: string[] = []
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-307-protocol-'))
try {
  const lib = path.join(base, 'My # library')
  const other = path.join(base, 'Other library')
  const outside = path.join(base, 'outside')
  for (const d of [path.join(lib, 'Figures', 'Blots 2026', 'Fig 1'), path.join(lib, 'passports', 'Fig 1'), path.join(lib, 'assets', 'originals'), other, outside]) fs.mkdirSync(d, { recursive: true })
  fs.writeFileSync(path.join(lib, 'Figures', 'Blots 2026', 'Fig 1', 'Fig 1.png'), 'png')
  fs.writeFileSync(path.join(lib, 'project.sqlite'), '')
  fs.writeFileSync(path.join(outside, 'secret.txt'), 'x')
  const id = libraryKey(lib)
  const deps: ShowLinkDeps = {
    knownLibraries: [lib],
    keyOf: libraryKey,
    realpath: (p) => fs.realpathSync.native(p),
    kindOf: (p) => {
      try {
        const s = fs.statSync(p)
        return s.isDirectory() ? 'folder' : s.isFile() ? 'file' : null
      } catch {
        return null
      }
    }
  }
  const follow = (url: string): ReturnType<typeof resolveShowLink> => {
    const parsed = parseShowLink(url)
    return parsed.ok ? resolveShowLink(parsed.request, deps) : parsed
  }
  const link = (rel: string, libraryId = id): string => `blotstudio://show?library=${libraryId}&path=${rel}`

  // ---------------------------------------------------------------- 1. good links
  check(/^[0-9a-f]{28}$/.test(id), `the library id is the library key (${id})`)
  const fileUrl = showLinkUrl(id, 'Figures/Blots 2026/Fig 1/Fig 1.png')
  check(fileUrl === `blotstudio://show?library=${id}&path=Figures%2FBlots%202026%2FFig%201%2FFig%201.png`, `the index's link shape: ${fileUrl}`)
  const file = follow(fileUrl)
  check(file.ok && file.kind === 'file' && file.fullPath.endsWith('Fig 1.png'), `a file inside the library resolves as a file (shown selected, never opened): ${JSON.stringify(file)}`)
  const folder = follow(showLinkUrl(id, 'passports/Fig 1'))
  check(folder.ok && folder.kind === 'folder', 'a folder inside the library resolves as a folder (opened)')
  check(follow(showLinkUrl(id, 'passports\\Fig 1')).ok, 'showLinkUrl turns backslashes of a Windows relative path into separators')
  check(follow(`blotstudio://show/?library=${id.toUpperCase()}&path=assets%2Foriginals%2F`).ok, 'a trailing slash after show, an upper-case id and a trailing separator are accepted')
  check(follow(`BlotStudio://SHOW?library=${id}&path=Figures`).ok, 'the scheme and host in any case')

  // ---------------------------------------------------------------- 2. refused shapes
  const refused: Array<[string, string]> = [
    ['https://show?library=' + id + '&path=Figures', 'another scheme'],
    [`blotstudio://open?library=${id}&path=Figures`, 'another host'],
    [`blotstudio://show/run?library=${id}&path=Figures`, 'a path after the host'],
    [`blotstudio://show?library=${id}&path=Figures&path=passports`, 'two paths'],
    [`blotstudio://show?path=Figures`, 'no library'],
    [`blotstudio://show?library=../x&path=Figures`, 'a library id that is not an id'],
    [link(''), 'an empty path'],
    [link('..'), '`..`'],
    [link('Figures%2F..%2F..%2Foutside'), '`..` inside the path (encoded separators)'],
    [link('Figures/../../outside'), '`..` with plain separators'],
    [link('.%2FFigures'), 'a `.` name'],
    [link('...'), '`...`'],
    [link('Figures.'), 'a trailing dot'],
    [link('Figures%20'), 'a trailing space'],
    [link('%2FWindows'), 'an absolute path (/)'],
    [link('C%3A%5CWindows'), 'an absolute path with a drive (C:\\)'],
    [link('C%3A%2FWindows'), 'a drive with a forward slash (C:/)'],
    [link('D%3Asecret.txt'), 'a path on another drive (D:)'],
    [link('%5C%5Cserver%5Cshare'), 'a UNC path (\\\\server)'],
    [link('Figures%5C..%5C..%5Coutside'), 'encoded backslashes'],
    [link('Figures%00.png'), 'a NUL'],
    [link('project.sqlite%3Astream'), 'an alternate data stream (colon)'],
    [link('Figures%252F..%252F..%252Foutside'), 'a double-encoded separator (one name, not found)']
  ]
  for (const [url, what] of refused) {
    const r = follow(url)
    check(!r.ok, `refused: ${what} (${r.ok ? 'followed!' : r.why})`)
  }

  // ---------------------------------------------------------------- 3. unknown library, missing path, a symlink / junction escape
  const unknown = follow(showLinkUrl(libraryKey(other), 'Figures'))
  check(!unknown.ok && unknown.why === 'unknown library', `a library BlotStudio does not know is refused (${unknown.ok ? '' : unknown.why})`)
  check(!follow(showLinkUrl('0123456789abcdef0123456789ab', 'Figures')).ok, 'a made-up library id is refused')
  const missing = follow(showLinkUrl(id, 'Figures/nothing here.png'))
  check(!missing.ok && missing.why === 'not there', `a path that is not there is refused (${missing.ok ? '' : missing.why})`)
  let madeLink = false
  try {
    fs.symlinkSync(outside, path.join(lib, 'Figures', 'escape'), 'junction')
    madeLink = true
  } catch (error) {
    log.push(`  note: no junction could be made (${error instanceof Error ? error.message : String(error)})`)
  }
  if (madeLink) {
    const escape = follow(showLinkUrl(id, 'Figures/escape'))
    check(!escape.ok && escape.why === 'a link that leaves the library', `a junction inside the library that points outside is refused (${escape.ok ? 'followed!' : escape.why})`)
    check(!follow(showLinkUrl(id, 'Figures/escape/secret.txt')).ok, 'a file through that junction is refused')
  }
  let madeFileLink = false
  try {
    fs.symlinkSync(path.join(outside, 'secret.txt'), path.join(lib, 'passports', 'secret link.txt'), 'file')
    madeFileLink = true
  } catch {
    log.push('  note: no file symlink could be made (needs Developer Mode or admin on Windows): the junction case covers the escape')
  }
  if (madeFileLink) check(!follow(showLinkUrl(id, 'passports/secret link.txt')).ok, 'a file symlink that points outside is refused')
  // the library itself reached through a junction: the real path is checked against the real library path, so a link inside still works
  const viaJunction = path.join(base, 'lib via junction')
  try {
    fs.symlinkSync(lib, viaJunction, 'junction')
    const r = resolveShowLink({ libraryId: libraryKey(viaJunction), segments: ['Figures'] }, { ...deps, knownLibraries: [viaJunction] })
    check(r.ok && r.kind === 'folder', 'a library opened through a junction still resolves its own folders')
    fs.unlinkSync(viaJunction) // the junction only (never what it points at)
  } catch {
    log.push('  note: no junction for the library itself')
  }
  check(isInside('C:\\Lib', 'c:\\lib\\Figures', 'win32') && !isInside('C:\\Lib', 'C:\\Library2', 'win32') && !isInside('C:\\Lib', 'D:\\Lib\\x', 'win32'), 'isInside: case-insensitive on Windows, a sibling with a longer name and another drive are outside')

  // ---------------------------------------------------------------- 4. the command line and the second launch
  const argv = ['C:\\Program Files\\BlotStudio\\BlotStudio.exe', '--allow-file-access-from-files', fileUrl, 'C:\\x\\blot.tif']
  check(JSON.stringify(showLinksFromCommandLine(argv.slice(1))) === JSON.stringify([fileUrl]), 'only the blotstudio: argument is a link')
  check(filesFromCommandLine(argv, { workingDirectory: base, skip: 1, isFile: () => true }).every((f) => !f.toLowerCase().includes('blotstudio:')), 'a link is never taken as a file to import')
  check(JSON.stringify(linksOfHandoff({ files: [], links: [fileUrl, 'C:\\evil.exe', 3] })) === JSON.stringify([fileUrl]) && linksOfHandoff({ files: [] }) === null && linksOfHandoff(null) === null, "a second launch's links: only blotstudio: strings; none sent = read the argv")
  check(SHOW_LINK_REFUSED === 'This link points outside a library BlotStudio knows.' && SHOW_LINK_NOTE === 'Open in File Explorer links work on a computer with BlotStudio installed.' && OPEN_IN_FILE_EXPLORER === 'Open in File Explorer', 'the contract words')
} catch (error) {
  log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
  failures++
} finally {
  // junctions are removed as links first, so the recursive removal never walks into the folder outside the library they point at
  for (const j of [path.join(base, 'My # library', 'Figures', 'escape'), path.join(base, 'My # library', 'passports', 'secret link.txt')]) {
    try {
      fs.unlinkSync(j)
    } catch {
      // not made
    }
  }
  fs.rmSync(base, { recursive: true, force: true })
}
console.log(log.join('\n'))
console.log(failures === 0 ? 'verify-protocol-show: all checks passed' : `verify-protocol-show: ${failures} FAILED`)
process.exit(failures === 0 ? 0 : 1)
