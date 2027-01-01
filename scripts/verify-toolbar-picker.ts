// §8.3 toolbar layout (rev 197-199, AN-69) — pure checks for shared/toolbarPicker.ts. Plain node.
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-toolbar-picker.js
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  CLOSE_GRACE_MS,
  CROP_ENTRIES,
  CROP_FULL_IMAGE,
  DEFAULT_QUANT_ROLE,
  DEFAULT_QUANT_SHAPE,
  DIVIDER_HEIGHT,
  HOLD_OPEN_MS,
  HOVER_OPEN_MS,
  INITIAL_PICKER_MEMORY,
  LIST_PADDING,
  MODE_ANIMATION_MS,
  MW_ENTRIES,
  ROW_HEIGHT,
  RETRACT_BLEED,
  isLadderExitKey,
  RETRACT_MS,
  SETTLE_MS,
  SLIDE_MS,
  retractInset,
  settleOffset,
  VIEW_MARGIN,
  barLabel,
  barParts,
  chooseEntry,
  chooseShape,
  currentToolEntry,
  listPlacement,
  listRows,
  modeBarState,
  moveHighlight,
  nextToolOnQuantifyClick,
  quantEditedIndicator,
  quickClick,
  quickClickShape,
  rowOffsets,
  shouldCloseLadderWindow,
  showCropBarDot
} from '../src/shared/toolbarPicker'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

// --- fixed orders / labels / defaults -----------------------------------------------------------------------------
assert(CROP_ENTRIES.map((e) => e.label).join() === '2-Line Area,Band Select,Rectangle', 'Crop entries in the fixed order')
assert(MW_ENTRIES.map((e) => `${e.id}:${e.label}`).join() === 'mwLadder:Ladder,mwMark:Manual', 'MW marker: Ladder (mwLadder) then Manual (mwMark)')
assert(listRows('crop').map((r) => r.label).join() === '2-Line Area,Band Select,Rectangle,Full image' && listRows('crop')[3].kind === 'toggle' && listRows('crop')[3].dividerBefore, 'Crop list: three tools, a divider, then the Full image toggle')
assert(listRows('mw').length === 2 && listRows('quantShape').length === 3 && listRows('quantShape').every((r) => r.kind === 'entry'), 'MW and shape lists have no toggle')
assert(barLabel('crop', 'lineCrop') === 'Crop: Band Select' && barLabel('crop', 'twoLineRect') === 'Crop: 2-Line Area', 'Crop bar label')
assert(barLabel('mw', 'mwLadder') === 'MW marker: Ladder' && barLabel('mw', 'mwMark') === 'MW marker: Manual', 'MW marker bar label')
assert(barLabel('quantShape', 'lineCrop') === 'Region: Band Select' && barLabel('quantShape', null) === 'Region', 'Quantify picker is `Region`: `Region: Band Select`, plain `Region` with none')
assert(!barLabel('quantShape', 'lineCrop').includes('Shape'), 'the word Shape is gone')
{
  const crop = barParts('crop', 'lineCrop')
  assert(crop.prefix === 'Crop:' && crop.entry === 'Band Select', 'the bar is a static prefix plus the moving entry')
  assert(barParts('mw', 'mwLadder').prefix === 'MW marker:' && barParts('quantShape', null).entry === null, 'MW prefix; no region selected -> no entry')
}
assert(INITIAL_PICKER_MEMORY.quantShape === 'twoLineRect' && INITIAL_PICKER_MEMORY.crop === 'twoLineRect' && INITIAL_PICKER_MEMORY.mw === 'mwLadder', 'initial defaults: 2-Line Rect and Ladder')
console.log('labels, fixed orders, defaults')

// --- timing constants ------------------------------------------------------------------------------------------------
// Prompt 276 CHANGED THIS CHECK (MOT-1): the retraction is the --bs-dur-fast token, 120 ms (was 150)
assert(SLIDE_MS === 90 && RETRACT_MS === 120 && SETTLE_MS === RETRACT_MS && SLIDE_MS < RETRACT_MS, 'a quick 90 ms slide, a slower 120 ms retraction, removed when the retraction ends')
assert(HOVER_OPEN_MS === 400 && HOLD_OPEN_MS === 250 && CLOSE_GRACE_MS === 150 && MODE_ANIMATION_MS === 200, 'timing: hover 400, hold 250, grace 150, mode animation 200 ms')

