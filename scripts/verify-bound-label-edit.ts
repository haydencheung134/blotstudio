// Prompt 103 (§10.0.8 rev 218) — pure checks: which cells get "Edit MW markers" / "Edit protein name", the intent's expiry / drop
// rules, what applying it does (and does not do in Quantify mode), and the source wiring. Plain node.
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-bound-label-edit.js
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  EDIT_MW_MARKERS_LABEL,
  EDIT_PROTEIN_NAME_LABEL,
  NAVIGATE_REQUEST_TTL_MS,
  boundLabelEditItem,
  intentEffect,
  isExpired,
  selectionKey,
  userChangedSelection
} from '../src/shared/navigateIntent'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

const bound = (extra: Record<string, unknown>): { content_type: string; text_value: string } => ({
  content_type: 'text',
  text_value: JSON.stringify({ annotationId: 'crop-1', valueType: 'bandAnnotation', version: 2, ...extra })
})

// --- the exact item names ---
assert(EDIT_MW_MARKERS_LABEL === 'Edit MW markers' && EDIT_PROTEIN_NAME_LABEL === 'Edit protein name', 'the item names are exact')

// --- menu-item selection by cell kind ---
{
  const ladderRight = boundLabelEditItem(bound({ sideRelativeToImage: 'right', markSide: 'right', labelSide: 'right' }))
  assert(ladderRight?.label === 'Edit MW markers' && ladderRight.then === 'editMwMarkers' && ladderRight.annotationId === 'crop-1', 'an MW-ladder cell (right) -> Edit MW markers')
  const ladderLeftMarks = boundLabelEditItem(bound({ sideRelativeToImage: 'right', markSide: 'left', labelSide: 'left' }))
  assert(ladderLeftMarks?.then === 'editMwMarkers', 'an MW-ladder cell reading the crop\'s left edge is still Edit MW markers')
  const ladderBare = boundLabelEditItem(bound({ sideRelativeToImage: 'right' }))
  assert(ladderBare?.then === 'editMwMarkers', 'an older ladder cell (no markSide / labelSide) is too')

  const nameAuto = boundLabelEditItem(bound({ sideRelativeToImage: 'left', nameSource: 'protein' }))
  assert(nameAuto?.label === 'Edit protein name' && nameAuto.then === 'editProteinName' && nameAuto.annotationId === 'crop-1', 'an auto-inserted protein-name cell (nameSource protein) -> Edit protein name')
  const nameManual = boundLabelEditItem(bound({ sideRelativeToImage: 'left' }))
  assert(nameManual?.then === 'editProteinName', 'a manual protein-name cell (no nameSource) -> Edit protein name')

  assert(boundLabelEditItem({ content_type: 'crop', text_value: null }) === null, 'a crop cell gets none (it has Go to source image)')
  assert(boundLabelEditItem({ content_type: 'crop', text_value: bound({ sideRelativeToImage: 'left' }).text_value }) === null, 'a crop cell never gets one, whatever its text')
  assert(boundLabelEditItem({ content_type: 'text', text_value: 'Rep1' }) === null, 'a plain text cell gets none')
  assert(boundLabelEditItem({ content_type: 'text', text_value: '{"hello":1}' }) === null, 'JSON that is not a bound annotation gets none')
  assert(boundLabelEditItem({ content_type: 'text', text_value: '{broken' }) === null, 'malformed JSON gets none')
  assert(boundLabelEditItem({ content_type: 'empty', text_value: null }) === null, 'an empty cell gets none')
  assert(boundLabelEditItem({ content_type: 'text', text_value: null }) === null, 'a text cell with no value gets none')
  assert(boundLabelEditItem({ content_type: 'text', text_value: JSON.stringify({ annotationId: 'c', valueType: 'bandAnnotation', version: 1, sideRelativeToImage: 'left' }) }) === null, 'an unknown version gets none')
  assert(boundLabelEditItem({ content_type: 'text', text_value: JSON.stringify({ annotationId: 'c', valueType: 'other', version: 2, sideRelativeToImage: 'left' }) }) === null, 'another value type gets none')
}

// --- expiry: 5 s, the same as the crop selection ---
assert(NAVIGATE_REQUEST_TTL_MS === 5000, 'the intent expires after 5 s, like the crop selection')
assert(!isExpired(1000, 1000) && !isExpired(1000, 6000) && isExpired(1000, 6001), 'expired strictly after 5 s')

