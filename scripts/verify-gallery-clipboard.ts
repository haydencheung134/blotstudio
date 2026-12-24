// Prompt 112 (§10A.5) - the Copy / Save plumbing: temp batch files are created, listed ON THE OS CLIPBOARD as a real file list in order (read back through the OS,
// Windows), survive paste time, and are cleaned up by the retention policy; names cannot escape; saving never overwrites; the figure-size meta round-trips.
// Runs under Electron. NOTE: it overwrites whatever is on your clipboard.
import { app, clipboard } from 'electron'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assertBareFileName, batchDir, batchesRoot, discardBatch, freeFileName, RETENTION_MS, stageFile, stagedPaths, sweepOldBatches } from '../src/main/gallery/copyBatches'
import { copyFilesToClipboard, encodedCommand, filenamesPlist, powershellScriptFor } from '../src/main/gallery/clipboardFiles'
import { readMeta, writeMeta } from '../src/main/gallery/renditionStore'
import { uniqueFileNames } from '../src/shared/galleryFileNames'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

// What the OS itself reports is on the clipboard as files (CF_HDROP), full paths.
function osFileList(): string[] {
  const out = execFileSync('powershell.exe', ['-NoProfile', '-STA', '-Command', "(Get-Clipboard -Format FileDropList | ForEach-Object { $_.FullName }) -join '|'"], { encoding: 'utf8' }).trim()
  return out === '' ? [] : out.split('|')
}

