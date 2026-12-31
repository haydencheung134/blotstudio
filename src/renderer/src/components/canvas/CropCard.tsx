import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import Stepper from '../common/Stepper'
import { findResolutionUnitOption } from '../../../../shared/resolutionUnits'
import type { AnnotationGeometry, AnnotationRow, AnnotationWithTags, RectangleGeometry, RectilinearCropGeometry } from '../../../../shared/annotationTypes'
import type { ImageRow } from '../../../../shared/imageTypes'
import type { UseAnnotationsResult } from './useAnnotations'
import { formatChannelLabel } from '../channels/channelLabel'
import ChannelBubble from './ChannelBubble'
import { sizeMismatchReason } from '../../../../shared/imageSetSizes'
import TagInput from '../common/TagInput'
import SuggestInput from '../common/SuggestInput'
import InspectorSection from './InspectorSection'
import AntibodySection from './AntibodySection'
import './CropCard.css'

interface CropCardProps {
  anno: UseAnnotationsResult
  image: ImageRow | null
}

// rev 234 (Prompt 117 audit): pixels are not always square (the Odyssey M writes 99.206 x 100.0 px/cm), so a vertical length uses resolution_y.
// Everything else keeps resolution_x, exactly as before; a missing resolution_y falls back to resolution_x.
function physicalReadout(px: number, image: ImageRow | null, axis: 'x' | 'y' = 'x'): string | null {
  if (!image?.resolution_x || !image.resolution_units || !image.resolution_unit_name) return null
  const option = findResolutionUnitOption(image.resolution_units, image.resolution_unit_name)
  if (!option) return null
  const resolution = axis === 'y' ? image.resolution_y || image.resolution_x : image.resolution_x
  const physical = option.units === 'px_per_unit' ? px / resolution : px * resolution
  return `${physical.toFixed(2)} ${option.unitName}`
}

// A validated text field with reject/revert-on-blur semantics (§8.3.7: "reject — revert to last
// valid value, show inline error"), distinct from Stepper's clamp-to-range behavior — Stepper is
// reused elsewhere in this card for the fields with no enforced minimum (Position/Rotation/Angle).
function ValidatedField({
  label,
  value,
  decimals,
  validate,
  onCommit,
  disabled
}: {
  label: string
  value: number
  decimals: number
  validate: (n: number) => string | null // returns an error message, or null if valid
  onCommit: (n: number) => void
  disabled: boolean
}): JSX.Element {
  const [text, setText] = useState(value.toFixed(decimals))
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    setText(value.toFixed(decimals))
    setError(null)
  }, [value, decimals])

  const commit = (): void => {
    const parsed = parseFloat(text)
    if (Number.isNaN(parsed)) {
      setText(value.toFixed(decimals))
      setError(null)
      return
    }
    const err = validate(parsed)
    if (err) {
      setError(err)
      setText(value.toFixed(decimals)) // revert to last valid value
      return
    }
    setError(null)
    onCommit(parsed)
  }

  return (
    <label className="bs-crop-field">
      <span className="bs-crop-field-label">{label}</span>
      <input
        className="bs-crop-field-input"
        value={text}
        disabled={disabled}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
          if (e.key === 'Escape') {
            setText(value.toFixed(decimals))
            setError(null)
            e.currentTarget.blur()
          }
        }}
      />
      {error && <span className="bs-crop-field-error">{error}</span>}
    </label>
  )
}

function StepperField({
  label,
  value,
  decimals,
  suffix,
  onCommit,
  disabled
}: {
  label: string
  value: number
  decimals: number
  suffix?: string
  onCommit: (n: number) => void
  disabled: boolean
}): JSX.Element {
  return (
    <label className="bs-crop-field">
      <span className="bs-crop-field-label">{label}</span>
      <Stepper value={value} min={-1e9} max={1e9} step={1} decimals={decimals} suffix={suffix} onChange={onCommit} disabled={disabled} ariaLabel={label} />
    </label>
  )
}

function RectanglePositionFields({ geometry, disabled, onCommit }: {
  geometry: RectangleGeometry
  disabled: boolean
  onCommit: (g: RectangleGeometry) => void
}): JSX.Element {
  return (
    <div className="bs-crop-field-row">
      <StepperField label="Position X (px)" value={geometry.x} decimals={0} onCommit={(v) => onCommit({ ...geometry, x: v })} disabled={disabled} />
      <StepperField label="Position Y (px)" value={geometry.y} decimals={0} onCommit={(v) => onCommit({ ...geometry, y: v })} disabled={disabled} />
    </div>
  )
}

