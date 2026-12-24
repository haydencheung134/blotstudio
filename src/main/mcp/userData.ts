// Prompt 229 (spec 10D AI-13, reading b) - the server runs in Electron's node mode, where `app.getPath('userData')` does not exist. The app writes BS_USER_DATA into the
// client configuration (Prompt 231); without it the server computes the folder appSettings.ts resolves: Electron's appData + the app name set in main/index.ts.
import os from 'node:os'
import path from 'node:path'

export const APP_NAME = 'BlotStudio'

export function resolveUserDataDir(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string {
  const given = env['BS_USER_DATA']
  if (given && given.trim()) return path.resolve(given.trim())
  if (platform === 'win32') return path.join(env['APPDATA'] || path.join(os.homedir(), 'AppData', 'Roaming'), APP_NAME)
  if (platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support', APP_NAME)
  return path.join(env['XDG_CONFIG_HOME'] || path.join(os.homedir(), '.config'), APP_NAME)
}
