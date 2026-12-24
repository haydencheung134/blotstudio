// Prompt 97 (§3.7, rev 209) — the text-prediction settings. Pure checks plus a real settings.json read under Electron:
// defaults, partial / corrupt / BOM-prefixed files, the master-vs-kind rule, persistence round trip, and a source check that
// every suggestion-consuming field goes through the one switch.
import { app } from 'electron'
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  PREDICTION_KINDS,
  PREDICTION_KIND_LABELS,
  defaultTextPrediction,
  isKindEnabled,
  normalizeTextPrediction,
  type PredictionKind
} from '../src/shared/textPredictionSettings'
import type { SuggestionKind } from '../src/shared/suggestionTypes'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const allOn = (s: ReturnType<typeof defaultTextPrediction>): boolean => s.enabled && PREDICTION_KINDS.every((k) => s.kinds[k])

function pureChecks(): void {
  // every suggestion kind is a prediction kind (compile-time), and the window lists exactly the seven kinds in order
  const checkKinds: PredictionKind[] = ['proteinName', 'entryName', 'figureTitle', 'imageSetTitle', 'channelTitle', 'cellText'] satisfies SuggestionKind[]
  assert(checkKinds.length === 6, 'the six SuggestInput / cell kinds are prediction kinds')
  assert(PREDICTION_KIND_LABELS.map((l) => l.label).join() === 'Protein name,Entry name,Figure title,Image set title,Channel title,Cell text,Tags', 'friendly names, in the spec order')
  assert(PREDICTION_KIND_LABELS.every((l) => PREDICTION_KINDS.includes(l.kind)) && PREDICTION_KIND_LABELS.length === PREDICTION_KINDS.length, 'one checkbox per kind')

  // defaults: everything on; a fresh object each time
  const d1 = defaultTextPrediction()
  const d2 = defaultTextPrediction()
  assert(allOn(d1), 'defaults are all on')
  d1.kinds.cellText = false
  assert(allOn(d2), 'defaults are never shared')

  // missing / partial / corrupt values mean on
  for (const bad of [undefined, null, 5, 'text', [], true, {}, { enabled: 'no' }, { kinds: 'x' }, { kinds: [] }, { kinds: { cellText: 'false' } }]) {
    assert(allOn(normalizeTextPrediction(bad)), `an unusable value means all on: ${JSON.stringify(bad)}`)
  }
  const partial = normalizeTextPrediction({ kinds: { entryName: false, tags: false, bogus: false } })
  assert(partial.enabled && !partial.kinds.entryName && !partial.kinds.tags && partial.kinds.proteinName && partial.kinds.cellText, 'a partial value keeps what is valid and defaults the rest (unknown keys ignored)')
  const master = normalizeTextPrediction({ enabled: false, kinds: { cellText: false } })
  assert(!master.enabled && !master.kinds.cellText && master.kinds.proteinName, 'the master flag and kind states are read independently')
  assert(JSON.stringify(normalizeTextPrediction(JSON.parse(JSON.stringify(master)))) === JSON.stringify(master), 'a normalised value round-trips through JSON unchanged')

  // the enabled-state rule: master AND kind
  const s = defaultTextPrediction()
  assert(PREDICTION_KINDS.every((k) => isKindEnabled(s, k)), 'all on: every kind predicts')
  s.kinds.channelTitle = false
  assert(!isKindEnabled(s, 'channelTitle') && isKindEnabled(s, 'proteinName'), 'a kind off: only that kind stops')
  s.enabled = false
  assert(PREDICTION_KINDS.every((k) => !isKindEnabled(s, k)), 'master off: nothing predicts')
  s.enabled = true
  assert(!isKindEnabled(s, 'channelTitle') && isKindEnabled(s, 'cellText'), 'master back on: the individual states are exactly as they were')
}

