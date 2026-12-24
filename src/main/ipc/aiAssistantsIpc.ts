// Prompt 231 (spec 10D AI-12) - Settings > AI assistants: the configuration the Connect area copies or merges, and the call log. No network call, no library read; the server itself
// (out/main/mcp.js) is a separate process this module never starts. The access switch is an ordinary app setting (fileNav:writeSettings).
import { app, clipboard, ipcMain, shell } from 'electron'
import path from 'node:path'
import { JSON_TARGETS, buildServerEntry, claudeCodeCommand, claudeDesktopConfigPath, codexCommand, codexConfigPath, configurationJson, mergeIntoClaudeDesktop, mergeIntoCodex, mergeIntoJsonTarget } from '../aiAssistants/clientConfig'
import { readCallLog } from '../aiAssistants/callLogRead'
import { AI_TARGETS, type AiAddResult, type AiAssistantInfo, type AiCopyWhat, type AiFigureSaveOutcome, type AiLargeFigurePicture, type AiTarget, type AiTargetInfo } from '../../shared/aiAssistantTypes'
import type { AppSettings } from '../../shared/appSettingsTypes'
import { readSettings } from '../settings/appSettings'
import { getProjectDb, getProjectRoot, isProjectOpen } from '../project/currentProject'
import { isViewOnly } from '../viewOnly'
import { currentFigureFingerprint } from '../aiFigurePictures/fingerprintRows'
import { readPictureMeta, safeFigureId, savedFigureIds } from '../aiFigurePictures/pictureFiles'
import { deleteAllFigurePictures, deleteFigurePicture, writeFigurePicture } from '../aiFigurePictures/pictureWriter'
import { LibraryIndex } from '../mcp/libraryIndex'

// the installed app: its exe + resources\app.asar\out\main\mcp.js. A development run points at the dev electron and out/main/mcp.js (Copy still works, Add is off)
const entry = (): ReturnType<typeof buildServerEntry> => buildServerEntry({ exe: process.execPath, script: path.join(app.getAppPath(), 'out', 'main', 'mcp.js'), userData: app.getPath('userData') })
const overridden = (): boolean => Boolean(process.env['BS_CLAUDE_DESKTOP_CONFIG']?.trim())
// each app's settings file, and its test override (a development run changes a real file never: only a test file)
const TARGET_FILES: Record<AiTarget, { path: () => string; override: string }> = {
  claude: { path: () => claudeDesktopConfigPath(), override: 'BS_CLAUDE_DESKTOP_CONFIG' },
  codex: { path: () => codexConfigPath(), override: 'BS_CODEX_CONFIG' },
  copilot: { path: () => JSON_TARGETS.copilot.path(), override: JSON_TARGETS.copilot.override },
  cursor: { path: () => JSON_TARGETS.cursor.path(), override: JSON_TARGETS.cursor.override },
  gemini: { path: () => JSON_TARGETS.gemini.path(), override: JSON_TARGETS.gemini.override }
}
const targetEnabled = (t: AiTarget): boolean => app.isPackaged || Boolean(process.env[TARGET_FILES[t].override]?.trim())

// Prompt 234 (AI-21): the figure pictures are saved only while access is on AND `Figures and charts` is ticked; otherwise the whole folder goes (DEFAULT: privacy)
export function figurePicturesWanted(settings: Pick<AppSettings, 'aiAccessEnabled' | 'aiAllow'>): boolean {
  return settings.aiAccessEnabled === true && settings.aiAllow?.figures === true
}

export function dropFigurePicturesIfOff(settings: Pick<AppSettings, 'aiAccessEnabled' | 'aiAllow'>): void {
  if (figurePicturesWanted(settings)) return
  try {
    if (deleteAllFigurePictures(app.getPath('userData'))) console.log('[ai figure pictures] access or `Figures and charts` is off: the saved figure pictures were deleted')
  } catch (error) {
    console.warn('[ai figure pictures] could not delete the saved figure pictures:', error)
  }
}

// a library (never a review package) is open and pictures are wanted
async function picturesOn(): Promise<boolean> {
  if (!isProjectOpen() || isViewOnly()) return false
  return figurePicturesWanted(await readSettings())
}

// a live figure (or template) of the open library: not in the Recycle Bin, no binned folder above it
function liveFigure(index: LibraryIndex, id: string): { name: string } | null {
  const row = index.liveOfType(id, ['figurePanel', 'figurePanelTemplate'])
  return row ? { name: row.name } : null
}