// --- quick click ---------------------------------------------------------------------------------------------------------
assert(quickClick('lineCrop', null) === 'lineCrop', 'quick click activates the default tool')
assert(quickClick('lineCrop', 'rectangle') === 'lineCrop', 'quick click with ANOTHER tool active activates this group\'s default')
assert(quickClick('lineCrop', 'lineCrop') === null, 'quick click on the already-active default deselects it')
assert(quickClick('mwLadder', 'mwLadder') === null && quickClick('mwLadder', null) === 'mwLadder', 'same for MW marker')
console.log('quick click')

// --- choosing --------------------------------------------------------------------------------------------------------------
{
  const chosen = chooseEntry('crop', 'rectangle', INITIAL_PICKER_MEMORY)
  assert(chosen.memory.crop === 'rectangle' && chosen.activate === 'rectangle' && !chosen.toggleFullImage, 'choosing sets the default AND activates the tool')
  assert(chosen.memory.mw === 'mwLadder' && chosen.memory.quantShape === INITIAL_PICKER_MEMORY.quantShape, 'other groups are untouched')
  const mw = chooseEntry('mw', 'mwMark', chosen.memory)
  assert(mw.memory.mw === 'mwMark' && mw.activate === 'mwMark' && mw.memory.crop === 'rectangle', 'MW marker: Manual becomes the default and activates')
  // the default is the next quick-click target
  assert(quickClick(mw.memory.mw, null) === 'mwMark', 'the chosen entry is what a quick click activates next')
  // Ladder: choosing it again while it is the active tool switches it off (and closes its window)
  const ladderOff = chooseEntry('mw', 'mwLadder', INITIAL_PICKER_MEMORY, 'mwLadder')
  assert(ladderOff.deactivate && ladderOff.activate === null, 'choosing Ladder while it is active deactivates it')
  assert(!chooseEntry('mw', 'mwLadder', INITIAL_PICKER_MEMORY, null).deactivate && chooseEntry('mw', 'mwLadder', INITIAL_PICKER_MEMORY, null).activate === 'mwLadder', 'choosing Ladder otherwise activates it')
  assert(!chooseEntry('mw', 'mwMark', INITIAL_PICKER_MEMORY, 'mwMark').deactivate && !chooseEntry('crop', 'lineCrop', INITIAL_PICKER_MEMORY, 'lineCrop').deactivate, 'other tools keep the spec behaviour: choosing always activates')
  // Full image: a toggle that never changes the default or the tool
  const toggle = chooseEntry('crop', CROP_FULL_IMAGE.id, chosen.memory)
  assert(toggle.toggleFullImage && toggle.activate === null && toggle.memory === chosen.memory, 'Full image never changes the default and never activates a tool')
  assert(chooseEntry('mw', CROP_FULL_IMAGE.id, chosen.memory).toggleFullImage === false, 'the toggle exists only in the Crop group')
  assert(chooseEntry('crop', 'nonsense', chosen.memory).activate === null, 'an unknown entry does nothing')
  assert(currentToolEntry('crop', 'twoLineRect', 'rectangle') === 'rectangle' && currentToolEntry('crop', 'twoLineRect', 'mwMark') === 'twoLineRect' && currentToolEntry('mw', 'mwLadder', null) === 'mwLadder', 'the bar shows the active tool when it belongs to the group, else the default')
  console.log('choose')
}

