// Prompt 317 (spec Rev 341 WP-3) - the welcome page's question to main (Prompt 322, spec Rev 343 WN-2: `welcome:start` and the start-time full view are REMOVED; the welcome
// page is Prepare's canvas with no image selected, and a stored `showWelcomeAtStart` is ignored):
//   - `welcome:greeting`: the greeting line of this launch, picked once per process (shared/welcomeGreetings.ts) from the counts the open library already has, and
//     remembered in app settings (never in the library). A review package reads but never stores.
// noteSentForWelcome() is called by Share, Create review package and Export Open Blot package after they succeed (the `Package sent` moment at the next start).
import { ipcMain } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import type Database from 'better-sqlite3'
import { getProjectDb, getProjectRoot, isProjectOpen } from '../project/currentProject'
import { readSettings, writeSettingsPartial } from '../settings/appSettings'
import { isViewOnly } from '../viewOnly'
import { isTutorialActive } from '../tutorial/tutorialSession'
import { EMPTY_GREETING_MEMORY, PLAIN_GREETING, pickGreeting, withSent, type GreetingGroupId, type LibraryCounts } from '../../shared/welcomeGreetings'

export interface WelcomeGreeting {
  line: string
  group: GreetingGroupId | 'plain'
}

let picked: WelcomeGreeting | null = null

// the counts the library already has: images, finished figures (one passport folder per finished figure in `passports/`), images with MW ladder marks
export function libraryCounts(db: Database.Database, root: string): LibraryCounts {
  const n = (sql: string): number => {
    try {
      return Number((db.prepare(sql).get() as { n: number } | undefined)?.n ?? 0)
    } catch {
      return 0
    }
  }
  let finishedFigures: number
  try {
    finishedFigures = fs.readdirSync(path.join(root, 'passports'), { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.')).length
  } catch {
    finishedFigures = 0 // no passports folder yet
  }
  return {
    images: n(`SELECT COUNT(*) AS n FROM filesystem_items WHERE type IN ('image', 'imageSet') AND is_archived = 0`),
    finishedFigures,
    ladders: n('SELECT COUNT(DISTINCT image_id) AS n FROM mw_marks')
  }
}

export async function noteSentForWelcome(): Promise<void> {
  if (isTutorialActive()) return // the tour's sample packages are not the user's
  try {
    const settings = await readSettings()
    await writeSettingsPartial({ welcomeGreetings: withSent(settings.welcomeGreetings ?? EMPTY_GREETING_MEMORY) })
  } catch {
    // a greeting is never worth failing an export for
  }
}

async function pickOnce(): Promise<WelcomeGreeting> {
  if (picked) return picked
  const settings = await readSettings()
  if (!isProjectOpen()) return { line: PLAIN_GREETING, group: 'plain' }
  const root = getProjectRoot()
  const pick = pickGreeting(settings.welcomeGreetings ?? EMPTY_GREETING_MEMORY, {
    playful: settings.playfulGreetings,
    libraryKey: root,
    counts: libraryCounts(getProjectDb(), root),
    hour: new Date().getHours()
  })
  picked = { line: pick.line, group: pick.group }
  if (!isViewOnly() && !isTutorialActive()) await writeSettingsPartial({ welcomeGreetings: pick.memory }).catch(() => undefined)
  return picked
}

export function registerWelcomeIpc(): void {
  ipcMain.handle('welcome:greeting', async (): Promise<WelcomeGreeting> => {
    try {
      return await pickOnce()
    } catch {
      return { line: PLAIN_GREETING, group: 'plain' }
    }
  })
}
