import { useMemo } from 'react'
import type { AnnotationWithTags } from '../../../../shared/annotationTypes'
import type { ImageRow } from '../../../../shared/imageTypes'
import { sizeMismatchReason } from '../../../../shared/imageSetSizes'
import { showToast } from '../../state/toast'
import { formatChannelLabel } from '../channels/channelLabel'
import ChannelBubble, { type BubbleState } from './ChannelBubble'
import InspectorSection from './InspectorSection'
import type { MwMarkMembership, UseMwMarksResult } from './useMwMarks'

// §8.4.4 — the MW-marker section of the right strip: a view over the CURRENT mark selection. It
// exists only while a mark is selected and holds no state of its own beyond the collapse flag —
// every value below is derived from `mw` (the one useMwMarks instance the canvas also uses) on each
// render, and every click calls an existing `mw` command (the same ones the right-click menu calls).

// Collapse state is session-local, not per-selection: the section unmounts whenever the selection
// empties, so the flag lives at module level to survive that.
let sectionOpen = true

interface MwMarkerSectionProps {
  mw: UseMwMarksResult
  // The open image; its set (if any) decides whether channel bubbles are shown.
  image: ImageRow | null
  // Members of the open set (any order); only channel_slot !== null ones get a bubble.
  channelMembers: readonly ImageRow[]
}

interface SelectedMark {
  id: string
  membership: MwMarkMembership
}

interface CropRegion {
  key: string
  label: string
  // Every per-channel crop row of this region (linked siblings counted once).
  annotations: AnnotationWithTags[]
}

function stateOf(applied: number, total: number): BubbleState {
  if (total > 0 && applied === total) return 'applied'
  return applied === 0 ? 'none' : 'partial'
}

// `Entry · Protein` as the crop card shows names, falling back to the crop's default numbering.
function regionLabel(annotation: AnnotationWithTags): string {
  const parts = [annotation.entry_name, annotation.protein_name].filter((part) => part.trim() !== '')
  return parts.length > 0 ? parts.join(' · ') : annotation.name || 'Unlabelled crop'
}

function buildRegions(crops: readonly AnnotationWithTags[]): CropRegion[] {
  const byKey = new Map<string, CropRegion>()
  for (const annotation of crops) {
    const key = annotation.linked_group_id ?? annotation.id
    const region = byKey.get(key)
    if (region) region.annotations.push(annotation)
    else byKey.set(key, { key, label: regionLabel(annotation), annotations: [annotation] })
  }
  return [...byKey.values()]
}

// A mark is attached to a region when every region crop that sits on a channel the mark exists on
// is among its attachments; it can only be attached to a region that has such a crop at all.
function regionsOnMark(region: CropRegion, mark: SelectedMark): AnnotationWithTags[] {
  return region.annotations.filter((annotation) => mark.membership.channelImageIds.includes(annotation.image_id))
}

function isAttached(region: CropRegion, mark: SelectedMark): boolean {
  const onMark = regionsOnMark(region, mark)
  return onMark.length > 0 && onMark.every((annotation) => mark.membership.attachedAnnotationIds.includes(annotation.id))
}

