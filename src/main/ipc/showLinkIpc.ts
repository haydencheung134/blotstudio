// Prompt 307 (spec Rev 338 FP-3) - the `blotstudio://show` links of the Library index, in the running app. Packaged builds register the protocol for the current user
// at start (dev builds do not, but follow a link given on their command line, for the tests). A link arrives on the first launch's command line (a cold start)
// or from a second launch (`second-instance`); it is followed once the library launch flow has run. The path check is protocol/showLink.ts; a refused link is a
// toast in the window (`This link points outside a library BlotStudio knows.`), kept until the window takes it.
import { app, BrowserWindow, ipcMain, shell } from 'electron'
import fs from 'node:fs'
import { getProjectRoot } from '../project/currentProject'
import { readSettings } from '../settings/appSettings'
import { libraryKey } from '../aiFigurePictures/pictureFiles'
import { parseShowLink, resolveShowLink, type ShowLinkTarget } from '../protocol/showLink'
import { SHOW_LINK_REFUSED, SHOW_LINK_SCHEME } from '../../shared/showLink'

const queued: string[] = []
const refusals: string[] = []
let ready = false

// packaged builds only (no package.json change: Electron writes the per-user registry keys itself)
export function registerShowLinkProtocol(): void {
  if (!app.isPackaged) return
  try {
    app.setAsDefaultProtocolClient(SHOW_LINK_SCHEME)
  } catch (error) {
    console.error(`[BlotStudio] the ${SHOW_LINK_SCHEME} links could not be registered: ${error instanceof Error ? error.message : String(error)}`)
  }
}

async function knownLibraries(): Promise<string[]> {
  const out: string[] = []
  try {
    out.push(getProjectRoot())
  } catch {
    // no library open
  }
  try {
    for (const entry of (await readSettings()).recentLibraries) if (entry.kind !== 'reviewPackage') out.push(entry.path)
  } catch {
    // no settings: only the open library
  }
  return out
}

const kindOf = (p: string): 'file' | 'folder' | null => {
  try {
    const s = fs.statSync(p)
    return s.isDirectory() ? 'folder' : s.isFile() ? 'file' : null
  } catch {
    return null
  }
}

function refuse(why: string): void {
  console.warn(`[BlotStudio] a ${SHOW_LINK_SCHEME} link was refused: ${why}`)
  refusals.push(SHOW_LINK_REFUSED)
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('showLink:refused')
}

// follows one link: a file is shown selected, a folder is opened; nothing is ever opened or run
export async function followShowLink(raw: string): Promise<ShowLinkTarget> {
  const parsed = parseShowLink(raw)
  if (!parsed.ok) {
    refuse(parsed.why)
    return parsed
  }
  const target = resolveShowLink(parsed.request, { knownLibraries: await knownLibraries(), keyOf: (r) => libraryKey(r), realpath: (p) => fs.realpathSync.native(p), kindOf })
  if (!target.ok) {
    refuse(target.why)
    return target
  }
  if (target.kind === 'file') shell.showItemInFolder(target.fullPath)
  else {
    const failed = await shell.openPath(target.fullPath)
    if (failed) console.warn(`[BlotStudio] the folder could not be opened: ${failed}`)
  }
  return target
}

export function enqueueShowLinks(links: readonly string[]): void {
  if (!ready) {
    queued.push(...links)
    return
  }
  for (const link of links) void followShowLink(link)
}

export function registerShowLinkIpc(): void {
  ipcMain.handle('showLink:takeRefusals', (): string[] => refusals.splice(0, refusals.length))
  ready = true
  const waiting = queued.splice(0, queued.length)
  for (const link of waiting) void followShowLink(link)
}