// Every field that predicts asks the ONE switch: the five SuggestInput kinds (via SuggestInput), the cell surfaces, the tag
// fields, and the corpus loader (so a kind that is off does not even fetch).
function sourceChecks(): void {
  const root = join(__dirname, '..', '..')
  const read = (rel: string): string => readFileSync(join(root, rel), 'utf8')
  assert(read('src/renderer/src/components/common/SuggestInput.tsx').includes('usePredictionEnabled(kind)'), 'SuggestInput (protein / entry / figure / set / channel) uses the switch')
  assert(read('src/renderer/src/components/figures/useCellTextSuggest.ts').includes("usePredictionEnabled('cellText')"), 'the cell surfaces use the switch')
  assert(read('src/renderer/src/components/common/TagInput.tsx').includes("usePredictionEnabled('tags')"), 'the tag fields use the switch')
  assert(read('src/renderer/src/state/suggestionCorpus.ts').includes('isPredictionEnabled(kind)'), 'the corpus loader refuses to fetch a kind that is off')
  // nothing reaches the suggestion IPC except through that loader
  const offenders: string[] = []
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name)
      if (statSync(full).isDirectory()) walk(full)
      else if (/\.(ts|tsx)$/.test(name) && /window\.api\.suggestions\./.test(readFileSync(full, 'utf8')) && !full.endsWith('suggestionCorpus.ts')) offenders.push(full)
    }
  }
  walk(join(root, 'src/renderer/src'))
  assert(offenders.length === 0, `only suggestionCorpus.ts calls the suggestion IPC: ${offenders.join(', ')}`)
  // tags: the lookup that feeds the dropdown is skipped when off
  const tagInput = read('src/renderer/src/components/common/TagInput.tsx')
  assert(/query === '' \|\| !predictionOn/.test(tagInput) && tagInput.includes('predictionOn && open'), 'TagInput neither fetches nor shows its dropdown when off')
}

async function fileChecks(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'bs-settings-'))
  app.setPath('userData', dir)
  const { readSettings, writeSettingsPartial, settingsPath } = await import('../src/main/settings/appSettings')
  try {
    const file = settingsPath()
    // missing file: defaults, all on
    assert(allOn((await readSettings()).textPrediction), 'a missing settings.json means all on')
    // a file from before this feature (no textPrediction)
    writeFileSync(file, JSON.stringify({ recentColors: ['#ff0000'] }))
    const old = await readSettings()
    assert(allOn(old.textPrediction) && old.recentColors[0] === '#ff0000', 'an old file without the field means all on, other fields intact')
    // BOM + partial
    writeFileSync(file, '﻿' + JSON.stringify({ textPrediction: { enabled: true, kinds: { cellText: false } } }))
    const bom = (await readSettings()).textPrediction
    assert(bom.enabled && !bom.kinds.cellText && bom.kinds.entryName, 'a BOM-prefixed file is read, partial values defaulted')
    // corrupt
    writeFileSync(file, '{ "textPrediction": { "enabled": fal')
    assert(allOn((await readSettings()).textPrediction), 'a corrupt file means all on (and never throws)')
    writeFileSync(file, 'not json at all')
    assert(allOn((await readSettings()).textPrediction), 'garbage means all on')
    // wrong types
    writeFileSync(file, JSON.stringify({ textPrediction: { enabled: 'yes', kinds: { proteinName: 0, tags: false } } }))
    const wrong = (await readSettings()).textPrediction
    assert(wrong.enabled && wrong.kinds.proteinName && !wrong.kinds.tags, 'non-boolean values default to on, valid ones are kept')
    // write through the existing partial-merge IPC path and read back (persistence across a restart)
    writeFileSync(file, JSON.stringify({ recentColors: ['#00ff00'] }))
    const next = defaultTextPrediction()
    next.enabled = false
    next.kinds.imageSetTitle = false
    await writeSettingsPartial({ textPrediction: next })
    const stored = JSON.parse(readFileSync(file, 'utf8')) as { textPrediction: unknown; recentColors: string[] }
    assert(stored.recentColors[0] === '#00ff00', 'writing the prediction settings leaves the other fields alone')
    const back = (await readSettings()).textPrediction
    assert(!back.enabled && !back.kinds.imageSetTitle && back.kinds.cellText, 'the choices persist (a fresh read returns them, master state and kind states separately)')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

void app.whenReady().then(async () => {
  pureChecks()
  sourceChecks()
  await fileChecks()
  console.log('verify-text-prediction-settings: all checks passed')
}).then(
  () => app.quit(),
  (error) => {
    console.error(error)
    app.exit(1)
  }
)
