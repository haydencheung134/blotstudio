// Prompt 157 (DP-30) - Settings > Display: the `Histogram` / `Brightness and Contrast` checkboxes. The pure normaliser (at least one on, the old `adjustmentStyle` migration, invalid
// values), the last-ticked rule, and the real settings.json round trip under Electron's userData in a temp folder (the old key migrates on read and is dropped by the next write).
//   npx tsc -p tsconfig.scripts.json && npx electron out-scripts/scripts/verify-display-sections.js
import { app } from 'electron'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_DISPLAY_SECTIONS, isLastTicked, normalizeDisplaySections, toggleDisplaySection } from '../src/shared/displaySections'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const eq = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
const H = { histogram: true, brightnessContrast: false }
const BOTH = { histogram: true, brightnessContrast: true }
const BC = { histogram: false, brightnessContrast: true }

// ---- pure
assert(eq(DEFAULT_DISPLAY_SECTIONS, H), 'the default is Histogram only')
assert(eq(normalizeDisplaySections({}), H), 'missing: Histogram only')
assert(eq(normalizeDisplaySections({ adjustmentStyle: 'histogram' }), H), 'old `histogram` -> Histogram only')
assert(eq(normalizeDisplaySections({ adjustmentStyle: 'brightnessContrast' }), BOTH), 'old `brightnessContrast` -> both')
for (const bad of [undefined, null, 5, 'Brightness and Contrast', '', {}, [], 'nope']) assert(eq(normalizeDisplaySections({ adjustmentStyle: bad }), H), `old invalid ${JSON.stringify(bad)} -> Histogram only`)
assert(eq(normalizeDisplaySections({ displayShowHistogram: false, displayShowBrightnessContrast: true, adjustmentStyle: 'histogram' }), BC), 'the new keys win over the old one')
assert(eq(normalizeDisplaySections({ displayShowHistogram: true, displayShowBrightnessContrast: true }), BOTH), 'both')
assert(eq(normalizeDisplaySections({ displayShowHistogram: false, displayShowBrightnessContrast: false }), H), 'both off -> Histogram only')
assert(eq(normalizeDisplaySections({ displayShowHistogram: false }), H), 'only one key, off -> both off -> Histogram only')
assert(eq(normalizeDisplaySections({ displayShowBrightnessContrast: true }), BC), 'only the B/C key on: B/C only')
assert(eq(normalizeDisplaySections({ displayShowHistogram: 'yes', displayShowBrightnessContrast: 1 }), H), 'non-boolean values: Histogram only (only `true` is on)')
assert(eq(toggleDisplaySection(H, 'histogram', false), H) && eq(toggleDisplaySection(BC, 'brightnessContrast', false), BC), 'the last ticked box cannot be unticked')
assert(eq(toggleDisplaySection(H, 'brightnessContrast', true), BOTH) && eq(toggleDisplaySection(BOTH, 'histogram', false), BC), 'the other changes are applied')
assert(isLastTicked(H, 'histogram') && !isLastTicked(H, 'brightnessContrast') && !isLastTicked(BOTH, 'histogram') && isLastTicked(BC, 'brightnessContrast'), 'the last ticked box is the disabled one')

async function run(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'bs-display-sections-'))
  app.setPath('userData', dir)
  const { readSettings, writeSettingsPartial, settingsPath } = await import('../src/main/settings/appSettings')
  try {
    const r0 = await readSettings()
    assert(r0.displayShowHistogram === true && r0.displayShowBrightnessContrast === false, 'no settings.json: Histogram only')
    // an old settings.json with the B/C style opens as both, and the old key is dropped by the next write (any setting)
    writeFileSync(settingsPath(), JSON.stringify({ adjustmentStyle: 'brightnessContrast', showDisplayDetails: true }))
    const r1 = await readSettings()
    assert(r1.displayShowHistogram === true && r1.displayShowBrightnessContrast === true && r1.showDisplayDetails === true && !('adjustmentStyle' in r1), 'old `brightnessContrast` reads as both')
    await writeSettingsPartial({ showDisplayDetails: false })
    const file = JSON.parse(readFileSync(settingsPath(), 'utf8'))
    assert(!('adjustmentStyle' in file) && file.displayShowHistogram === true && file.displayShowBrightnessContrast === true, 'migrated once: the next write stores the two booleans and drops the old key')
    // round trips
    await writeSettingsPartial({ displayShowHistogram: false, displayShowBrightnessContrast: true })
    const r2 = await readSettings()
    assert(r2.displayShowHistogram === false && r2.displayShowBrightnessContrast === true, 'round trip: B/C only')
    await writeSettingsPartial({ displayShowHistogram: false, displayShowBrightnessContrast: false })
    const r3 = await readSettings()
    assert(r3.displayShowHistogram === true && r3.displayShowBrightnessContrast === false, 'both off is never stored: Histogram only')
    writeFileSync(settingsPath(), '{ not json')
    const r4 = await readSettings()
    assert(r4.displayShowHistogram === true && r4.displayShowBrightnessContrast === false, 'an unreadable file: Histogram only, never an error')
    console.log('verify-display-sections: all checks passed')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

void app.whenReady().then(() => run().then(() => app.quit(), (error) => { console.error(error); app.exit(1) }))
