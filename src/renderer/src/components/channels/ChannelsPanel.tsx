import SuggestInput from '../common/SuggestInput'
import { Fragment, useId, useState, type ReactNode } from 'react'
import { useFileMaxSaturation } from '../adjustments/useFileMaxSaturation'
import { useDetectorClipping } from '../adjustments/useDetectorClipping'
import { isHeatmapTint, solidChannelColor } from '../../../../shared/channelColors'
import { tintPair } from '../../../../shared/channelBlend'
import TintPicker from './TintPicker'
import { useDisplayLocks } from '../locks/useImageLocks'
import { type ImageRow } from '../../../../shared/imageTypes'
import type { ChannelComposite } from './useChannelComposite'
import DisplayControls from '../adjustments/DisplayControls'
import { exploredSummary, formatOfRow } from '../adjustments/AdjustmentsPanel'
import { useImagesStats } from '../adjustments/useImagesStats'
import type { HistogramOverlay } from '../adjustments/DisplayHistogram'
import { clampGamma, resetWindow, type DisplayParams } from '../../../../shared/displayModel'
import { formatChannelLabel } from './channelLabel'
import OrientationControls from '../orientation/OrientationControls'
import { compositePolarity } from '../../../../shared/channelBlend'
import { tintInvertedOf } from '../../state/tintPolarity'
import { useExploreQuantVersion } from '../../state/exploreQuant'
import { chipLabel, isAll, mixedFields, patchFromPartial, resolveTargets } from '../../../../shared/channelTarget'
import './ChannelsPanel.css'
import { useViewOnly, VIEW_ONLY_TIP } from '../../state/viewOnly'
import { noteTutorialChannelChosen, noteTutorialChannelHidden } from '../../state/tutorial'
import { MIXED_SIZES_LINE, setHasMixedSizes } from '../../../../shared/imageSetSizes'
import DelayedLoading from '../common/DelayedLoading' // MOT-8 (Prompt 280): `Loading…` only after 300 ms

interface ChannelsPanelProps {
  composite: ChannelComposite
  // §8.6B.6: the session-only clipping overlay (user request 2026-12-05: offered for sets too; the overlay checks every visible channel)
  showClipping: boolean
  onShowClipping: (on: boolean) => void
  cropContent: ReactNode
  // §8.4.4 — the MW-marker section (null unless a mark is selected), directly above the Crop section.
  mwMarkerContent?: ReactNode
  cropToolActive: boolean
  showCropSection: boolean
}

function Section({ title, children, initiallyOpen = true }: { title: string; children: ReactNode; initiallyOpen?: boolean }): JSX.Element {
  const [open, setOpen] = useState(initiallyOpen)
  return (
    <section className="bs-set-inspector-section">
      <button type="button" className="bs-btn-bare bs-set-inspector-section__heading" onClick={() => setOpen((current) => !current)} aria-expanded={open}>
        <span aria-hidden="true">{open ? '▾' : '▸'}</span> {title}
      </button>
      {open && <div className="bs-set-inspector-section__content">{children}</div>}
    </section>
  )
}

function ChannelVisibilityIcon({ visible }: { visible: boolean }): JSX.Element {
  const maskId = `channel-eye-slash-${useId()}`
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="none">
      {!visible && (
        <mask id={maskId}>
          <rect width="16" height="16" fill="#fff" />
          <path d="m2 2 12 12" stroke="#000" strokeWidth="2.4" strokeLinecap="round" />
        </mask>
      )}
      <path d="M1.5 8s2.3-4 6.5-4 6.5 4 6.5 4-2.3 4-6.5 4S1.5 8 1.5 8Z" stroke="currentColor" strokeWidth="1.4" mask={visible ? undefined : `url(#${maskId})`} />
      <circle cx="8" cy="8" r="2" fill="currentColor" mask={visible ? undefined : `url(#${maskId})`} />
      {!visible && <path d="m2 2 12 12" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />}
    </svg>
  )
}