function RectangleDimensionFields({ geometry, disabled, image, onCommit }: {
  geometry: RectangleGeometry
  disabled: boolean
  image: ImageRow | null
  onCommit: (g: RectangleGeometry) => void
}): JSX.Element {
  return (
    <>
      <div className="bs-crop-field-row">
        <div className="bs-crop-field-col">
          <ValidatedField
            label="Width (px)"
            value={geometry.width}
            decimals={0}
            validate={(v) => (v < 5 ? 'Minimum is 5px' : null)}
            onCommit={(v) => onCommit({ ...geometry, width: v })}
            disabled={disabled}
          />
          {physicalReadout(geometry.width, image) && <div className="bs-crop-field-readout">{physicalReadout(geometry.width, image)}</div>}
        </div>
        <div className="bs-crop-field-col">
          <ValidatedField
            label="Height (px)"
            value={geometry.height}
            decimals={0}
            validate={(v) => (v < 5 ? 'Minimum is 5px' : null)}
            onCommit={(v) => onCommit({ ...geometry, height: v })}
            disabled={disabled}
          />
          {physicalReadout(geometry.height, image, 'y') && <div className="bs-crop-field-readout">{physicalReadout(geometry.height, image, 'y')}</div>}
        </div>
      </div>
      <StepperField
        label="Rotation (°)"
        value={geometry.rotationDeg}
        decimals={1}
        suffix="°"
        onCommit={(v) => onCommit({ ...geometry, rotationDeg: ((v % 360) + 360) % 360 })}
        disabled={disabled}
      />
    </>
  )
}

// §8.3.7 rev 3: Line Crop and 2-Line Rect now share the identical field set, since both share the
// same geometry shape (§5.1) — 2-Line Rect previously had no editable fields at all (read-only
// bounding box only); that limitation is gone now that it has the same well-defined shape.
// "Thickness" renamed to "Height" here, paired with Length on one row — it's the same halfWidth×2
// value as before, just relabeled for consistency with Rectangle's Width/Height pairing.
function RectilinearPositionFields({ geometry, disabled, onCommit }: {
  geometry: RectilinearCropGeometry
  disabled: boolean
  onCommit: (g: RectilinearCropGeometry) => void
}): JSX.Element {
  const pointDistance = (which: 'leftPoint' | 'rightPoint', axis: 'x' | 'y', v: number): number => {
    const candidate = { ...geometry, [which]: { ...geometry[which], [axis]: v } }
    return Math.hypot(candidate.rightPoint.x - candidate.leftPoint.x, candidate.rightPoint.y - candidate.leftPoint.y)
  }
  const commitPoint = (which: 'leftPoint' | 'rightPoint', axis: 'x' | 'y', v: number): void => {
    onCommit({ ...geometry, [which]: { ...geometry[which], [axis]: v } })
  }

  return (
    <>
      <div className="bs-crop-field-row">
        <ValidatedField
          label="Left X (px)"
          value={geometry.leftPoint.x}
          decimals={0}
          validate={(v) => (pointDistance('leftPoint', 'x', v) < 5 ? 'Points must be at least 5px apart' : null)}
          onCommit={(v) => commitPoint('leftPoint', 'x', v)}
          disabled={disabled}
        />
        <ValidatedField
          label="Left Y (px)"
          value={geometry.leftPoint.y}
          decimals={0}
          validate={(v) => (pointDistance('leftPoint', 'y', v) < 5 ? 'Points must be at least 5px apart' : null)}
          onCommit={(v) => commitPoint('leftPoint', 'y', v)}
          disabled={disabled}
        />
      </div>
      <div className="bs-crop-field-row">
        <ValidatedField
          label="Right X (px)"
          value={geometry.rightPoint.x}
          decimals={0}
          validate={(v) => (pointDistance('rightPoint', 'x', v) < 5 ? 'Points must be at least 5px apart' : null)}
          onCommit={(v) => commitPoint('rightPoint', 'x', v)}
          disabled={disabled}
        />
        <ValidatedField
          label="Right Y (px)"
          value={geometry.rightPoint.y}
          decimals={0}
          validate={(v) => (pointDistance('rightPoint', 'y', v) < 5 ? 'Points must be at least 5px apart' : null)}
          onCommit={(v) => commitPoint('rightPoint', 'y', v)}
          disabled={disabled}
        />
      </div>
    </>
  )
}