function registerFigurePictureIpc(): void {
  const userData = (): string => app.getPath('userData')
  ipcMain.handle('ai:figurePicturesOn', () => picturesOn())
  ipcMain.handle('ai:figureFingerprint', (_event, figureId: string): string | null => (isProjectOpen() ? currentFigureFingerprint(getProjectDb(), figureId) : null))
  ipcMain.handle('ai:figurePictureCurrent', (_event, figureId: string): boolean => {
    if (!isProjectOpen() || !safeFigureId(figureId)) return false
    const meta = readPictureMeta(userData(), getProjectRoot(), figureId)
    return meta !== null && meta.fingerprint === currentFigureFingerprint(getProjectDb(), figureId)
  })
  ipcMain.handle('ai:saveFigurePicture', async (_event, figureId: string, fingerprint: string, png: ArrayBuffer, width: number, height: number, scale: number, large?: AiLargeFigurePicture): Promise<AiFigureSaveOutcome> => {
    if (!(await picturesOn())) return 'off'
    if (!safeFigureId(figureId)) return 'gone'
    const db = getProjectDb()
    const figure = liveFigure(new LibraryIndex(db), figureId)
    if (!figure) return 'gone'
    // drawn from the rows this fingerprint was taken of: if they changed meanwhile, the picture is not saved (the saver draws it again after the next quiet spell)
    if (currentFigureFingerprint(db, figureId) !== fingerprint) return 'changed'
    // Prompt 263 (FL-3): the large picture (up to 4096 px) beside it, under the same rules
    const big = large && large.png && large.png.byteLength > 0 && large.width > 0 && large.height > 0 ? large : null
    writeFigurePicture(
      userData(),
      getProjectRoot(),
      { figureId, fingerprint, savedAt: new Date().toISOString(), width, height, scale, figureName: figure.name, ...(big ? { large: { width: big.width, height: big.height, scale: big.scale } } : {}) },
      Buffer.from(png),
      big ? Buffer.from(big.png) : undefined
    )
    return 'saved'
  })
  ipcMain.handle('ai:figuresForPictures', (): string[] => {
    if (!isProjectOpen() || isViewOnly()) return []
    const index = new LibraryIndex(getProjectDb())
    const out: string[] = []
    const walk = (parent: ReturnType<LibraryIndex['liveOfType']>): void => {
      for (const row of index.childrenOf(parent)) {
        if (row.type === 'figurePanel') out.push(row.id)
        else if (row.type === 'folder') walk(row)
      }
    }
    walk(null)
    return out
  })
  // a deleted figure's files go (DEFAULT: also a figure in the Recycle Bin); returns the live figures whose saved picture is older than the figure
  ipcMain.handle('ai:sweepFigurePictures', (): string[] => {
    if (!isProjectOpen() || isViewOnly()) return []
    const db = getProjectDb()
    const root = getProjectRoot()
    const index = new LibraryIndex(db)
    const stale: string[] = []
    for (const id of savedFigureIds(userData(), root)) {
      if (!liveFigure(index, id)) {
        deleteFigurePicture(userData(), root, id)
        continue
      }
      if (readPictureMeta(userData(), root, id)?.fingerprint !== currentFigureFingerprint(db, id)) stale.push(id)
    }
    return stale
  })
  ipcMain.handle('ai:logFigurePictureFailure', (_event, message: string) => {
    console.warn(`[ai figure pictures] ${String(message).slice(0, 500)}`)
  })
  // a hand-edited settings.json or a crash between the switch and the delete: the folder never outlives the permission
  void readSettings()
    .then(dropFigurePicturesIfOff)
    .catch(() => undefined)
}

export function registerAiAssistantsIpc(): void {
  registerFigurePictureIpc()
  ipcMain.handle('ai:info', (): AiAssistantInfo => ({
    packaged: app.isPackaged,
    configPath: claudeDesktopConfigPath(),
    addEnabled: app.isPackaged || overridden(),
    configurationJson: configurationJson(entry()),
    command: claudeCodeCommand(entry()),
    targets: AI_TARGETS.map((t): AiTargetInfo => ({ id: t.id, path: TARGET_FILES[t.id].path(), addEnabled: targetEnabled(t.id) })),
    codexCommand: codexCommand(entry())
  }))
  ipcMain.handle('ai:copy', (_event, what: AiCopyWhat): string => {
    const text = what === 'command' ? claudeCodeCommand(entry()) : what === 'codexCommand' ? codexCommand(entry()) : configurationJson(entry())
    clipboard.writeText(text)
    return text // what was put on the clipboard (the test reads it here when the desktop's clipboard cannot be read back)
  })
  // Codex CLI, its IDE extension and the ChatGPT desktop app share Codex's file
  ipcMain.handle('ai:addTo', (_event, target: AiTarget): AiAddResult => {
    if (!(target in TARGET_FILES)) return { ok: false, message: 'Nothing was changed.' }
    if (!targetEnabled(target)) return { ok: false, message: 'Available in the installed app.' }
    if (target === 'claude') return mergeIntoClaudeDesktop(claudeDesktopConfigPath(), entry())
    if (target === 'codex') return mergeIntoCodex(codexConfigPath(), entry())
    return mergeIntoJsonTarget(target, entry())
  })
  ipcMain.handle('ai:readLog', () => readCallLog(app.getPath('userData')))
  ipcMain.handle('ai:openLogFolder', async () => {
    await shell.openPath(app.getPath('userData'))
  })
}