// §8.7 rev-158: selection is transient; only title/tint/order/adjustment edits persist.
function ChannelsPanel({ composite, showClipping, onShowClipping, cropContent, mwMarkerContent, cropToolActive, showCropSection }: ChannelsPanelProps): JSX.Element {
  const viewOnly = useViewOnly() // Prompt 167 follow-up: channel order and titles are the author's in a review package
  const {
    loading,
    members,
    enabledIds,
    toggleEnabled,
    selectedChannelIds,
    selectChannel,
    selectAllChannels,
    reorderChannels,
    updateTitle,
    updateColor,
    setOriginal,
    setChannelAdjustment,
    beginChannelGesture,
    endChannelGesture
  } = composite
  const [editingTitleId, setEditingTitleId] = useState<string | null>(null)
  const [titleDraft, setTitleDraft] = useState('')
  const [draggingId, setDraggingId] = useState<string | null>(null)
  const [dropIndex, setDropIndex] = useState<number | null>(null)
  useExploreQuantVersion() // UI-27: an explored Bands value re-renders the swatches, the DP-29 ink and the polarity notice
  // CH-1 (Prompt 143): the target is ONE explicit state - the selected channels, or `All` (none selected). Only the `Editing:` chips and the channel cards change it; a click
  // inside the panel, a drag, a menu or Escape never does. The panel shows the LEAD target's numbers (with a `mixed` marker where the targets differ).
  const adjustmentMembers = resolveTargets(selectedChannelIds, members)
  const adjustmentMember = adjustmentMembers[0] ?? null
  const editingAll = isAll(selectedChannelIds, members)
  // K-7 (Prompt 285): the lead target's pixels at the file's maximum value (no stated value), from its decoded picture already loaded for the composite
  const memberFileMax = useFileMaxSaturation(adjustmentMember, adjustmentMember ? composite.memberNatives[adjustmentMember.id] : null)
  const memberDetector = useDetectorClipping(adjustmentMember) // Prompt 301 (DC-1 / DC-4): the lead target's full-resolution count, line and Clipping dot
  const mixed = mixedFields(adjustmentMembers)
  // Prompt 144: the visible channels disagree on Invert -> the combined image is shown without inversion (say so)
  const polarityMixed = compositePolarity(members.filter((member) => member.channel_slot !== null && enabledIds.has(member.id)).map((member) => ({ inverted: tintInvertedOf(member, member.inverted === 1) }))) === 'mixed'

  function commitTitle(member: ImageRow, title: string): void {
    setEditingTitleId(null)
    updateTitle(member.id, title)
  }

  function moveDraggedTo(insertionIndex: number): void {
    if (!draggingId) return
    const ordered = members.map((member) => member.id)
    const from = ordered.indexOf(draggingId)
    if (from < 0) return
    ordered.splice(from, 1)
    ordered.splice(insertionIndex > from ? insertionIndex - 1 : insertionIndex, 0, draggingId)
    reorderChannels(ordered)
    setDraggingId(null)
    setDropIndex(null)
  }

  // §8.6B / R9 (Prompt 133): the SAME Min / Max / Gamma / Invert / Auto / Reset component as a lone image, fed by the lead target channel's own statistics. CH-2: an edit writes
  // ONLY the field(s) that changed, to every targeted channel; the other fields keep each channel's own values.
  // DP-28 / DP-29 (Prompt 157): the statistics of EVERY targeted channel, kept on screen until the next target's have all arrived (no collapse, no flash). While they are not `fresh`
  // the panel draws the previous ones and refuses edits; Reset and the field ranges only ever use fresh numbers.
  const targetIds = adjustmentMembers.map((member) => member.id)
  const { shown, fresh } = useImagesStats(targetIds)
  const shownLead = shown?.stats[0] ?? null
  const memberStats = fresh ? shownLead : null
  // an image whose stored window is not set yet (display_min NULL) shows its data range; while stale that is the previous lead's (shown only - edits are refused)
  const fallbackStats = memberStats ?? shownLead
  const memberDisplay: DisplayParams | null =
    adjustmentMember && (adjustmentMember.display_min ?? fallbackStats?.dataMin) !== undefined && (adjustmentMember.display_max ?? fallbackStats?.dataMax) !== undefined
      ? {
          min: (adjustmentMember.display_min ?? fallbackStats?.dataMin) as number,
          max: Math.max((adjustmentMember.display_max ?? fallbackStats?.dataMax) as number, ((adjustmentMember.display_min ?? fallbackStats?.dataMin) as number) + 1e-9),
          gamma: clampGamma(adjustmentMember.display_gamma ?? 1),
          inverted: adjustmentMember.inverted === 1
        }
      : null
  // DP-29: two or more targeted channels = their histograms overlaid, each in its tint ink (CH-5: follows the channel's Invert; `Original` = the neutral grey of the single graph).
  // Hidden (eye-off) channels that are targeted ARE drawn: an edit changes them too.
  // Prompt 178 (LK-2): channels shown in a locked figure keep their display, tint and orientation (main refuses too); a review package explores freely (LK-5)
  const displayLocks = useDisplayLocks(members.map((member) => member.id), viewOnly)
  const setLockTip = Object.values(displayLocks)[0] ?? null
  const targetLockTip = targetIds.map((id) => displayLocks[id]).find((tip) => tip !== undefined) ?? null
  const overlays: HistogramOverlay[] | undefined =
    shown && shown.ids.length >= 2
      ? shown.ids.flatMap((id, i) => {
          const stats = shown.stats[i]
          const member = members.find((m) => m.id === id)
          if (!stats || !member) return []
          const color = member.channel_tint_off === 1 || !member.channel_color ? '#7c8794' : isHeatmapTint(member.channel_color) ? (solidChannelColor(member.channel_color) as string) : tintPair(member.channel_color, tintInvertedOf(member, member.inverted === 1)).ink
          return [{ stats, color }]
        })
      : undefined

  return (
    <div className="bs-channels-panel" data-tutorial="channels">
      <div className="bs-channels-panel-orientation">
        <OrientationControls targetIds={members.map((member) => member.id)} wholeSet lockedTip={setLockTip} />
      </div>
      {/* IS-2 (wave 305): neutral, not orange: nothing is wrong, things are just not copied between different sizes */}
      {!loading && setHasMixedSizes(members) && (
        <p className="bs-channels-panel-mixed-sizes" role="note" data-testid="mixed-sizes">{MIXED_SIZES_LINE}</p>
      )}
      <Section title="CHANNELS">
        {loading ? (
          <DelayedLoading><div className="bs-channels-panel-loading">Loading…</div></DelayedLoading>
        ) : (
          <div className="bs-channels-panel-list">
            {members.map((member, index) => {
              const isSelected = selectedChannelIds.has(member.id)
              const originalActive = member.channel_tint_off === 1
              return (
                <Fragment key={member.id}>
                  {dropIndex === index && <div className="bs-channel-insertion-line" aria-hidden="true" />}
                  <div
                    className={`bs-channels-panel-row${isSelected ? ' bs-channels-panel-row--selected' : ''}${cropToolActive && !isSelected ? ' bs-channels-panel-row--crop-target' : ''}`}
                    onDragOver={(event) => {
                      event.preventDefault()
                      const bounds = event.currentTarget.getBoundingClientRect()
                      setDropIndex(event.clientY < bounds.top + bounds.height / 2 ? index : index + 1)
                    }}
                    onDrop={(event) => { event.preventDefault(); moveDraggedTo(dropIndex ?? index) }}
                    onClick={(event) => {
                      noteTutorialChannelChosen() // Prompt 219 (TU-50): the files tour's `channels` step counts a channel chosen
                      selectChannel(member.id, event.shiftKey || event.ctrlKey || event.metaKey)
                    }}
                    title={cropToolActive ? 'Click to select this channel for the crop (Ctrl-click adds or removes one).' : 'Click to edit this channel (Ctrl-click adds or removes one). Use All in the Editing row to edit every channel.'}
                  >
                  <div className="bs-channels-panel-channel-line">
                    {editingTitleId === member.id ? (
                      <label className="bs-channel-chip bs-channel-chip--editing" onClick={(event) => event.stopPropagation()}>
                        <span>{member.channel_slot}: </span>
                        {/* §8.3.10 (rev 203): the shared suggestion input, kind `channelTitle` (Tab / → accepts). */}
                        <SuggestInput
                          kind="channelTitle"
                          autoFocus
                          value={titleDraft}
                          onValueChange={setTitleDraft}
                          wrapperClassName="bs-channel-chip-suggest"
                          aria-label={`${member.channel_slot} title`}
                          onBlur={(event) => commitTitle(member, event.currentTarget.value)}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') event.currentTarget.blur()
                            if (event.key === 'Escape') setEditingTitleId(null)
                          }}
                        />
                      </label>
                    ) : (
                      <button
                        type="button"
                        className="bs-btn-bare bs-channel-chip"
                        onDoubleClick={(event) => { event.stopPropagation(); if (viewOnly) return; setTitleDraft(member.channel_title ?? ''); setEditingTitleId(member.id) }}
                        title={viewOnly ? VIEW_ONLY_TIP : 'Double-click to edit channel title'}
                      >
                        {formatChannelLabel(member)}
                      </button>
                    )}
                    <button
                      type="button"
                      className={`bs-btn bs-btn--quiet bs-btn--sm bs-btn--icon bs-channels-panel-visibility${enabledIds.has(member.id) ? '' : ' bs-channels-panel-visibility--hidden'}`}
                      aria-label={`${enabledIds.has(member.id) ? 'Hide' : 'Show'} ${formatChannelLabel(member)} in composite`}
                      title={`${enabledIds.has(member.id) ? 'Hide' : 'Show'} in composite`}
                      onClick={(event) => { event.stopPropagation(); if (enabledIds.has(member.id)) noteTutorialChannelHidden(); toggleEnabled(member.id) }}
                    >
                      <ChannelVisibilityIcon visible={enabledIds.has(member.id)} />
                    </button>
                  </div>
                  <div className="bs-channels-panel-details-block">
                    <button
                      type="button"
                      className="bs-btn-bare bs-channels-panel-drag-handle"
                      draggable={!viewOnly}
                      disabled={viewOnly}
                      aria-label={`Reorder ${formatChannelLabel(member)}`}
                      title={viewOnly ? VIEW_ONLY_TIP : 'Drag to move this image to a different channel slot'}
                      onClick={(event) => event.stopPropagation()}
                      onDragStart={(event) => { event.stopPropagation(); event.dataTransfer.effectAllowed = 'move'; setDraggingId(member.id) }}
                      onDragEnd={() => { setDraggingId(null); setDropIndex(null) }}
                    >
                      ≡
                    </button>
                    <div className="bs-channels-panel-details-content">
                      <span className="bs-channels-panel-filename" title={member.original_filename}>{member.original_filename}</span>
                      {exploredSummary(member.id) && <span className="bs-adjustments-explored">{exploredSummary(member.id)}</span>}
                      <TintPicker colorHex={member.channel_color} tintOff={originalActive} inverted={tintInvertedOf(member, member.inverted === 1)} label={`${formatChannelLabel(member)} tint`} lockedTip={displayLocks[member.id] ?? null} onColor={(hex) => updateColor(member.id, hex)} onOriginal={() => setOriginal(member.id)} />
                    </div>
                  </div>
                  </div>
                </Fragment>
              )
            })}
            {dropIndex === members.length && <div className="bs-channel-insertion-line" aria-hidden="true" />}
          </div>
        )}
      </Section>

      <Section title="DISPLAY">
        {adjustmentMember ? (
          <>
            {/* CH-1: the one explicit target, always visible */}
            <div className="bs-editing-row" data-tutorial="editing" role="group" aria-label="Channels an edit will change">
              <span className="bs-editing-row__label">Editing:</span>
              <button type="button" className={`bs-btn-bare bs-editing-chip${editingAll ? ' bs-editing-chip--on' : ''}`} aria-pressed={editingAll} onClick={selectAllChannels} title="Edit every channel of the set">
                All
              </button>
              {members
                .filter((member) => member.channel_slot !== null)
                .map((member) => {
                  const on = !editingAll && selectedChannelIds.has(member.id)
                  return (
                    <button key={member.id} type="button" className={`bs-btn-bare bs-editing-chip${on ? ' bs-editing-chip--on' : ''}`} aria-pressed={on} onClick={(event) => selectChannel(member.id, event.shiftKey || event.ctrlKey || event.metaKey)} title="Edit this channel (Ctrl-click adds or removes one)">
                      {chipLabel(member)}
                    </button>
                  )
                })}
            </div>
            {targetLockTip && (
              <div className="bs-adjustments-explored" role="note" title={targetLockTip}>
                {targetLockTip}: display and tint are locked.
              </div>
            )}
            {memberDisplay && (
              <DisplayControls
                format={formatOfRow(adjustmentMember)}
                params={memberDisplay}
                stats={shownLead}
                stale={!fresh}
                overlays={overlays}
                nominalMax={adjustmentMember.nominal_max}
                saturationValue={adjustmentMember.saturation_value}
                fileMaxSaturation={memberFileMax}
                detectorClipping={memberDetector}
                disabled={targetLockTip !== null}
                mixed={mixed}
                onChange={(partial) => setChannelAdjustment(targetIds, patchFromPartial(partial))}
                onGestureBegin={() => beginChannelGesture(targetIds)}
                onGestureEnd={(cancel) => endChannelGesture(cancel)}
                onToggleInvert={() => setChannelAdjustment(targetIds, { inverted: adjustmentMember.inverted === 1 ? 0 : 1 })}
                onApplyRange={(range) => setChannelAdjustment(targetIds, patchFromPartial({ min: range.min, max: range.max, gamma: 1 }), true)}
                instrument={{ min: adjustmentMember.instrument_min ?? null, max: adjustmentMember.instrument_max ?? null }}
                showClipping={showClipping}
                onShowClipping={onShowClipping}
                onReset={() => {
                  if (!memberStats) return
                  const w = resetWindow(memberStats, adjustmentMember.pixel_format, adjustmentMember.nominal_max, { min: adjustmentMember.instrument_min, max: adjustmentMember.instrument_max }) // Prompt 248 (A-1)
                  setChannelAdjustment(targetIds, {
                    display_min: w.min,
                    display_max: w.max,
                    display_gamma: 1,
                    inverted: 0
                  })
                }}
              />
            )}
            {/* Prompt 157 follow-up: the warning sits UNDER all the controls (it was above the graph and pushed it down) */}
            {polarityMixed && <div className="bs-display-muted bs-display-polarity-note">Channels have different Invert settings or Bands (Bright / Dark); the combined image is shown without inversion</div>}
          </>
        ) : (
          <DelayedLoading><div className="bs-channels-panel-loading">Loading…</div></DelayedLoading>
        )}
      </Section>

      {/* CropCard now renders its own collapsible "Crop" section header (with the inline
          lock control), so it is no longer wrapped in a generic Section here — that would
          double the header and double the inner padding vs. the Adjustments section. */}
      {mwMarkerContent}
      {showCropSection && cropContent}
    </div>
  )
}

export default ChannelsPanel