// --- Quantify's shape is its own, independent of Crop --------------------------------------------------------------------
{
  const crop = chooseEntry('crop', 'lineCrop', INITIAL_PICKER_MEMORY)
  assert(crop.memory.quantShape === INITIAL_PICKER_MEMORY.quantShape, 'choosing a Crop entry does not move Quantify\'s shape')
  const shape = chooseShape('twoLineRect', 'rectangle', crop.memory)
  assert(shape.shape === 'twoLineRect' && shape.memory.quantShape === 'twoLineRect' && shape.memory.crop === 'lineCrop', 'choosing a Quantify shape does not move the Crop default')
  const cleared = chooseShape('twoLineRect', 'twoLineRect', shape.memory)
  assert(cleared.shape === null && cleared.memory.quantShape === 'twoLineRect', 'choosing the already-selected shape clears it (and remembers it)')
  assert(quickClickShape(null, 'twoLineRect') === 'twoLineRect' && quickClickShape('lineCrop', 'twoLineRect') === null, 'quick click clears a shape, or restores the last-used one')
  assert(chooseShape('bogus', 'rectangle', shape.memory).shape === 'rectangle', 'an unknown shape entry changes nothing')
  console.log('Quantify shape independent of Crop; clearable')
}

// --- Quantify role default / ladder window -----------------------------------------------------------------------
assert(DEFAULT_QUANT_ROLE === 'signal' && DEFAULT_QUANT_SHAPE === 'twoLineRect', 'a fresh Quantify session draws Signal regions, as 2-Line Areas (KB-2 amended)')
assert(shouldCloseLadderWindow('mwMark', 'mwLadder') && shouldCloseLadderWindow('mwMark', null), 'choosing Manual MW marker hides the ladder window')
assert(shouldCloseLadderWindow(null, 'mwLadder'), 'switching Ladder off hides its window')
assert(!shouldCloseLadderWindow('mwLadder', null) && !shouldCloseLadderWindow(null, 'lineCrop') && !shouldCloseLadderWindow('rectangle', 'mwLadder'), 'nothing else closes the window')

// --- Enter / Esc exit the ladder (rev 203) ---------------------------------------------------------------------------
assert(isLadderExitKey('Escape', 'mwLadder', false) && isLadderExitKey('Escape', 'mwLadder', true), 'Esc exits the ladder, even from a field in its window')
assert(isLadderExitKey('Enter', 'mwLadder', false), 'Enter exits the ladder')
assert(!isLadderExitKey('Enter', 'mwLadder', true), 'Enter inside an editable field only commits it; it does not exit')
assert(!isLadderExitKey('Enter', 'mwMark', false) && !isLadderExitKey('Escape', null, false) && !isLadderExitKey('ArrowUp', 'mwLadder', false), 'only the ladder tool, only Enter/Esc (Up/Down navigation untouched)')

// --- Quantify mode bar -------------------------------------------------------------------------------------------------------
{
  const off = modeBarState('lineCrop')
  assert(!off.quantMode && off.showCropPicker && off.showMwPicker && !off.showSubBar, 'Crop active: pickers shown, no sub-bar')
  const on = modeBarState('quantify')
  assert(on.quantMode && !on.showCropPicker && !on.showMwPicker && on.showSubBar, 'Quantify on: pickers collapse, sub-bar shows')
  assert(nextToolOnQuantifyClick(null) === 'quantify' && nextToolOnQuantifyClick('lineCrop') === 'quantify' && nextToolOnQuantifyClick('quantify') === null, 'the button toggles the mode (and replaces any other tool)')
  console.log('mode bar')
}

// --- "edited before" indicator ------------------------------------------------------------------------------------------------
{
  assert(!quantEditedIndicator(0, false).show && quantEditedIndicator(0, false).title === undefined, '0 regions: off, no hover text')
  assert(!quantEditedIndicator(-1, false).show && !quantEditedIndicator(Number.NaN, false).show, 'nonsense counts are off')
  const one = quantEditedIndicator(1, false)
  assert(one.show && one.title === 'This image has 1 quantification region', '1 region: on, singular text')
  const many = quantEditedIndicator(7, false)
  assert(many.show && many.title === 'This image has 7 quantification regions', '>=1 regions: on, count in the hover text')
  assert(!quantEditedIndicator(7, true).show, 'while Quantify is on the mode outline applies; no "has regions" dot (UI-22)')
  // the live rule: last region deleted -> off, first added -> on
  assert(quantEditedIndicator(2, false).show && !quantEditedIndicator(0, false).show && quantEditedIndicator(1, false).show, 'follows the count up and down')
  assert(showCropBarDot(true) && !showCropBarDot(false), 'the Crop bar dot follows Full image')
  console.log('edited-before indicator')
}