function MwMarkerSection({ mw, image, channelMembers }: MwMarkerSectionProps): JSX.Element | null {
  const { selectedIds, membershipFor, channelCrops } = mw
  const marks = useMemo<SelectedMark[]>(
    () =>
      [...selectedIds].flatMap((id) => {
        const membership = membershipFor(id)
        return membership ? [{ id, membership }] : []
      }),
    [selectedIds, membershipFor]
  )
  const regions = useMemo(() => buildRegions(channelCrops), [channelCrops])

  if (marks.length === 0) return null

  const channels = channelMembers
    .filter((member) => member.channel_slot !== null)
    .sort((a, b) => Number(a.channel_slot?.slice(1)) - Number(b.channel_slot?.slice(1)) || a.id.localeCompare(b.id))
  const showChannels = image?.image_set_id != null && channels.length > 0

  // --- Channel(s) applied to -------------------------------------------------------------------
  const toggleChannel = (channelId: string): void => {
    const withChannel = marks.filter((mark) => mark.membership.channelImageIds.includes(channelId))
    if (withChannel.length < marks.length) {
      // Partial / not applied -> apply to ALL selected marks (the command skips marks already there).
      void mw.setChannelMembership(
        marks.filter((mark) => !withChannel.includes(mark)).map((mark) => mark.id),
        channelId,
        true
      )
      return
    }
    // Applied on every selected mark -> remove from all, except marks for which it is the last channel.
    const removable = marks.filter((mark) => mark.membership.channelImageIds.length > 1)
    const skipped = marks.length - removable.length
    if (removable.length === 0) return
    void mw.setChannelMembership(
      removable.map((mark) => mark.id),
      channelId,
      false
    )
    if (skipped > 0) {
      showToast(`${skipped} marker${skipped === 1 ? '' : 's'} left on this channel — a marker must stay on at least one channel.`)
    }
  }

  // --- Blot(s) applied to ----------------------------------------------------------------------
  const automaticCount = marks.filter((mark) => mark.membership.autoAttach === 1).length
  const automaticState = stateOf(automaticCount, marks.length)

  const chooseAutomatic = (): void => {
    if (automaticState === 'applied') return // radio-like: the way out is choosing a crop
    void mw.unbind(marks.filter((mark) => mark.membership.autoAttach === 0).map((mark) => mark.id))
  }

  const toggleRegion = (region: CropRegion): void => {
    const applicable = marks.filter((mark) => regionsOnMark(region, mark).length > 0)
    if (applicable.length === 0) return
    const removing = applicable.every((mark) => isAttached(region, mark))
    // bindMwMarksToCrops REPLACES a mark group's whole explicit membership, so each mark gets the
    // COMPLETE set: its current attachments (as regions, across every channel — read from all of the
    // set's channels, not just the visible ones) plus/minus the toggled region. Marks that end up
    // with the same set share one command; differing sets need their own command.
    const bySet = new Map<string, { annotationIds: string[]; markIds: string[] }>()
    for (const mark of applicable) {
      const attached = regions.filter((candidate) => candidate.key !== region.key && isAttached(candidate, mark))
      const next = removing ? attached : [...attached, region]
      const annotationIds = [...new Set(next.flatMap((candidate) => candidate.annotations.map((annotation) => annotation.id)))].sort()
      const key = annotationIds.join(',')
      const entry = bySet.get(key)
      if (entry) entry.markIds.push(mark.id)
      else bySet.set(key, { annotationIds, markIds: [mark.id] })
    }
    void (async () => {
      for (const { markIds: ids, annotationIds } of bySet.values()) await mw.bindToCrops(ids, annotationIds)
    })()
  }

  return (
    <InspectorSection
      title={marks.length > 1 ? `MW markers (${marks.length})` : 'MW marker'}
      greyInPackage
      initialOpen={sectionOpen}
      onOpenChange={(open) => {
        sectionOpen = open
      }}
    >
      <div className="bs-crop-card">
        {showChannels && (
          <div className="bs-crop-field">
            <span className="bs-crop-field-label">Channel(s) applied to</span>
            <div className="bs-crop-channel-bubbles" role="group" aria-label="Channel(s) applied to">
              {channels.map((member) => {
                const count = marks.filter((mark) => mark.membership.channelImageIds.includes(member.id)).length
                const state = stateOf(count, marks.length)
                const lastChannelEverywhere = state === 'applied' && marks.every((mark) => mark.membership.channelImageIds.length <= 1)
                const label = formatChannelLabel(member)
                const sizeReason = state === 'applied' || !image ? null : sizeMismatchReason(member.original_filename, member, image) // IS-1: another size is shown disabled, with the reason
                return (
                  <ChannelBubble
                    key={member.id}
                    label={label}
                    state={state}
                    disabled={lastChannelEverywhere || sizeReason !== null}
                    title={
                      sizeReason !== null
                        ? sizeReason
                        : lastChannelEverywhere
                        ? 'A marker must stay on at least one channel — delete it instead.'
                        : `${state === 'applied' ? 'Remove' : 'Apply'} ${marks.length > 1 ? 'these markers' : 'this marker'} ${state === 'applied' ? 'from' : 'to'} ${label}.`
                    }
                    onClick={() => toggleChannel(member.id)}
                  />
                )
              })}
            </div>
          </div>
        )}

        <div className="bs-crop-field">
          <span className="bs-crop-field-label">Blot(s) applied to</span>
          <div className="bs-crop-channel-bubbles" role="group" aria-label="Blot(s) applied to">
            <ChannelBubble
              label="Automatic"
              wide
              state={automaticState}
              title={
                automaticState === 'applied'
                  ? 'Attached to the nearest crop on each channel automatically. Choose a crop to attach explicitly.'
                  : 'Attach automatically to the nearest crop on each channel.'
              }
              onClick={chooseAutomatic}
            />
            {regions.map((region) => {
              const applicable = marks.filter((mark) => regionsOnMark(region, mark).length > 0)
              const state = stateOf(applicable.filter((mark) => isAttached(region, mark)).length, applicable.length)
              return (
                <ChannelBubble
                  key={region.key}
                  label={region.label}
                  wide
                  state={state}
                  disabled={applicable.length === 0}
                  title={
                    applicable.length === 0
                      ? 'This crop is not on a channel this marker is applied to.'
                      : `${state === 'applied' ? 'Detach' : 'Attach'} ${marks.length > 1 ? 'these markers' : 'this marker'} ${state === 'applied' ? 'from' : 'to'} this crop.`
                  }
                  onClick={() => toggleRegion(region)}
                />
              )
            })}
          </div>
        </div>
      </div>
    </InspectorSection>
  )
}

export default MwMarkerSection