function RectilinearDimensionFields({ geometry, disabled, image, onCommit }: {
  geometry: RectilinearCropGeometry
  disabled: boolean
  image: ImageRow | null
  onCommit: (g: RectilinearCropGeometry) => void
}): JSX.Element {
  const length = Math.hypot(geometry.rightPoint.x - geometry.leftPoint.x, geometry.rightPoint.y - geometry.leftPoint.y)
  const angleDeg = (Math.atan2(geometry.rightPoint.y - geometry.leftPoint.y, geometry.rightPoint.x - geometry.leftPoint.x) * 180) / Math.PI

  return (
    <>
      <div className="bs-crop-field-row">
        <div className="bs-crop-field-col">
          <ValidatedField
            label="Length (px)"
            value={length}
            decimals={0}
            validate={(v) => (v < 5 ? 'Minimum length is 5px' : null)}
            onCommit={(v) => {
              const d = { x: (geometry.rightPoint.x - geometry.leftPoint.x) / length, y: (geometry.rightPoint.y - geometry.leftPoint.y) / length }
              onCommit({ ...geometry, rightPoint: { x: geometry.leftPoint.x + d.x * v, y: geometry.leftPoint.y + d.y * v } })
            }}
            disabled={disabled}
          />
          {physicalReadout(length, image) && <div className="bs-crop-field-readout">{physicalReadout(length, image)}</div>}
        </div>
        <div className="bs-crop-field-col">
          <ValidatedField
            label="Height (px)"
            value={geometry.halfWidth * 2}
            decimals={0}
            validate={(v) => (v < 5 ? 'Minimum thickness is 5px' : null)}
            onCommit={(v) => onCommit({ ...geometry, halfWidth: v / 2 })}
            disabled={disabled}
          />
          {physicalReadout(geometry.halfWidth * 2, image) && <div className="bs-crop-field-readout">{physicalReadout(geometry.halfWidth * 2, image)}</div>}
        </div>
      </div>
      <StepperField
        label="Angle (°)"
        value={angleDeg}
        decimals={1}
        suffix="°"
        onCommit={(deg) => {
          const rad = (deg * Math.PI) / 180
          onCommit({ ...geometry, rightPoint: { x: geometry.leftPoint.x + length * Math.cos(rad), y: geometry.leftPoint.y + length * Math.sin(rad) } })
        }}
        disabled={disabled}
      />
    </>
  )
}

// The Crop section: the shared collapsible InspectorSection, with the lock/unlock control inline on
// its header row (§8.3.5), using the same padlock glyphs as the My Figures toolbar's Lock figure.
function CropSection({ locked, onToggleLock, openRequest, children }: {
  locked?: boolean
  onToggleLock?: () => void
  openRequest?: unknown
  children: ReactNode
}): JSX.Element {
  return (
    <InspectorSection
      title="Crop"
      greyInPackage
      openRequest={openRequest}
      headerExtra={
        onToggleLock && (
          <button
            type="button"
            className="bs-btn bs-btn--quiet bs-btn--sm bs-btn--icon bs-crop-card-lock-btn"
            onClick={onToggleLock}
            aria-label={locked ? 'Unlock region' : 'Lock region'}
            title={locked ? 'Unlock region' : 'Lock region'}
          >
            {locked ? '\u{1F512}' : '\u{1F513}'}
          </button>
        )
      }
    >
      {children}
    </InspectorSection>
  )
}

function OrphanChannelBubbles({ orphan, channelMembers, anno }: {
  orphan: AnnotationRow
  channelMembers: ImageRow[]
  anno: UseAnnotationsResult
}): JSX.Element {
  const orphanSource = channelMembers.find((member) => member.id === orphan.image_id)
  return (
    <div className="bs-crop-orphan-row">
      <span className="bs-crop-field-label">{orphan.entry_name || orphan.protein_name || orphan.name || 'Unlabelled crop'}</span>
      <div className="bs-crop-channel-bubbles" role="group" aria-label="Assign orphaned crop to channel">
        {channelMembers.map((member) => {
          const sizeReason = orphanSource ? sizeMismatchReason(member.original_filename, member, orphanSource) : null // IS-1: another size is shown disabled, with the reason
          return (
            <ChannelBubble
              key={member.id}
              label={formatChannelLabel(member)}
              state="none"
              disabled={sizeReason !== null}
              title={sizeReason ?? `Apply this crop to ${formatChannelLabel(member)}.`}
              onClick={() => void anno.setChannelMembership(orphan.id, member.id, true)}
            />
          )
        })}
      </div>
    </div>
  )
}