async function run(): Promise<void> {
  const tmp = mkdtempSync(join(tmpdir(), 'bs-galleryclip-'))
  try {
    const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3])
    const batch = 'aaaaaaaa-1111-2222-3333-444444444444'

    // ---- names cannot escape the batch ----
    for (const bad of ['', '..', '.', '../x.png', 'a/b.png', 'a\\b.png', 'C:\\x.png', 'x\u0001.png', 'a:b.png']) {
      let refused = false
      try {
        assertBareFileName(bad)
      } catch {
        refused = true
      }
      assert(refused, `refused file name: ${JSON.stringify(bad)}`)
    }
    for (const badBatch of ['../x', 'short', 'a/b/c/d/e/f/g/h', '']) {
      let refused = false
      try {
        batchDir(tmp, badBatch)
      } catch {
        refused = true
      }
      assert(refused, `refused batch id: ${JSON.stringify(badBatch)}`)
    }

    // ---- stage: files are created, in a batch folder under the temp dir ----
    const titles = ['Fig 2', 'fig 2', "O'Brien: blot", 'Fig 3']
    const names = uniqueFileNames(titles, 'png')
    names.forEach((n) => stageFile(tmp, batch, n, png))
    assert(readdirSync(join(batchesRoot(tmp), batch)).sort().join('|') === [...names].sort().join('|'), `temp files created (${names.join(', ')})`)
    const paths = stagedPaths(tmp, batch, names)
    assert(paths.length === 4 && paths.every((p) => existsSync(p)), 'staged paths resolve to real files')
    let missing = false
    try {
      stagedPaths(tmp, batch, ['nope.png'])
    } catch {
      missing = true
    }
    assert(missing, 'a missing staged file is an error, not a silent skip')

    // ---- the script is quoting-safe (an apostrophe in a path) ----
    const script = powershellScriptFor(["C:\\a'b\\x.png", 'C:\\c.png'])
    assert(script === "Set-Clipboard -LiteralPath @('C:\\a''b\\x.png','C:\\c.png')", `apostrophes doubled (${script})`)
    assert(Buffer.from(encodedCommand(script), 'base64').toString('utf16le') === script, 'encoded command round-trips')
    assert(filenamesPlist(['/a/b&c.png']).includes('<string>/a/b&amp;c.png</string>'), 'macOS plist escapes XML')

    // ---- on the clipboard as a FILE LIST, in order (read back through the OS) ----
    if (process.platform === 'win32') {
      clipboard.clear()
      await copyFilesToClipboard(paths)
      const listed = osFileList()
      assert(listed.length === 4 && listed.every((p, i) => p.toLowerCase() === paths[i].toLowerCase()), `the OS sees the four files, in the given order (got ${listed.map((p) => p.split('\\').pop()).join(', ')})`)
      assert(listed.every((p) => existsSync(p)), 'and they still exist at paste time')
      // a second copy replaces the clipboard (this is what a single figure's normal image copy would do too)
      clipboard.clear()
      assert(osFileList().length === 0, 'clearing the clipboard removes the file list')
    }
    let empty = false
    try {
      await copyFilesToClipboard([])
    } catch {
      empty = true
    }
    assert(empty, 'copying nothing is an error')

    // ---- retention policy: cleaned up later, never the new batch, never a young one ----
    const oldId = 'bbbbbbbb-1111-2222-3333-444444444444'
    const youngId = 'cccccccc-1111-2222-3333-444444444444'
    const keepId = 'dddddddd-1111-2222-3333-444444444444'
    for (const id of [oldId, youngId, keepId]) stageFile(tmp, id, 'x.png', png)
    const now = Date.now()
    const ago = (ms: number): Date => new Date(now - ms)
    utimesSync(batchDir(tmp, oldId), ago(RETENTION_MS + 60_000), ago(RETENTION_MS + 60_000))
    utimesSync(batchDir(tmp, keepId), ago(RETENTION_MS + 60_000), ago(RETENTION_MS + 60_000))
    utimesSync(batchDir(tmp, youngId), ago(10 * 60_000), ago(10 * 60_000))
    utimesSync(batchDir(tmp, batch), ago(RETENTION_MS * 5), ago(RETENTION_MS * 5))
    writeFileSync(join(batchesRoot(tmp), 'not-a-batch.txt'), 'x')
    const removed = sweepOldBatches(tmp, now, RETENTION_MS, keepId)
    assert(removed.sort().join() === [batch, oldId].sort().join(), `old batches are removed (got ${removed})`)
    assert(existsSync(batchDir(tmp, youngId)), 'a batch younger than the retention (10 min) is kept - a paste may still be coming')
    assert(existsSync(batchDir(tmp, keepId)), "the batch just copied is kept even if its folder looks old")
    assert(existsSync(join(batchesRoot(tmp), 'not-a-batch.txt')), 'unrelated files are never touched')
    assert(sweepOldBatches(join(tmp, 'nothing-here'), now).length === 0, 'no folder: nothing to do')
    discardBatch(tmp, youngId)
    assert(!existsSync(batchDir(tmp, youngId)), 'a cancelled / failed copy discards its own batch at once')
    discardBatch(tmp, youngId) // twice: harmless

    // ---- saving never overwrites ----
    const folder = join(tmp, 'out')
    stageFile(tmp, 'eeeeeeee-1111-2222-3333-444444444444', 'seed.png', png)
    const outDir = mkdtempSync(join(tmp, 'save-'))
    writeFileSync(join(outDir, 'Fig 2.png'), 'existing')
    assert(freeFileName(outDir, 'Fig 2.png') === 'Fig 2 (2).png' && freeFileName(outDir, 'New.png') === 'New.png', 'an existing file in the target folder is never overwritten')
    writeFileSync(join(outDir, 'Fig 2 (2).png'), 'existing')
    assert(freeFileName(outDir, 'Fig 2.png') === 'Fig 2 (3).png', 'the next free number')
    void folder

    // ---- figure-size meta round-trips (what Compare's Same scale reads) ----
    const H = 'a'.repeat(28)
    writeMeta(tmp, 'figX', H, { fullWidth: 3000.4, fullHeight: 1500 })
    assert(JSON.stringify(readMeta(tmp, 'figX', H)) === '{"fullWidth":3000,"fullHeight":1500}', 'meta stored (rounded) and read back')
    assert(readMeta(tmp, 'figX', 'b'.repeat(28)) === null && readMeta(tmp, 'nobody', H) === null, 'no meta: null')
    let badMeta = false
    try {
      writeMeta(tmp, 'figX', H, { fullWidth: 0, fullHeight: 5 })
    } catch {
      badMeta = true
    }
    assert(badMeta, 'an invalid size is refused')
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}

void app.whenReady().then(async () => {
  try {
    await run()
    console.log('verify-gallery-clipboard: all checks passed')
    app.exit(0)
  } catch (error) {
    console.error(error)
    app.exit(1)
  }
})
