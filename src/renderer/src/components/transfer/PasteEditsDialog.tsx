import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { canScalePositions, previewClampMoves, sameSize, type PlacementMode } from '../../../../shared/editTransfer'
import { defaultLayerMap, planCropPlacements, planTransfer, type LayerMap } from '../../../../shared/editTransferPlan'
import type { BackgroundChoice, EditSnapshot, PasteEditsItems, TransferTargetInfo } from '../../../../shared/editTransferTypes'
import { notifyDataChanged } from '../../state/dataInvalidation'
import { runMutation } from '../../state/mutationRunner'
import { showToast } from '../../state/toast'
import './PasteEditsDialog.css'
import DelayedLoading from '../common/DelayedLoading' // MOT-8 (Prompt 280): `Loading…` only after 300 ms

// §8.3.4.1 — the paste dialog. A modal because a paste can be large: per-item checkboxes, the counts,
// the layer mapping (sets), the Background choice, the size check (only when dimensions differ), and
// the warnings. The numbers shown come from the same planTransfer / planCropPlacements /
// previewClampMoves the paste itself uses.

const plural = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`

// Every table a paste can touch; the renderer hooks refetch on these (same bus undo/redo uses).
const TOUCHED_TABLES = [
  'annotations',
  'annotation_tags',
  'annotation_hidden_channels',
  'mw_marks',
  'mw_mark_crops',
  'quantification_regions',
  'images',
  'figure_cells',
  'filesystem_items',
  'filesystem_image_tags',
  'tags'
]

type BaseItems = Omit<PasteEditsItems, 'imageResolution'>

function PasteEditsDialog({ snapshot, targetId, onClose }: { snapshot: EditSnapshot; targetId: string; onClose: () => void }): JSX.Element {
  const [target, setTarget] = useState<TransferTargetInfo | null>(null)
  const [unavailable, setUnavailable] = useState(false)
  const [hashes, setHashes] = useState<Record<string, string | null> | null>(null)
  const [base, setBase] = useState<BaseItems>({ crops: true, marks: true, regions: true, adjustments: true, orientation: true, channelAppearance: true, imageTags: true })
  // null = follow the default (equal sizes, or Scale chosen); the user can override either way.
  const [resolutionOverride, setResolutionOverride] = useState<boolean | null>(null)
  const [mode, setMode] = useState<PlacementMode>('keep')
  const [layerMap, setLayerMap] = useState<LayerMap | null>(null)
  const [backgroundChoice, setBackgroundChoice] = useState<BackgroundChoice>('keep')
  const [saving, setSaving] = useState(false)
  const dialogRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let cancelled = false
    void Promise.all([window.api.editTransfer.inspectTarget(targetId), window.api.editTransfer.currentHashes(snapshot.images.map((image) => image.imageId))]).then(([info, current]) => {
      if (cancelled) return
      if (!info) setUnavailable(true)
      setTarget(info ?? null)
      setLayerMap(info ? defaultLayerMap(snapshot, info) : null)
      setHashes(current)
    })
    return () => {
      cancelled = true
    }
  }, [snapshot, targetId])
  useEffect(() => dialogRef.current?.focus(), [])

  const plan = useMemo(() => (target && layerMap ? planTransfer(snapshot, target, base, layerMap) : null), [snapshot, target, base, layerMap])

  const view = useMemo(() => {
    if (!plan || !target) return null
    const pairs = plan.pairs
    const sizeRows = pairs.filter((pair) => !sameSize(pair.sourceSize, pair.targetSize))
    const scaleAllowed = sizeRows.length > 0 && sizeRows.every((pair) => canScalePositions(pair.sourceSize, pair.targetSize))
    const effectiveMode: PlacementMode = mode === 'scale' && scaleAllowed ? 'scale' : 'keep'
    const placements = planCropPlacements(snapshot, plan)
    const showBackgroundChoice = base.regions && pairs.some((pair) => pair.target.hasBackground && pair.source.regions.some((region) => region.role === 'background'))
    const counts = {
      crops: placements.length,
      orphaned: placements.filter((placement) => placement.becameOrphan).length,
      orphansApplied: placements.filter((placement) => placement.orphanApplied).length,
      marks: pairs.reduce((total, pair) => total + pair.source.marks.length, 0),
      regions: pairs.reduce(
        (total, pair) => total + pair.source.regions.filter((region) => !(region.role === 'background' && pair.target.hasBackground && backgroundChoice === 'keep')).length,
        0
      )
    }
    const moved = { crops: 0, marks: 0, regions: 0 }
    if (base.crops) {
      for (const placement of placements) {
        moved.crops += previewClampMoves(
          { crops: [{ tool: placement.crop.tool, geometry: placement.crop.geometry }], marks: [], regions: [] },
          { mode: effectiveMode, source: placement.sourceSize, target: placement.targetSize }
        ).crops
      }
    }
    for (const pair of pairs) {
      const result = previewClampMoves(
        {
          crops: [],
          marks: base.marks ? pair.source.marks.map((mark) => ({ x: mark.x, y: mark.y, labelOffsetX: mark.labelOffsetX, labelOffsetY: mark.labelOffsetY })) : [],
          regions: base.regions ? pair.source.regions : []
        },
        { mode: effectiveMode, source: pair.sourceSize, target: pair.targetSize }
      )
      moved.marks += result.marks
      moved.regions += result.regions
    }
    const existingCrops = pairs.reduce((total, pair) => total + pair.target.cropCount, 0)
    const orientationDiffers = pairs.some((pair) => pair.source.orientation !== pair.target.orientation)
    const reorienting = pairs.filter((pair) => pair.orientationChange && (pair.target.cropCount > 0 || pair.target.figureCellCount > 0))
    const stale = snapshot.images.some((image) => hashes !== null && hashes[image.imageId] !== image.contentHash)
    // Resolution: ticked by default only when the pixel sizes are equal or Scale is chosen.
    const sizesEqual = pairs.every((pair) => sameSize(pair.sourceSize, pair.targetSize))
    const resolutionDefault = sizesEqual || effectiveMode === 'scale'
    const sourceHasResolution = pairs.some((pair) => pair.source.resolution !== null)
    return { pairs, sizeRows, scaleAllowed, effectiveMode, counts, moved, existingCrops, orientationDiffers, reorienting, stale, showBackgroundChoice, sizesEqual, resolutionDefault, sourceHasResolution }
  }, [plan, target, snapshot, base, mode, hashes, backgroundChoice])

  // A disallowed scale can never stay selected.
  useEffect(() => {
    if (view && mode === 'scale' && !view.scaleAllowed) setMode('keep')
  }, [view, mode])

  const imageResolution = resolutionOverride ?? view?.resolutionDefault ?? false
  const items: PasteEditsItems = { ...base, imageResolution }
  const nothingTicked = !Object.values(items).some(Boolean)
  const canPaste = !!view && (view.pairs.length > 0 || (base.crops && view.counts.crops > 0)) && !saving && !nothingTicked

  const paste = async (): Promise<void> => {
    if (!canPaste || !layerMap) return
    setSaving(true)
    try {
      const result = await runMutation(() =>
        window.api.editTransfer.paste({ snapshot, targetId, items, mode: view?.effectiveMode ?? 'keep', layerMap, backgroundChoice })
      )
      if (!result.ok) {
        showToast(result.error, 'error')
        setSaving(false)
        return
      }
      for (const table of TOUCHED_TABLES) notifyDataChanged(table)
      const orphanNote = result.orphansApplied > 0 ? ` (${result.orphansApplied} previously unassigned, applied as normal ${result.orphansApplied === 1 ? 'crop' : 'crops'})` : ''
      const pairedNote = result.pairedMarks > 0 ? ` ${plural(result.pairedMarks, 'existing MW mark', 'existing MW marks')} paired to the pasted crops.` : ''
      showToast(`Pasted ${plural(result.crops, 'crop', 'crops')}${orphanNote}, ${plural(result.marks, 'MW mark', 'MW marks')}, ${plural(result.regions, 'region', 'regions')}.${pairedNote}`)
      onClose()
    } catch {
      showToast('Could not paste the edits.', 'error')
      setSaving(false)
    }
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      if (!saving) onClose()
    } else if (event.key === 'Enter' && !(event.target instanceof HTMLButtonElement && event.target.dataset.role !== 'paste') && !(event.target instanceof HTMLSelectElement)) {
      event.preventDefault()
      event.stopPropagation()
      void paste()
    }
  }
  const tick = (key: keyof BaseItems) => (event: React.ChangeEvent<HTMLInputElement>) => setBase((current) => ({ ...current, [key]: event.currentTarget.checked }))
  const movedText = view
    ? [
        view.moved.crops > 0 ? plural(view.moved.crops, 'crop', 'crops') : null,
        view.moved.marks > 0 ? plural(view.moved.marks, 'MW mark', 'MW marks') : null,
        view.moved.regions > 0 ? plural(view.moved.regions, 'region', 'regions') : null
      ].filter(Boolean)
    : []

  return (
    <div className="bs-modal-overlay" onMouseDown={(event) => event.target === event.currentTarget && !saving && onClose()}>
      <div className="bs-paste-edits" role="dialog" aria-modal="true" aria-labelledby="bs-paste-edits-title" ref={dialogRef} tabIndex={-1} onKeyDown={onKeyDown}>
        <h2 id="bs-paste-edits-title" className="bs-paste-edits-title">
          Paste edits onto "{target?.name ?? '…'}"
        </h2>

        {unavailable ? (
          <p className="bs-paste-edits-note bs-paste-edits-note--warn" role="alert">The target is no longer available.</p>
        ) : !view || !target || !layerMap ? (
          <DelayedLoading><p className="bs-paste-edits-note">Loading…</p></DelayedLoading>
        ) : (
          <>
            {snapshot.kind === 'set' && (
              <fieldset className="bs-paste-edits-layers">
                <legend>Layers</legend>
                {snapshot.images.map((image) => (
                  <label key={image.imageId} className="bs-paste-edits-layer">
                    <span className="bs-paste-edits-layer-name">{image.channelLabel}</span>
                    <span aria-hidden="true">→</span>
                    <select
                      aria-label={`Target layer for ${image.channelLabel}`}
                      value={layerMap[image.imageId] ?? ''}
                      onChange={(event) => {
                        const value = event.currentTarget.value === '' ? null : event.currentTarget.value
                        setLayerMap((current) => ({ ...(current ?? {}), [image.imageId]: value }))
                      }}
                    >
                      <option value="">Skip</option>
                      {target.images.map((candidate) => {
                        const takenBy = snapshot.images.find((other) => other.imageId !== image.imageId && layerMap[other.imageId] === candidate.id)
                        return (
                          <option key={candidate.id} value={candidate.id} disabled={takenBy !== undefined}>
                            {candidate.channelLabel}
                            {takenBy ? ` (used by ${takenBy.channelLabel})` : ''}
                          </option>
                        )
                      })}
                    </select>
                  </label>
                ))}
                {plan && plan.untouchedTarget.length > 0 && (
                  <p className="bs-paste-edits-note">Target layers left untouched: {plan.untouchedTarget.map((image) => image.channelLabel).join(', ')}.</p>
                )}
                {view.counts.orphaned > 0 && base.crops && (
                  <p className="bs-paste-edits-note bs-paste-edits-note--warn">
                    {plural(view.counts.orphaned, 'region has', 'regions have')} no mapped channel and will be pasted as unassigned carriers, so you can re-apply {view.counts.orphaned === 1 ? 'it' : 'them'} to a channel later.
                  </p>
                )}
              </fieldset>
            )}

            <fieldset className="bs-paste-edits-items">
              <legend>What to paste</legend>
              <label><input type="checkbox" checked={base.crops} onChange={tick('crops')} /> Crops ({view.counts.crops}{view.counts.orphansApplied > 0 ? `, ${view.counts.orphansApplied} previously unassigned, applied as normal ${view.counts.orphansApplied === 1 ? 'crop' : 'crops'}` : ''})</label>
              <label><input type="checkbox" checked={base.marks} onChange={tick('marks')} /> MW marks ({view.counts.marks})</label>
              <label>
                <input type="checkbox" checked={base.regions} onChange={tick('regions')} /> Quantification regions ({view.counts.regions})
              </label>
              <label title="Min, Max, Gamma and Invert. Min and Max are raw pixel values: onto an image of a different bit depth (8-bit, 16-bit, float) they are replaced by Auto (0.1% clipped) for that image."><input type="checkbox" checked={base.adjustments} onChange={tick('adjustments')} /> Display (Min / Max / Gamma / Invert; Auto on a different bit depth)</label>
              <label><input type="checkbox" checked={base.orientation} onChange={tick('orientation')} /> Orientation</label>
              {snapshot.kind === 'set' && (
                <label><input type="checkbox" checked={base.channelAppearance} onChange={tick('channelAppearance')} /> Channel appearance</label>
              )}
              <label><input type="checkbox" checked={base.imageTags} onChange={tick('imageTags')} /> Image tags</label>
              <label>
                <input type="checkbox" checked={imageResolution} onChange={(event) => setResolutionOverride(event.currentTarget.checked)} /> Image resolution
              </label>
            </fieldset>

            {!imageResolution && !view.sizesEqual && view.effectiveMode === 'keep' && view.sourceHasResolution && (
              <p className="bs-paste-edits-note">
                Resolution is not ticked: the pixel sizes differ and positions are kept, so the physical scale would be wrong. Tick it to copy the values as they are.
              </p>
            )}
            {imageResolution && !view.sizesEqual && view.effectiveMode === 'scale' && (
              <p className="bs-paste-edits-note">The resolution is adjusted by the scale factor so the physical size is preserved.</p>
            )}

            <p className="bs-paste-edits-note">
              Target already has {plural(view.existingCrops, 'crop', 'crops')} — pasted crops are added; nothing existing is removed or edited.
            </p>

            {view.showBackgroundChoice && (
              <fieldset className="bs-paste-edits-size">
                <legend>Background region</legend>
                <p className="bs-paste-edits-note">The target already has a Background region (only one is allowed).</p>
                <label>
                  <input type="radio" name="bs-paste-background" checked={backgroundChoice === 'keep'} onChange={() => setBackgroundChoice('keep')} /> Keep the target's Background
                </label>
                <label>
                  <input type="radio" name="bs-paste-background" checked={backgroundChoice === 'copied'} onChange={() => setBackgroundChoice('copied')} /> Use the copied Background
                </label>
                {backgroundChoice === 'copied' && <p className="bs-paste-edits-note bs-paste-edits-note--warn">The target's Background is deleted (undo brings it back).</p>}
              </fieldset>
            )}

            {view.sizeRows.length > 0 && (
              <fieldset className="bs-paste-edits-size">
                <legend>Image size</legend>
                {view.sizeRows.map((pair) => (
                  <p key={pair.source.imageId} className="bs-paste-edits-sizeline">
                    {snapshot.kind === 'set' ? `${pair.source.channelLabel}: ` : ''}Source {pair.sourceSize.width} × {pair.sourceSize.height} → Target {pair.targetSize.width} × {pair.targetSize.height}
                  </p>
                ))}
                <label>
                  <input type="radio" name="bs-paste-mode" checked={mode === 'keep'} onChange={() => setMode('keep')} /> Keep pixel positions
                </label>
                <label className={view.scaleAllowed ? '' : 'bs-paste-edits-disabled'}>
                  <input type="radio" name="bs-paste-mode" checked={mode === 'scale'} disabled={!view.scaleAllowed} onChange={() => setMode('scale')} /> Scale positions to fit
                </label>
                {!view.scaleAllowed && <p className="bs-paste-edits-note">The images are a different shape, so scaling would distort the crops.</p>}
                {movedText.length > 0 && (
                  <p className="bs-paste-edits-note bs-paste-edits-note--warn">{movedText.join(', ')} would be moved to stay inside the image.</p>
                )}
              </fieldset>
            )}
            {view.sizeRows.length === 0 && movedText.length > 0 && (
              <p className="bs-paste-edits-note bs-paste-edits-note--warn">{movedText.join(', ')} would be moved to stay inside the image.</p>
            )}

            {base.orientation && view.reorienting.length > 0 && (
              <p className="bs-paste-edits-note bs-paste-edits-note--warn">
                The orientations differ, so the target will be turned to match (like the rotate / flip buttons). Its{' '}
                {plural(view.reorienting.reduce((total, pair) => total + pair.target.cropCount, 0), 'existing crop', 'existing crops')} and other edits turn with the picture, and{' '}
                {plural(view.reorienting.reduce((total, pair) => total + pair.target.figureCellCount, 0), 'figure cell', 'figure cells')} that use them follow.
              </p>
            )}
            {!base.orientation && view.orientationDiffers && (
              <p className="bs-paste-edits-note bs-paste-edits-note--warn">Crops will land in the wrong place unless the orientation matches.</p>
            )}
            {view.stale && (
              <p className="bs-paste-edits-note">The source image has changed since it was copied; the copied edits are used as they were.</p>
            )}
          </>
        )}

        <div className="bs-paste-edits-actions">
          <button type="button" className="bs-btn bs-paste-edits-btn" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button type="button" data-role="paste" className="bs-btn bs-btn--primary bs-paste-edits-btn bs-paste-edits-btn--primary" onClick={() => void paste()} disabled={!canPaste}>
            Paste
          </button>
        </div>
      </div>
    </div>
  )
}

export default PasteEditsDialog