// --- drop when the user changes the selection first ---
{
  const baseline = selectionKey(['x'])
  assert(!userChangedSelection(baseline, baseline, 'crop-1'), 'the selection the request started from is not a change')
  assert(!userChangedSelection(baseline, '', 'crop-1'), 'an empty selection (opening the image clears it) is not a user choice')
  assert(!userChangedSelection(baseline, selectionKey(['crop-1']), 'crop-1'), 'the target crop itself is not a change')
  assert(userChangedSelection(baseline, selectionKey(['y']), 'crop-1'), 'selecting another crop drops the intent')
  assert(userChangedSelection(baseline, selectionKey(['crop-1', 'y']), 'crop-1'), 'adding a second crop drops it too')
  assert(userChangedSelection('', selectionKey(['y']), 'crop-1'), 'with nothing selected at the start, any choice drops it')
  assert(selectionKey(['b', 'a']) === selectionKey(['a', 'b']), 'selection keys are order-independent')
}

// --- what applying does ---
{
  const ladder = intentEffect('editMwMarkers', null, 'mwLadder')
  assert(ladder.tool === 'mwLadder' && ladder.openLadderPanel && !ladder.focusProteinName, 'Edit MW markers with the Ladder entry: Ladder mode and its window')
  const manual = intentEffect('editMwMarkers', 'rectangle', 'mwMark')
  assert(manual.tool === 'mwMark' && !manual.openLadderPanel, 'with the Manual entry: Manual mode, no ladder window (replaces whichever crop tool was active)')
  const name = intentEffect('editProteinName', null, 'mwLadder')
  assert(name.tool === null && !name.openLadderPanel && name.focusProteinName, 'Edit protein name: focus the Protein name field, no tool change')
  const plain = intentEffect(undefined, null, 'mwLadder')
  assert(plain.tool === null && !plain.openLadderPanel && !plain.focusProteinName, 'a plain Go to source image applies nothing')
  for (const then of ['editMwMarkers', 'editProteinName'] as const) {
    const inQuant = intentEffect(then, 'quantify', 'mwLadder')
    assert(inQuant.tool === null && !inQuant.openLadderPanel && !inQuant.focusProteinName, `inside Quantify mode ${then} does nothing (MW mode is never entered there)`)
  }
}

// --- source wiring ---
{
  const root = join(__dirname, '..', '..')
  const read = (p: string): string => readFileSync(join(root, p), 'utf8')
  const nav = read('src/renderer/src/state/navigateToImage.ts')
  assert(nav.includes('requestNavigateToImage(then ? { imageId, annotationId, then } : { imageId, annotationId, goTo: true })'), 'a plain Go to source image sends the request it always did, plus the goTo flag (no `then` key; Prompt 206 TU-22)')
  assert(nav.includes("return { label: GO_TO_SOURCE_LABEL, inPackage: true, onClick: () => void goToSourceImage(annotationId) }"), 'goToSourceImageMenuItem is unchanged apart from being marked as working in a review package (Prompt 184, RP-20)')
  assert(nav.includes('locateSourceImage(annotationId)') && nav.includes('SOURCE_IMAGE_GONE_MESSAGE'), 'the same locate + trashed/missing toast path is reused')
  const grid = read('src/renderer/src/components/figures/FigureGridCanvas.tsx')
  assert(grid.includes('boundLabelEditMenuItem(clickedCell)') && grid.includes('goToSourceImageMenuItem(clickedCell.crop_annotation_id)'), 'the figure cell menu has both helpers')
  assert(!read('src/renderer/src/components/figures/CropBrowser.tsx').includes('boundLabelEditMenuItem'), 'nothing is added to the crop browser menu')
  const hook = read('src/renderer/src/components/canvas/useAnnotations.ts')
  assert(hook.includes('intentEffect(') && hook.includes('userChangedSelection(') && hook.includes('NAVIGATE_REQUEST_TTL_MS'), 'the annotations hook applies the intent with the shared rules')
  const card = read('src/renderer/src/components/canvas/CropCard.tsx')
  assert(card.includes('proteinInputRef') && card.includes('input.select()') && card.includes('acknowledgeProteinFocus'), 'the Crop card focuses and selects the Protein name field')
  assert(!/keydown|shortcut/i.test(read('src/shared/navigateIntent.ts')), 'no keyboard shortcut')
}
console.log('verify-bound-label-edit: all checks passed')
