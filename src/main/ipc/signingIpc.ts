// Wave 296 OB-S1 / OB-S3 (Prompt 298) - Settings > Signing: the key store in `<userData>/signing/`, protected by Electron safeStorage, and the signer the exports use
// (`exportSigner()`: the key when `Sign everything I export` is on, else null, so an export without it is byte-identical to before).
import { app, BrowserWindow, dialog, ipcMain, safeStorage } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { readSettings, writeSettingsPartial } from '../settings/appSettings'
import { safeFileName } from '../../shared/galleryFileNames'
import { activeSigner, backupFileName, backupText, configureKeyStore, createKey, deleteKey, importBackup, isSigningAvailable, loadKeyInfo, publicKeyFileName, publicKeyFileText, readBackupInfo, type Signer } from '../signing/keyStore'
import type { SigningFileResult, SigningStatus } from '../../shared/openblot/signingApi'
import { assertOutsideProtected } from '../viewOnly'

let configured = false
function ensureConfigured(): void {
  if (configured) return
  configured = true
  configureKeyStore(path.join(app.getPath('userData'), 'signing'), safeStorage)
}

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

async function statusNow(): Promise<SigningStatus> {
  ensureConfigured()
  const available = isSigningAvailable()
  return { available, key: available ? loadKeyInfo() : null, signExports: (await readSettings()).signExports !== false }
}

// The signer every figure export passes on (null: no key, no safeStorage, or the switch is off)
export async function exportSigner(): Promise<Signer | null> {
  try {
    ensureConfigured()
    if (!(await readSettings()).signExports) return null
    return activeSigner()
  } catch {
    return null
  }
}

// OB-D2 (Prompt 300): the key itself, whatever the `Sign everything I export` switch says (the deposit dialog's `Sign this package` decides); null without a key
export function keySigner(): Signer | null {
  try {
    ensureConfigured()
    return isSigningAvailable() ? activeSigner() : null
  } catch {
    return null
  }
}

export function keyInfoNow(): { name: string; orcid: string | null } | null {
  try {
    ensureConfigured()
    return isSigningAvailable() ? loadKeyInfo() : null
  } catch {
    return null
  }
}

const windowOf = (): BrowserWindow | undefined => BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]

async function askSavePath(title: string, fileName: string, filter: { name: string; extensions: string[] }): Promise<string | null> {
  const win = windowOf()
  const options = { title, defaultPath: path.join(app.getPath('documents'), fileName), filters: [filter] }
  const picked = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
  return picked.canceled || !picked.filePath ? null : picked.filePath
}

export function registerSigningIpc(): void {
  let pickedBackup: string | null = null // `Import key backup` reads only the file the user picked in its own dialog

  ipcMain.handle('signing:status', () => statusNow())

  ipcMain.handle('signing:create', async (_event, name: string, orcid: string | null) => {
    ensureConfigured()
    try {
      createKey(String(name ?? ''), orcid === null || orcid === undefined ? null : String(orcid))
      await writeSettingsPartial({ signExports: true }) // OB-S3: the switch is ON once a key exists
      return { ok: true as const, status: await statusNow() }
    } catch (error) {
      return { ok: false as const, reason: reasonOf(error) }
    }
  })

  ipcMain.handle('signing:delete', async () => {
    ensureConfigured()
    deleteKey()
    return statusNow()
  })

  ipcMain.handle('signing:setSignExports', async (_event, on: boolean) => {
    await writeSettingsPartial({ signExports: on === true })
    return statusNow()
  })

  ipcMain.handle('signing:exportPublicKey', async (): Promise<SigningFileResult> => {
    ensureConfigured()
    const info = loadKeyInfo()
    if (!info) return { ok: false, reason: 'There is no signing key on this computer' }
    const filePath = await askSavePath('Export public key', publicKeyFileName(safeFileName(info.name)), { name: 'Text', extensions: ['txt'] })
    if (!filePath) return null
    try {
      assertOutsideProtected(filePath)
      await fs.promises.writeFile(filePath, publicKeyFileText(info), 'utf8')
      return { ok: true, filePath }
    } catch (error) {
      return { ok: false, reason: reasonOf(error) }
    }
  })

  ipcMain.handle('signing:exportBackup', async (_event, password: string): Promise<SigningFileResult> => {
    ensureConfigured()
    const info = loadKeyInfo()
    if (!info) return { ok: false, reason: 'There is no signing key on this computer' }
    let text: string
    try {
      text = backupText(String(password ?? ''))
    } catch (error) {
      return { ok: false, reason: reasonOf(error) }
    }
    const filePath = await askSavePath('Export key backup', backupFileName(safeFileName(info.name)), { name: 'BlotStudio key backup', extensions: ['blotkey'] })
    if (!filePath) return null
    try {
      assertOutsideProtected(filePath)
      await fs.promises.writeFile(filePath, text, 'utf8')
      return { ok: true, filePath }
    } catch (error) {
      return { ok: false, reason: reasonOf(error) }
    }
  })

  ipcMain.handle('signing:pickBackup', async () => {
    ensureConfigured()
    const win = windowOf()
    const options = { title: 'Import key backup', properties: ['openFile' as const], filters: [{ name: 'BlotStudio key backup', extensions: ['blotkey'] }] }
    const picked = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    if (picked.canceled || picked.filePaths.length === 0) return null
    const file = picked.filePaths[0]
    let info
    try {
      info = readBackupInfo(await fs.promises.readFile(file, 'utf8'))
    } catch (error) {
      return { ok: false as const, reason: reasonOf(error) }
    }
    if (!info) return { ok: false as const, reason: 'This file is not a BlotStudio key backup.' }
    pickedBackup = file
    return { ok: true as const, fileName: path.basename(file), name: info.name, fingerprint: info.fingerprint }
  })

  ipcMain.handle('signing:importBackup', async (_event, password: string) => {
    ensureConfigured()
    if (!pickedBackup) return { ok: false as const, reason: 'Choose a key backup first' }
    try {
      importBackup(await fs.promises.readFile(pickedBackup, 'utf8'), String(password ?? ''))
      pickedBackup = null
      await writeSettingsPartial({ signExports: true })
      return { ok: true as const, status: await statusNow() }
    } catch (error) {
      return { ok: false as const, reason: reasonOf(error) }
    }
  })
}
