// Prompt 142 (DP-1 / DP-2): the app setting `Show display details` (default OFF, round trip) and the removal of `histogramLogY` (an old settings.json key is ignored and dropped,
// never an error). Real settings.json under Electron's userData in a temp folder.
//   npx tsc -p tsconfig.scripts.json && npx electron out-scripts/scripts/verify-display-details-setting.js
import { app } from 'electron'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readFileSync as read } from 'node:fs'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

async function run(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'bs-display-details-'))
  app.setPath('userData', dir)
  const { readSettings, writeSettingsPartial, settingsPath } = await import('../src/main/settings/appSettings')
  const { DEFAULT_SETTINGS } = await import('../src/shared/appSettingsTypes')
  try {
    assert(DEFAULT_SETTINGS.showDisplayDetails === false, 'the default is off')
    assert((await readSettings()).showDisplayDetails === false, 'a missing settings.json: off')
    writeFileSync(settingsPath(), JSON.stringify({ showDisplayDetails: 'yes' }))
    assert((await readSettings()).showDisplayDetails === false, 'only exactly true is on')
    await writeSettingsPartial({ showDisplayDetails: true })
    assert((await readSettings()).showDisplayDetails === true, 'round trip: on')
    assert(JSON.parse(readFileSync(settingsPath(), 'utf8')).showDisplayDetails === true, 'persisted in settings.json')
    await writeSettingsPartial({ showDisplayDetails: false })
    assert((await readSettings()).showDisplayDetails === false, 'round trip: off')
    // an old settings.json that still has histogramLogY: ignored, never an error, and dropped on the next write
    writeFileSync(settingsPath(), JSON.stringify({ histogramLogY: false, saveAsNewImageMode: 'bake' }))
    const old = await readSettings()
    assert(old.saveAsNewImageMode === 'bake' && !('histogramLogY' in old) && old.showDisplayDetails === false, 'a stale histogramLogY key is ignored')
    await writeSettingsPartial({ showDisplayDetails: true })
    assert(!('histogramLogY' in JSON.parse(readFileSync(settingsPath(), 'utf8'))), 'the stale key is gone after a write')
    // source check: the log-y toggle and its hook are gone from the panel
    const controls = read('src/renderer/src/components/adjustments/DisplayControls.tsx', 'utf8')
    assert(!/histogramLogY|useHistogramLogY|log y|non-linear/i.test(controls), 'no log-y toggle, hook or non-linear tag in the panel')
    assert(/useShowDisplayDetails/.test(controls) && /showDetails \? disclosureLines/.test(controls), 'the disclosure lines are behind the setting')
    console.log('verify-display-details-setting: all checks passed')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

void app.whenReady().then(() => run().then(() => app.quit(), (error) => { console.error(error); app.exit(1) }))
