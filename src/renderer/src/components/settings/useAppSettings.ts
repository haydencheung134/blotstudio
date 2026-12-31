// Prompt 343: the app settings behind the Settings window. Read once each time the window opens; a change shows at once, is written at once, and goes back when it cannot be
// written (every change applies live: the window has no Save button).
import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import { DEFAULT_SETTINGS, type AppSettings } from '../../../../shared/appSettingsTypes'

export interface AppSettingsModel {
  settings: AppSettings
  write: (change: Partial<AppSettings>, undo?: () => void) => Promise<boolean> // false = not written; `undo` puts back what the caller applied itself
}
export const AppSettingsContext = createContext<AppSettingsModel>({ settings: DEFAULT_SETTINGS, write: () => Promise.resolve(false) })
export const useSettings = (): AppSettingsModel => useContext(AppSettingsContext)

export function useAppSettings(isOpen: boolean): AppSettingsModel {
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS)
  useEffect(() => {
    if (!isOpen) return
    void window.api.fileNav.readSettings().then((stored) => setSettings({ ...DEFAULT_SETTINGS, ...stored })).catch(() => undefined)
  }, [isOpen])
  const write = useCallback(
    async (change: Partial<AppSettings>, undo?: () => void): Promise<boolean> => {
      const before = Object.fromEntries(Object.keys(change).map((key) => [key, settings[key as keyof AppSettings]])) as Partial<AppSettings>
      setSettings((now) => ({ ...now, ...change }))
      try {
        await window.api.fileNav.writeSettings(change)
        return true
      } catch {
        setSettings((now) => ({ ...now, ...before }))
        undo?.()
        return false
      }
    },
    [settings]
  )
  return { settings, write }
}