// §8.1/§8.3.7/§8.3.8: the inspector's crop card — shown whenever a crop is selected. Entry
// name/protein name/notes/tags edits and the lock toggle are always available; the dimensions
// group is disabled entirely while locked (§8.3.5's exemption list / §8.3.7's lock note).
function ChannelMetadataRow({ annotation, channel, anno }: {
  annotation: AnnotationWithTags
  channel: ImageRow | null
  anno: UseAnnotationsResult
}): JSX.Element {
  const [entryName, setEntryName] = useState(annotation.entry_name)
  const [proteinName, setProteinName] = useState(annotation.protein_name)
  const isSelected = anno.selectedId === annotation.id
  const proteinInputRef = useRef<HTMLInputElement>(null)

  // §10.0.8 — "Edit protein name": focus this crop's Protein name field with its text selected, once (the request is then consumed).
  useEffect(() => {
    if (anno.proteinFocusRequest !== annotation.id) return
    const input = proteinInputRef.current
    if (!input) return
    input.focus()
    input.select()
    anno.acknowledgeProteinFocus()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anno.proteinFocusRequest, annotation.id])

  useEffect(() => {
    setEntryName(annotation.entry_name)
    setProteinName(annotation.protein_name)
    // Keep the in-progress draft while a refresh returns the same per-channel row. Only a
    // different entity should replace it with stored metadata.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [annotation.id])

  const channelLabel = channel ? formatChannelLabel(channel) : null
  const entryValue = isSelected ? anno.entryNameDraft : entryName
  const proteinValue = isSelected ? anno.proteinNameDraft : proteinName

  return (
    <div className="bs-crop-channel-metadata-row">
      {channelLabel && <span className="bs-crop-channel-metadata-channel">{channelLabel}</span>}
      <label className="bs-crop-field">
        <span className="bs-crop-field-label">Entry name</span>
        <SuggestInput
          kind="entryName"
          className="bs-crop-field-input"
          aria-label={channelLabel ? `${channelLabel} entry name` : 'Entry name'}
          data-tutorial="entry-name"
          value={entryValue}
          placeholder="Unlabelled entry"
          onValueChange={(value) => {
            if (isSelected) anno.setEntryNameDraft(value)
            else setEntryName(value)
          }}
          onBlur={() => {
            if (isSelected) anno.commitEntryNameDraft()
            else void anno.updateEntryName(annotation.id, entryName)
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur()
          }}
        />
      </label>
      <label className="bs-crop-field">
        <span className="bs-crop-field-label">Protein name</span>
        <SuggestInput
          kind="proteinName"
          ref={proteinInputRef}
          className="bs-crop-field-input"
          aria-label={channelLabel ? `${channelLabel} protein name` : 'Protein name'}
          data-tutorial="protein-name"
          value={proteinValue}
          placeholder="Unlabelled target"
          onValueChange={(value) => {
            if (isSelected) anno.setProteinNameDraft(value)
            else setProteinName(value)
          }}
          onBlur={() => {
            if (isSelected) anno.commitProteinNameDraft()
            else void anno.updateProteinName(annotation.id, proteinName)
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur()
          }}
        />
      </label>
    </div>
  )
}

function CropCard({ anno, image }: CropCardProps): JSX.Element | null {
  const a = anno.selectedAnnotation
  const tagInputId = useId()

  const channelMembers = anno.channelMembers.filter((member) => member.channel_slot !== null)
  const showSetControls = image?.image_set_id !== null && image?.image_set_id !== undefined && channelMembers.length > 0

  if (!a) {
    if (!showSetControls || anno.orphanedRegions.length === 0) return null
    return (
      <CropSection>
        <div className="bs-crop-card">
          <div className="bs-crop-card-section-title">Unassigned crops</div>
          {anno.orphanedRegions.map((orphan) => (
            <OrphanChannelBubbles key={orphan.id} orphan={orphan} channelMembers={channelMembers} anno={anno} />
          ))}
        </div>
      </CropSection>
    )
  }
  // Prompt 178 (LK-1): a crop a locked figure uses keeps its geometry; its fields are disabled like a locked region's, and say why
  const figureLockTip = anno.cropLocks[a.id] ?? null
  const locked = a.is_locked === 1
  const geometryLocked = locked || figureLockTip !== null
  const geometry = JSON.parse(a.geometry_json) as AnnotationGeometry
  const sourceImage = channelMembers.find((member) => member.id === a.image_id) ?? image
  const metadataRows = showSetControls
    ? channelMembers.flatMap((member) => {
        const annotationId = anno.regionChannels.find((channel) => channel.imageId === member.id)?.annotationId
        const annotation = annotationId
          ? anno.regionAnnotations.find((candidate) => candidate.id === annotationId) ?? (a.id === annotationId ? a : undefined)
          : undefined
        return annotation ? [{ annotation, channel: member }] : []
      })
    : [{ annotation: a, channel: null }]

  return (
    <>
    <CropSection locked={locked} onToggleLock={() => void anno.toggleLock(a.id)} openRequest={anno.proteinFocusRequest}>
    <div className="bs-crop-card" data-crop-section={a.id}>
      <div className="bs-crop-channel-metadata-list">
        {metadataRows.map(({ annotation, channel }) => (
          <ChannelMetadataRow key={annotation.id} annotation={annotation} channel={channel} anno={anno} />
        ))}
      </div>

      {showSetControls && (
        <div className="bs-crop-field">
          <span className="bs-crop-field-label">Channel(s) applied to</span>
          <div className="bs-crop-channel-bubbles" role="group" aria-label="Channel(s) applied to">
            {channelMembers.map((member) => {
              const entry = anno.regionChannels.find((channel) => channel.imageId === member.id)
              const applied = entry?.annotationId !== null && entry?.annotationId !== undefined
              const sizeReason = applied || !sourceImage ? null : sizeMismatchReason(member.original_filename, member, sourceImage) // IS-1: another size is shown disabled, with the reason
              return (
                <ChannelBubble
                  key={member.id}
                  label={formatChannelLabel(member)}
                  state={applied ? 'applied' : 'none'}
                  disabled={sizeReason !== null}
                  title={sizeReason ?? `${applied ? 'Remove this crop from' : 'Apply this crop to'} ${formatChannelLabel(member)}.`}
                  onClick={() => void anno.setChannelMembership(a.id, member.id, !applied)}
                />
              )
            })}
          </div>
        </div>
      )}

      <div className="bs-crop-card-section-title">Dimensions</div>
      {figureLockTip && (
        <div className="bs-adjustments-explored" role="note" title={figureLockTip}>
          {figureLockTip}
        </div>
      )}
      {a.tool === 'rectangle' ? (
        <RectangleDimensionFields geometry={geometry as RectangleGeometry} disabled={geometryLocked} image={sourceImage} onCommit={(g) => void anno.updateGeometry(a.id, g)} />
      ) : (
        <RectilinearDimensionFields geometry={geometry as RectilinearCropGeometry} disabled={geometryLocked} image={sourceImage} onCommit={(g) => void anno.updateGeometry(a.id, g)} />
      )}

      <div className="bs-crop-card-section-title">Positions</div>
      {a.tool === 'rectangle' ? (
        <RectanglePositionFields geometry={geometry as RectangleGeometry} disabled={geometryLocked} onCommit={(g) => void anno.updateGeometry(a.id, g)} />
      ) : (
        <RectilinearPositionFields geometry={geometry as RectilinearCropGeometry} disabled={geometryLocked} onCommit={(g) => void anno.updateGeometry(a.id, g)} />
      )}

      <div className="bs-crop-card-section-title">Notes</div>
      <textarea
        className="bs-crop-card-notes"
        defaultValue={a.notes}
        placeholder="Add notes…"
        key={`${a.id}-notes`}
        onBlur={(e) => void anno.updateNotes(a.id, e.currentTarget.value)}
      />

      <label className="bs-crop-card-section-title bs-crop-card-tags-label" htmlFor={tagInputId}>
        Tags
      </label>
      {/* §8.3.8.1 — the shared tag input; crop tags are written straight to the selected crop row. */}
      <TagInput
        inputId={tagInputId}
        tags={a.tags}
        onAdd={(name) => anno.addTag(a.id, name)}
        onRemove={(tag) => anno.removeTag(a.id, tag.id)}
      />

      {showSetControls && anno.orphanedRegions.length > 0 && (
        <>
          <div className="bs-crop-card-section-title">Unassigned crops</div>
          {anno.orphanedRegions.map((orphan) => (
            <OrphanChannelBubbles key={orphan.id} orphan={orphan} channelMembers={channelMembers} anno={anno} />
          ))}
        </>
      )}
    </div>
    </CropSection>
    {/* Prompt 191 (AB-2): the antibody record, one group per channel row of the region (each channel is its own crop row and may be a different antibody) */}
    {metadataRows.map(({ annotation, channel }) => (
      <AntibodySection key={`antibody-${annotation.id}`} annotation={annotation} channelLabel={channel ? formatChannelLabel(channel) : null} />
    ))}
    </>
  )
}

export default CropCard