// --- list geometry -------------------------------------------------------------------------------------------------------------
{
  const rows = listRows('crop')
  const { tops, height } = rowOffsets(rows)
  assert(tops[0] === LIST_PADDING && tops[1] === LIST_PADDING + ROW_HEIGHT && tops[2] === LIST_PADDING + 2 * ROW_HEIGHT, 'rows are stacked from the padding')
  assert(tops[3] === LIST_PADDING + 3 * ROW_HEIGHT + DIVIDER_HEIGHT && height === tops[3] + ROW_HEIGHT + LIST_PADDING, 'the divider sits before Full image')
  const base = { listHeight: height, paneHeight: 600 }
  // current entry FIRST: nothing pokes up; the list hangs down from the bar
  const first = listPlacement({ ...base, barTop: 200, currentRowTop: tops[0] })
  assert(first.offsetFromBar === -tops[0] && !first.slid, 'current first: its row is exactly on the bar')
  // current in the MIDDLE: earlier entries poke up by exactly the rows above it
  const middle = listPlacement({ ...base, barTop: 200, currentRowTop: tops[1] })
  assert(middle.offsetFromBar === -tops[1] && 200 + middle.offsetFromBar + tops[1] === 200 && !middle.slid, 'current middle: one entry above, rows below')
  // current LAST radio entry (Rectangle): two entries above
  const last = listPlacement({ ...base, barTop: 200, currentRowTop: tops[2] })
  assert(last.offsetFromBar === -tops[2] && !last.slid, 'current last radio entry: two entries above the bar')
  // near the top of the pane: the WHOLE list slides down to fit (order unchanged), current may not line up
  const near = listPlacement({ ...base, barTop: 10, currentRowTop: tops[2] })
  assert(near.slid && 10 + near.offsetFromBar === VIEW_MARGIN, 'near the top: slid down so the list starts at the margin')
  assert(10 + near.offsetFromBar + tops[2] !== 10, 'the current entry no longer lines up with the bar when slid')
  assert(listRows('crop').map((r) => r.id).join() === rows.map((r) => r.id).join(), 'order unchanged when slid')
  // a bar low in a short pane: the list slides UP just enough
  const bottom = listPlacement({ listHeight: height, paneHeight: 160, barTop: 120, currentRowTop: tops[0] })
  assert(bottom.slid && 120 + bottom.offsetFromBar + height <= 160 - VIEW_MARGIN, 'a list that would overflow the bottom is pulled up')
  // MW list, current = Manual (last)
  const mw = rowOffsets(listRows('mw'))
  const mwLast = listPlacement({ barTop: 100, currentRowTop: mw.tops[1], listHeight: mw.height, paneHeight: 600 })
  assert(mwLast.offsetFromBar === -mw.tops[1] && !mwLast.slid, 'MW marker with Manual current: Ladder pokes up')
  assert(moveHighlight(4, 0, -1) === 0 && moveHighlight(4, 3, 1) === 3 && moveHighlight(4, 1, 1) === 2, 'keyboard Up/Down stay inside the list')
  // choosing a different entry: the whole list moves so the chosen row lands where the current row was
  const t = rowOffsets(listRows('crop')).tops
  assert(settleOffset(t[1], t[2]) === -ROW_HEIGHT && settleOffset(t[1], t[0]) === ROW_HEIGHT && settleOffset(t[1], t[1]) === 0, 'settle offset: up for a later entry, down for an earlier one, none for the current one')
  assert(t[2] + settleOffset(t[1], t[2]) === t[1], 'after the slide the chosen row is exactly on the current row (the bar)')
  // retraction: the unused rows fold into the chosen row, whichever row it is
  const all = rowOffsets(listRows('crop'))
  for (const index of [0, 1, 2]) {
    const inset = retractInset(all.tops, all.height, index)
    assert(inset.top === all.tops[index] && all.height - inset.top - inset.bottom === ROW_HEIGHT, `retracting onto row ${index} leaves exactly that one row visible`)
  }
  assert(RETRACT_BLEED > 0, 'the shadow is not clipped while retracting')
  console.log('list geometry')
}

