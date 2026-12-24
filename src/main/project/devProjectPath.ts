import os from 'node:os'
import path from 'node:path'

// Mirrors Electron's app.getPath('userData') convention (§0.3) without requiring an Electron
// runtime, so both the main process and standalone dev scripts (seed-filesystem.ts) resolve to
// the exact same directory without one importing the other's runtime.
function userDataRoot(): string {
  if (process.platform === 'win32') {
    return process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming')
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support')
  }
  return path.join(os.homedir(), '.config')
}

// §0.3: %APPDATA%\BlotStudio\... on Windows, ~/Library/Application Support/BlotStudio/... on
// macOS. Requires app.setName('BlotStudio') to have been called in the main process (done in
// src/main/index.ts) so Electron's own resolution agrees with this one.
export function appUserDataDir(): string {
  return path.join(userDataRoot(), 'BlotStudio')
}

// No project-picker UI exists yet (§7's file navigator "open project" flow is future work) —
// until then, the app always opens/creates a single project here on startup.
const DEV_PROJECT_DIRNAME = 'dev-project'

export function defaultDevProjectRoot(): string {
  return path.join(appUserDataDir(), DEV_PROJECT_DIRNAME)
}
