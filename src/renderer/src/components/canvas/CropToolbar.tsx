import { useEffect, useState } from 'react'
import type { ActiveTool, AnnotationTool } from '../../../../shared/annotationTypes'
import type { QuantRole } from '../../../../shared/quantificationTypes'
import {
  barParts,
  chooseEntry,
  chooseShape,
  currentToolEntry,
  DEFAULT_QUANT_ROLE,
  DEFAULT_QUANT_SHAPE,
  listRows,
  modeBarState,
  nextToolOnQuantifyClick,
  QUANT_SWITCH_MULTI_REASON,
  quantEditedIndicator,
  quickClick,
  quickClickShape,
  regionBarEntry,
  showCropBarDot
} from '../../../../shared/toolbarPicker'
import { getPickerMemory, setPickerMemory, subscribePickerMemory } from '../../state/toolPickerMemory'
import { noteTutorialToolChosen } from '../../state/tutorial'
import { useViewOnly, VIEW_ONLY_TIP } from '../../state/viewOnly'
import ToolPicker from './ToolPicker'
import './CropToolbar.css'

interface CropToolbarProps {
  activeTool: ActiveTool | null
  onSelectTool: (tool: ActiveTool | null) => void
  // §8.9.6: the Signal/Background toggle and Quantify's OWN shape (independent of the Crop group) —
  // both live in the Quantify sub-bar.
  quantDrawRole: QuantRole
  onSetQuantDrawRole: (role: QuantRole) => void
  // §8.9.15: greyed out (with a tooltip) while several regions are selected.
  quantDrawRoleDisabled?: boolean
  quantDrawTool: AnnotationTool | null
  onSetQuantDrawTool: (tool: AnnotationTool | null) => void
  // §8.3 `Crop full image` — a toggle entry of the Crop list (ImageCanvas owns its behaviour).
  fullImageOn: boolean
  fullImageDisabled: boolean
  onToggleFullImage: () => void
  // §8.3 rev 199 — stored quantification regions on the OPEN image (drives the dotted outline).
  quantRegionCount: number
  // §8.9.13 — null hides the `Use as control` toggle (combined view, non-set image).
  useAsControl: { on: boolean; label: string; onToggle: () => void } | null
}

