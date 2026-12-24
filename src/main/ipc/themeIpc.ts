import { app, BrowserWindow, ipcMain, nativeTheme } from 'electron'
import { resolveTheme, windowBackground, SYSTEM_THEME_ID } from '../../shared/themes'
import type { AppSettings } from '../../shared/appSettingsTypes'

// TH-2 (Prompt 149): the window background and the native light / dark (title bar, scrollbars) follow the theme. `themeWindowOptions` is used when the window is CREATED (from the saved
// setting, so the first frame already has the right background); `theme:apply` is called by the page whenever the theme changes. Nothing here touches a project or any stored data.
export async function themeWindowOptions(read: () => Promise<AppSettings>): Promise<{ backgroundColor: string }> {
  let id = 'lightModern'
  try {
    id = (await read()).theme
  } catch {
    // unreadable settings: the default theme
  }
  nativeTheme.themeSource = id === SYSTEM_THEME_ID ? 'system' : resolveTheme(id, false).type
  return { backgroundColor: windowBackground(resolveTheme(id, nativeTheme.shouldUseDarkColors)) }
}

export function registerThemeIpc(): void {
  // WM-6 (Prompt 215): the app's version for the start page (read-only; nothing stored)
  ipcMain.handle('app:version', () => app.getVersion())
  ipcMain.handle('theme:apply', (event, themeId: unknown) => {
    const id = typeof themeId === 'string' ? themeId : 'lightModern'
    nativeTheme.themeSource = id === SYSTEM_THEME_ID ? 'system' : resolveTheme(id, false).type
    const theme = resolveTheme(id, nativeTheme.shouldUseDarkColors)
    BrowserWindow.fromWebContents(event.sender)?.setBackgroundColor(windowBackground(theme))
    return { type: theme.type, background: windowBackground(theme), dark: nativeTheme.shouldUseDarkColors }
  })
}