// --- the stylesheet agrees with the geometry constants -------------------------------------------------------------------------
{
  const css = readFileSync(join(__dirname, '..', '..', 'src', 'renderer', 'src', 'components', 'canvas', 'CropToolbar.css'), 'utf8')
  assert(new RegExp(`\\.bs-tool-picker__row \\{[^}]*height: ${ROW_HEIGHT}px`).test(css), 'CSS row height matches ROW_HEIGHT')
  // Prompt 278 (BTN-1/BTN-3) CHANGED THIS CHECK: the bar buttons are the shared regular quiet `bs-btn` (28 px, styles/buttons.css); the component rule keeps only layout
  const btnCss = readFileSync(join(__dirname, '..', '..', 'src', 'renderer', 'src', 'styles', 'buttons.css'), 'utf8')
  const barTsx = readFileSync(join(__dirname, '..', '..', 'src', 'renderer', 'src', 'components', 'canvas', 'CropToolbar.tsx'), 'utf8')
  assert(new RegExp(`\\.bs-btn \\{[^}]*min-height: ${ROW_HEIGHT}px`).test(btnCss) && new RegExp(`\\.bs-tool-picker \\{[^}]*min-height: ${ROW_HEIGHT}px`).test(css) && /bs-btn bs-btn--quiet bs-crop-toolbar-btn/.test(barTsx) && !/bs-btn--sm[^'"`]*bs-crop-toolbar-btn|bs-crop-toolbar-btn[^'"`]*bs-btn--sm/.test(barTsx), 'the bar button is as tall as a row (the current row lines up with it)')
  assert(new RegExp(`\\.bs-tool-picker__list \\{[^}]*border: ${LIST_PADDING}px solid`).test(css) && /\.bs-tool-picker__list \{[^}]*padding: 0;/.test(css), 'CSS list is flush: a LIST_PADDING border and no padding')
  assert(DIVIDER_HEIGHT === 1 + 4 + 4 && /\.bs-tool-picker__divider \{[^}]*height: 1px[^}]*margin: (?:4px|var\(--bs-space-4\)) 0/.test(css), 'CSS divider is 1px + 4px margins = DIVIDER_HEIGHT')
  // Prompt 276 CHANGED THIS CHECK (MOT-1..MOT-3): timings are motion tokens; reduced motion is Settings > Motion's data-motion (Follow Windows maps prefers-reduced-motion onto it)
  assert(/:root\[data-motion='reduced'\] \.bs-toolbar-collapsible,/.test(css) && /transition: max-width var\(--bs-dur-max\) var\(--bs-ease-move\)/.test(css), '200 ms (--bs-dur-max) on the move curve, instant with reduced motion')
  assert(!/top:\s*(52|96)px/.test(css), 'no hard-coded top offsets in the toolbar stylesheet')
  const rule = (selector: string): string => new RegExp(`${selector.replace(/[.]/g, '\\.')}[^{]*\\{([^}]*)\\}`).exec(css)?.[1] ?? ''
  // the list is a free-floating overlay, not clipped by the canvas
  // Prompt 338 CHANGED THIS CHECK (AS-2): the retraction closes the list, so it follows the closing speed: 4/3 of --bs-dur-exit (120 ms at Standard)
  assert(/\.bs-tool-picker__list \{[^}]*transition: transform var\(--bs-dur-exit\) var\(--bs-ease-move\), clip-path calc\(var\(--bs-dur-exit\) \* 4 \/ 3\)/.test(css), 'CSS: 90 ms slide (--bs-dur-exit), 120 ms retraction (4/3 of it)')
  // soft blue for every toggled-on button; Quantify has its own, different colour
  // Prompt 278 (BTN-2) CHANGED THIS CHECK: a toggled-on tool button carries the shared `bs-btn--on` (accent-soft, styles/buttons.css) beside its `--active` marker
  assert(/--bs-tool-on-bg: (#dbeafe|var\(--bs-accent-soft\))/.test(css) && /bs-crop-toolbar-btn--active bs-btn--on/.test(barTsx) && /\.bs-btn--on,[^{]*\{[^}]*--bs-btn-bg: var\(--bs-accent-soft\)/.test(btnCss), 'toggled-on buttons use the soft blue')
  assert(!/\.bs-crop-toolbar-btn--active[^{]*\{[^}]*var\(--bs-primary\)/.test(css), 'the solid primary blue is no longer the indicator')
  const quantOn = rule('.bs-crop-toolbar-btn--quantify-on')
  assert(/--bs-quant-accent: var\(--bs-temporary\)/.test(css) && !/tool-on/.test(quantOn), 'Quantify uses its own (orange) colour, the shared --bs-temporary (Prompt 183), not the tool blue')
  assert(/box-shadow: inset 0 0 0 2px var\(--bs-quant-accent\)/.test(quantOn) && !/dashed|dotted/.test(quantOn) && /\.bs-btn\.bs-crop-toolbar-btn--quantify \{[^}]*border-radius: 999px/.test(css), 'Quantify mode = a continuous orange outline; the button is a pill in every state (UQ-1)')
  // UQ-2 (Prompt 313): an image with regions shows the same orange outline (no dot); still no dotted / dashed variant
  assert(!/--edited/.test(css) && !/dotted|dashed/.test(css) && !/quantify-dot/.test(css) && /\.bs-crop-toolbar-btn--quantify-regions \{[^}]*inset 0 0 0 2px var\(--bs-quant-accent\)/.test(css), 'no dotted/dashed variant; "has regions" is the orange outline')
  // the two-beat Quantify animation: an expanded part waits 200 ms for the other part to collapse
  // Prompt 338 CHANGED THESE TWO (AS-2): the 200 ms wait is never slowed (--bs-delay-fold) and folding away has the closing speed (--bs-dur-fold)
  assert(/--bs-delay-fold: 200ms/.test(readFileSync(join(__dirname, '..', '..', 'src', 'renderer', 'src', 'styles', 'tokens.css'), 'utf8')) && /\.bs-toolbar-collapsible \{[^}]*transition: max-width var\(--bs-dur-max\) var\(--bs-ease-move\) var\(--bs-delay-fold\)/.test(css), 'an expanding part starts after the other has collapsed (200 ms delay)')
  assert(/\.bs-toolbar-collapsible--collapsed \{[^}]*transition: max-width var\(--bs-dur-fold\) var\(--bs-ease-move\) 0s/.test(css), 'a collapsing part starts at once')
  assert(/\.bs-toolbar-divider \{[^}]*width: 1px/.test(css), 'thin vertical dividers between options')
  assert(/\.bs-tool-picker__prefix \{/.test(css) && !/\.bs-tool-picker__prefix[^{]*\{[^}]*cursor: pointer/.test(css), 'the prefix is plain text, not a button')
  // the Signal | Background switch: one sliding thumb, no divider between the options
  assert(/\.bs-switch\[data-value='background'\] \.bs-switch__thumb \{[^}]*translateX\(100%\)/.test(css) && /\.bs-switch__thumb \{[^}]*transition: transform var\(--bs-dur-base\) var\(--bs-ease-move\)/.test(css), 'the switch thumb slides to the chosen side')
  assert(/\.bs-tool-picker__prefix \{[^}]*font-weight: 700/.test(css), 'the Crop: / MW marker: prefix is bold')
  // Prompt 171: both on the spacing scale now (5px -> the 4px token); what matters is that they are the same
  const entryPad = /\.bs-tool-picker__entry \{[^}]*padding: (0 [^;]+);/.exec(css)?.[1]
  const rowPad = /\.bs-tool-picker__row \{[^}]*padding: (0 [^;]+);/.exec(css)?.[1]
  assert(entryPad !== undefined && entryPad === rowPad, 'the bar entry has exactly the list row padding')
  assert(/\.bs-tool-picker__sizer \{[^}]*visibility: hidden/.test(css), 'the sizer copies are not seen')
  const toolbarSource = readFileSync(join(__dirname, '..', '..', 'src', 'renderer', 'src', 'components', 'canvas', 'CropToolbar.tsx'), 'utf8')
  // (the className became a template string in §8.9.15 so the switch can be greyed out: match either form)
  const switchSource = /className=(?:"bs-switch"|\{`bs-switch)[\s\S]*?<\/div>/.exec(toolbarSource)?.[0] ?? ''
  assert(switchSource.includes('Signal') && switchSource.includes('Background') && !switchSource.includes('divider'), 'no divider between Signal and Background')
  const pickerSource = readFileSync(join(__dirname, '..', '..', 'src', 'renderer', 'src', 'components', 'canvas', 'ToolPicker.tsx'), 'utf8')
  // Prompt 347 CHANGED THIS (R-4): with the triangle the entry is as wide as its word; a room with the rows (the row's padding) keeps the picker's and the list's width
  const roomPad = /\.bs-tool-picker__room \{[^}]*padding: (0 [^;]+);/.exec(css)?.[1]
  assert(roomPad === rowPad && /ref=\{roomRef\} className="bs-tool-picker__room"[^>]*>\s*\{sizers\}/.test(pickerSource) && /roomRef\.current\?\.getBoundingClientRect\(\)/.test(pickerSource), 'the room is sized to the widest list row and the open list takes its width from it')
  assert(/\.bs-tool-picker__line \{[^}]*width: 0/.test(css), 'the word and the triangle add no width: the bar keeps its width when the choice changes')
  const segment = /className=\{`bs-tool-picker\$\{[\s\S]*?<span className="bs-tool-picker__prefix">/.exec(pickerSource)?.[0] ?? ''
  assert(segment.includes('onPointerDown') && segment.includes('onClick'), 'the pointer handlers are on the whole segment, so the prefix is part of the hit box')
  // constant dimensions: nothing changes size when an option is switched or marked
  assert(!/font-weight/.test(rule('.bs-switch__option[aria-checked=\'true\']')), 'switching Signal/Background changes no text weight (no shift)')
  assert(!/font-weight/.test(rule('.bs-tool-picker__row--checked')), 'the current list row is marked without changing its width')
  // hover: only the entry (word area) is shaded, like a list row; the prefix and padding are not
  assert(!/\.bs-tool-picker:hover/.test(css) && /\.bs-tool-picker__entry:hover \{[^}]*var\(--bs-row-hover\)/.test(css), 'hover shades only the entry, as a list row')
  const wrapperHandlers = /className=\{`bs-tool-picker\$\{[\s\S]*?<span className="bs-tool-picker__prefix">/.exec(pickerSource)?.[0] ?? ''
  const entryHandlers = /ref=\{barRef\}[\s\S]*?onKeyDown/.exec(pickerSource)?.[0] ?? ''
  assert(!wrapperHandlers.includes('HOVER_OPEN_MS') && entryHandlers.includes('HOVER_OPEN_MS'), 'hovering the prefix or the padding never opens the list; only the entry does')
  assert(/Full image is on/.test(pickerSource) && !/Crop full image/.test(pickerSource), 'the toggle is just `Full image`')
  // a list click must not bubble to the bar (it would count as a second quick-click and switch the tool off)
  const listSource = /className=\{`bs-tool-picker__list[\s\S]*?onPointerMove=\{\(event\) => event\.stopPropagation\(\)\}/.exec(pickerSource)?.[0] ?? ''
  assert(listSource.includes('onClick={(event) => event.stopPropagation()}') && listSource.includes('onPointerDown={(event) => event.stopPropagation()}'), 'list clicks and presses never reach the bar')
  assert(/\.bs-crop-toolbar \{[^}]*border-radius: 999px/.test(css), 'the bar is a full pill, like the magnification control')
  assert(/\.bs-crop-toolbar-btn--quantify \{[^}]*padding: var\(--bs-space-4\) var\(--bs-space-16\)/.test(css) && /\.bs-toolbar-subbar \{[^}]*gap: var\(--bs-space-4\)/.test(css), 'Quantify has roomy padding (4 / 16); the sub-bar spaces (gap 6px -> the 4px token, Prompt 171) the Region picker, Use as control and the dividers (gap)')
  console.log('stylesheet consistent with the geometry')
}

console.log('verify-toolbar-picker: all checks passed')
