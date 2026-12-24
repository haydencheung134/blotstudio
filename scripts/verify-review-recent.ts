// Prompt 196 (spec 10C RP-27) - an opened review package goes on the recent list: `kind: 'reviewPackage'` on its entry (the `.blotreview` path), the same list and cap as
// the libraries, deduplicated; it never becomes lastOpenedLibraryPath (the app must not start in a package). The settings file is written and read through the real
// settings functions in a temporary user-data folder: an entry written before this change (no kind) reads unchanged; a package entry round-trips with its kind;
// a missing file is reported as not found and a present one as found.
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-review-recent.js
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-196-recent-'))
app.setPath('userData', userData)

let failures = 0
const lines: string[] = []
function check(cond: boolean, label: string): void {
  lines.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}

async function main(): Promise<void> {
  const settings = await import('../src/main/settings/appSettings')
  const libActions = await import('../src/main/library/libraryActions')
  const settingsFile = settings.settingsPath()

  // 1. an old settings file (libraries only, no kind key) reads unchanged
  const oldEntries = [
    { path: 'C:/labs/lib one', name: 'lib one', lastOpenedAt: '2026-12-01T10:00:00.000Z' },
    { path: 'C:/labs/lib two', name: 'lib two', lastOpenedAt: '2026-12-02T10:00:00.000Z' }
  ]
  fs.writeFileSync(settingsFile, JSON.stringify({ lastOpenedLibraryPath: 'C:/labs/lib two', recentLibraries: oldEntries }))
  const old = await settings.readSettings()
  check(JSON.stringify(old.recentLibraries) === JSON.stringify(oldEntries), 'an old settings file: the library entries read exactly as they were')
  check(old.recentLibraries.every((e) => !('kind' in e)), 'an old settings file: no entry gains a kind key')
  check(old.lastOpenedLibraryPath === 'C:/labs/lib two', 'an old settings file: lastOpenedLibraryPath unchanged')

  // 2. a package is recorded on the list, first; lastOpenedLibraryPath is not changed by it
  await settings.recordReviewPackageOpened({ path: 'C:/shared/paper.blotreview', name: 'paper' })
  const afterPackage = await settings.readSettings()
  check(afterPackage.recentLibraries[0].path === 'C:/shared/paper.blotreview' && afterPackage.recentLibraries[0].kind === 'reviewPackage', 'a package is the newest entry with kind reviewPackage and its .blotreview path')
  check(afterPackage.lastOpenedLibraryPath === 'C:/labs/lib two', 'a package never becomes lastOpenedLibraryPath')
  check(afterPackage.recentLibraries.slice(1).every((e) => !('kind' in e)), 'the library entries keep reading without a kind')

  // 3. a library opened after it keeps its place; the package is kept with its kind on the next read
  await settings.recordLibraryOpened({ path: 'C:/labs/lib one', name: 'lib one' })
  const mixed = await settings.readSettings()
  check(mixed.recentLibraries.map((e) => e.path).join('|') === 'C:/labs/lib one|C:/shared/paper.blotreview|C:/labs/lib two', 'one list: libraries and packages, most recent first')
  check(mixed.recentLibraries[1].kind === 'reviewPackage' && !('kind' in mixed.recentLibraries[0]), 'the kind survives a read; a library has none')
  check(mixed.lastOpenedLibraryPath === 'C:/labs/lib one', 'a library opened sets lastOpenedLibraryPath as before')

  // 4. the same package again: moved to the front, not duplicated
  await settings.recordReviewPackageOpened({ path: 'C:/shared/paper.blotreview', name: 'paper' })
  const again = await settings.readSettings()
  check(again.recentLibraries.filter((e) => e.path === 'C:/shared/paper.blotreview').length === 1 && again.recentLibraries[0].path === 'C:/shared/paper.blotreview', 'opening the same package again: one entry, at the front')

  // 5. one cap for both kinds (8)
  for (let i = 0; i < 10; i++) await settings.recordReviewPackageOpened({ path: `C:/shared/p${i}.blotreview`, name: `p${i}` })
  const capped = await settings.readSettings()
  check(capped.recentLibraries.length === 8, `packages and libraries share one cap of 8 (got ${capped.recentLibraries.length})`)
  check(capped.lastOpenedLibraryPath === 'C:/labs/lib one', 'after many packages the last library is still lastOpenedLibraryPath')

  // 6. an unknown kind is dropped, not kept
  fs.writeFileSync(settingsFile, JSON.stringify({ recentLibraries: [{ path: 'C:/x', name: 'x', lastOpenedAt: '2026-12-03T00:00:00.000Z', kind: 'folder' }] }))
  const unknown = await settings.readSettings()
  check(unknown.recentLibraries.length === 1 && !('kind' in unknown.recentLibraries[0]), 'an unknown kind value is not kept')

  // 7. found: a package is found when its file exists, a library when its folder holds a project.sqlite
  const pkgFile = path.join(userData, 'present.blotreview')
  fs.writeFileSync(pkgFile, 'x')
  fs.writeFileSync(settingsFile, JSON.stringify({ recentLibraries: [
    { path: pkgFile, name: 'present', lastOpenedAt: '2026-12-03T00:00:00.000Z', kind: 'reviewPackage' },
    { path: path.join(userData, 'gone.blotreview'), name: 'gone', lastOpenedAt: '2026-12-03T00:00:00.000Z', kind: 'reviewPackage' }
  ] }))
  const status = await libActions.fetchLibraryStatus()
  check(status.recentLibraries[0].found === true && status.recentLibraries[1].found === false, 'a package entry is found when its file exists and missing when it does not')
  check(status.recentLibraries.every((e) => e.kind === 'reviewPackage'), 'the status rows keep the kind')

  console.log(lines.join('\n'))
  console.log(failures === 0 ? 'verify-review-recent: all checks passed' : `verify-review-recent: ${failures} FAILED`)
  try {
    fs.rmSync(userData, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

app.whenReady().then(main).catch((error) => {
  console.error(error)
  app.exit(1)
})