// §8.3 "Toolbar layout" (rev 197–199): ONE floating row — two pop-up pickers (Crop, MW marker) and the
// Quantify mode toggle with an animated sub-bar (Signal | Background + a shape picker). Presentation only:
// every decision is in shared/toolbarPicker.ts. The row is a wrapping flex row positioned by its parent
// (ImageCanvas's overlay row), so no hard-coded offsets exist here.
function CropToolbar({
  activeTool,
  onSelectTool,
  quantDrawRole,
  onSetQuantDrawRole,
  quantDrawRoleDisabled = false,
  quantDrawTool,
  onSetQuantDrawTool,
  fullImageOn,
  fullImageDisabled,
  onToggleFullImage,
  quantRegionCount,
  useAsControl
}: CropToolbarProps): JSX.Element {
  // Session-only memory of each picker's last-used entry (module state, so it survives switching images).
  const [memory, setMemory] = useState(getPickerMemory)
  const remember = (next: typeof memory): void => {
    setPickerMemory(next)
    setMemory(next)
  }
  // Prompt 218 (TU-49): the tutorial sets the remembered shape from outside (the Drawing tour's steps): the bar follows
  useEffect(() => subscribePickerMemory(() => setMemory(getPickerMemory())), [])

  const mode = modeBarState(activeTool)
  const indicator = quantEditedIndicator(quantRegionCount, mode.quantMode)
  // Prompt 183 (RP-19, user 2026-12-08): in a review package the "has regions" cue is the shared orange outline, not the dot (no fill when explored: the pill says so)
  const viewOnly = useViewOnly()
  // UQ-2 (Prompt 313): an image with regions shows the orange outline (no dot), in the app and in a review package alike
  const regionsOutline = (indicator.show || (viewOnly && quantRegionCount >= 1)) && !mode.quantMode

  const cropCurrent = currentToolEntry('crop', memory.crop, activeTool)
  const mwCurrent = currentToolEntry('mw', memory.mw, activeTool)

  const choose = (group: 'crop' | 'mw', id: string): void => {
    const result = chooseEntry(group, id, memory, activeTool)
    remember(result.memory)
    if (group === 'crop' && result.activate !== null) noteTutorialToolChosen() // Prompt 218 (TU-49): a shape CHOSEN from the list (the drawing tour's first step)
    if (result.activate !== null) onSelectTool(result.activate)
    else if (result.deactivate) onSelectTool(null) // Ladder chosen again: off (and its window closes)
  }

  const collapsible = (visible: boolean): string => `bs-toolbar-collapsible${visible ? '' : ' bs-toolbar-collapsible--collapsed'}`
  const divider = <span className="bs-toolbar-divider" aria-hidden="true" />
  const cropParts = barParts('crop', cropCurrent)
  const mwParts = barParts('mw', mwCurrent)
  // 8.9.14: with no region tool armed the Region button keeps showing the last used option (never `None`), un-armed; the memory
  // follows whichever shape is armed, however it got armed.
  useEffect(() => {
    if (quantDrawTool !== null && quantDrawTool !== memory.quantShape) {
      const next = { ...memory, quantShape: quantDrawTool }
      setPickerMemory(next)
      setMemory(next)
    }
  }, [quantDrawTool, memory])
  const regionShown = regionBarEntry(quantDrawTool, memory.quantShape)
  const regionParts = barParts('quantShape', regionShown)

  return (
    <div className="bs-crop-toolbar" role="toolbar" aria-label="Canvas tools">
      <div className={collapsible(mode.showCropPicker)} aria-hidden={!mode.showCropPicker} data-tutorial="crop-tool">
        <ToolPicker
          group="crop"
          prefix={cropParts.prefix}
          entry={cropParts.entry}
          currentId={cropCurrent}
          barActive={activeTool === cropCurrent}
          dot={showCropBarDot(fullImageOn)}
          arrow
          rows={listRows('crop')}
          toggleChecked={fullImageOn}
          toggleDisabled={fullImageDisabled}
          onQuickClick={() => onSelectTool(quickClick(cropCurrent as ActiveTool, activeTool))}
          onChoose={(id) => choose('crop', id)}
          onToggle={onToggleFullImage}
          disabled={viewOnly}
          disabledTitle={VIEW_ONLY_TIP}
        />
        {divider}
      </div>
      <div className={collapsible(mode.showMwPicker)} aria-hidden={!mode.showMwPicker} data-tutorial="mw-marker">
        <ToolPicker
          group="mw"
          prefix={mwParts.prefix}
          entry={mwParts.entry}
          currentId={mwCurrent}
          barActive={activeTool === mwCurrent}
          arrow
          rows={listRows('mw')}
          onQuickClick={() => onSelectTool(quickClick(mwCurrent, activeTool))}
          onChoose={(id) => choose('mw', id)}
          disabled={viewOnly}
          disabledTitle={VIEW_ONLY_TIP}
        />
        {divider}
      </div>
      {/* Quantify is a plain MODE TOGGLE, not a picker. It slides to the start of the bar when the Crop and
          MW marker pickers collapse. UI-22 (Prompt 172): a small dot on the button (not the orange outline) marks an image that already has
          quantification regions, so Crop is not outshone; the outline is Quantify mode's alone. */}
      <button
        type="button"
        data-tutorial="quantify"
        className={['bs-btn bs-btn--quiet', 
          'bs-crop-toolbar-btn',
          'bs-crop-toolbar-btn--quantify',
          // the continuous orange outline: Quantify mode only
          mode.quantMode ? 'bs-crop-toolbar-btn--quantify-on' : '',
          regionsOutline ? 'bs-crop-toolbar-btn--quantify-regions' : ''
        ].filter(Boolean).join(' ')}
        aria-pressed={mode.quantMode}
        title={indicator.title ? `${indicator.title}. Quantify (Alt+1)` : 'Quantify (Alt+1)'}
        onClick={() => {
          // A fresh Quantify session draws Signal regions, as Rectangles, by default.
          if (!mode.quantMode) {
            onSetQuantDrawRole(DEFAULT_QUANT_ROLE)
            onSetQuantDrawTool(DEFAULT_QUANT_SHAPE)
          }
          onSelectTool(nextToolOnQuantifyClick(activeTool))
        }}
      >
        Quantify
      </button>
      <div className={`${collapsible(mode.showSubBar)} bs-toolbar-subbar`} aria-hidden={!mode.showSubBar}>
        {divider}
        {/* Signal | Background as a two-way switch: the highlight slides to the chosen side (either/or). */}
        <div
          data-tutorial="quant-role"
          className={`bs-switch${quantDrawRoleDisabled ? ' bs-switch--disabled' : ''}`}
          role="radiogroup"
          aria-label="Region type"
          aria-disabled={quantDrawRoleDisabled}
          data-value={quantDrawRole}
          title={quantDrawRoleDisabled ? QUANT_SWITCH_MULTI_REASON : undefined}
        >
          <span className="bs-switch__thumb" aria-hidden="true" />
          <button type="button" role="radio" aria-checked={quantDrawRole === 'signal'} className="bs-btn-bare bs-switch__option" disabled={quantDrawRoleDisabled} onClick={() => onSetQuantDrawRole('signal')}>
            Signal
          </button>
          <button type="button" role="radio" aria-checked={quantDrawRole === 'background'} className="bs-btn-bare bs-switch__option" disabled={quantDrawRoleDisabled} onClick={() => onSetQuantDrawRole('background')}>
            Background
          </button>
        </div>
        {divider}
        {/* Prompt 212 (TU-37): the Region picker's own tutorial zone (the quantification tour picks Rectangle from its list) */}
        <div className="bs-toolbar-quant-region" data-tutorial="quant-region">
        <ToolPicker
          group="quantShape"
          prefix={regionParts.prefix}
          entry={regionParts.entry}
          currentId={regionShown}
          barActive={quantDrawTool !== null}
          arrow
          title="Alt+2: copy the selected region to the next lane"
          rows={listRows('quantShape')}
          onQuickClick={() => onSetQuantDrawTool(quickClickShape(quantDrawTool, memory.quantShape))}
          onChoose={(id) => {
            const result = chooseShape(id, quantDrawTool, memory)
            remember(result.memory)
            onSetQuantDrawTool(result.shape)
          }}
        />
        </div>
        {/* §8.9.13 — `Use as control`: only in a single-layer view of a set member (the layer is implied); the same
            toggle as the Inspector's `Loading control` checkbox, sharing its handler and its data. */}
        {useAsControl && (
          <>
            {divider}
            <button
              type="button"
              className={`bs-btn bs-btn--quiet bs-crop-toolbar-btn bs-crop-toolbar-btn--pill${useAsControl.on ? ' bs-crop-toolbar-btn--active bs-btn--on' : ''}`}
              aria-pressed={useAsControl.on}
              title={viewOnly ? VIEW_ONLY_TIP : `Use ${useAsControl.label} as the set's loading control: every other channel is divided by its Background Subtracted Value.`}
              disabled={viewOnly}
              aria-disabled={viewOnly || undefined}
              onClick={useAsControl.onToggle}
            >
              Use as control
            </button>
          </>
        )}
      </div>
    </div>
  )
}

export default CropToolbar
