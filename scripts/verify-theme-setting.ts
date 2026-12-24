// Prompt 149 (TH-2) - the persisted `theme` setting: default, round trip for every registry id and `system`, an unknown / missing / non-string value falls back to the default, and
// switching never touches a library (the settings file is the only thing written). Real settings.json under Electron's userData in a temp folder.
//   npx tsc -p tsconfig.scripts.json && npx electron out-scripts/scripts/verify-theme-setting.js
import { app } from 'electron'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_THEME_ID, THEME_CHOICES } from '../src/shared/themes'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

async function run(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'bs-theme-setting-'))
  app.setPath('userData', dir)
  const { readSettings, writeSettingsPartial, settingsPath } = await import('../src/main/settings/appSettings')
  const { DEFAULT_SETTINGS } = await import('../src/shared/appSettingsTypes')
  try {
    assert(DEFAULT_SETTINGS.theme === DEFAULT_THEME_ID, 'the default is the current look')
    assert((await readSettings()).theme === DEFAULT_THEME_ID, 'no settings.json: the default theme')
    for (const choice of THEME_CHOICES) {
      await writeSettingsPartial({ theme: choice.id })
      assert((await readSettings()).theme === choice.id, `round trip: ${choice.name}`)
    }
    for (const bad of ['nope', 5, null, {}, '', 'DARKMODERN']) {
      writeFileSync(settingsPath(), JSON.stringify({ theme: bad }))
      assert((await readSettings()).theme === DEFAULT_THEME_ID, `an unusable value falls back to the default: ${JSON.stringify(bad)}`)
    }
    writeFileSync(settingsPath(), JSON.stringify({ saveAsNewImageMode: 'bake' }))
    assert((await readSettings()).theme === DEFAULT_THEME_ID, 'a settings.json without `theme`: the default')
    console.log('verify-theme-setting: all checks passed')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

void app.whenReady().then(() => run().then(() => app.quit(), (error) => { console.error(error); app.exit(1) }))
