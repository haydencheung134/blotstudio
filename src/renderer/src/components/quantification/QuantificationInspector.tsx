import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { QuantProfiles, QuantRegionRow, QuantResultRow } from '../../../../shared/quantificationTypes'
import type { QuantDraftGeometry } from '../canvas/useQuantificationRegions'
import { subscribeDataChanged } from '../../state/dataInvalidation'
import { subscribeExploreQuant } from '../../state/exploreQuant'
import { showToast } from '../../state/toast'
import type { AnnotationGeometry, AnnotationTool } from '../../../../shared/annotationTypes'
import ProfilePlot, { type ProfileCurveInput } from './ProfilePlot'
import QuantBarGraph from './QuantBarGraph'
import BandColourControl from './BandColourControl'
import { useImageStats } from '../adjustments/useImageStats'
import { addToFigure, chartDataFor, copyChartAsImage, hasSignalRegions, NO_SIGNAL_REASON, saveAsNewFigure, type QuantChartSource } from './quantChartActions'
import { availabilityOf, valueChoiceReason, VALUE_LABELS, type ValueKind } from '../../../../shared/quantChartValue'
import { setBarHidden, setPlotsHidden, useQuantPlotsVisibility } from '../../state/quantPlotsVisibility'
import './QuantificationInspector.css'
import { QuantGroupChart } from './QuantStatistics'
import { useQuantStatistics, useQuantStatsView } from './quantStatsState'
import { effectiveChartShow } from '../../../../shared/quantStats'
import { useImageLocks } from '../locks/useImageLocks'
import { CopiedLabel, useCopied } from '../common/CopiedLabel'
import { useViewOnly, VIEW_ONLY_TIP } from '../../state/viewOnly'

// A channel, for this Inspector's purposes, is simply "one image row that can be quantified" —
// a single standalone image (one entry) or one member of an open channel set (one entry each).
// Kept decoupled from ImageRow/ChannelComposite so this component doesn't need to know how the
// caller derived it.
export interface QuantChannelInfo {
  id: string
  label: string
  quantInverted: boolean
  // rev 194, §8.9.12 — only a member of an image set can be the set's loading control.
  isSetMember: boolean
  isControl: boolean
  // rev 234, §8.2.5.3 - a float image: values are raw instrument units and Dark bands are relative to the white point.
  isFloat?: boolean
}

interface QuantificationInspectorProps {
  channels: QuantChannelInfo[]
  selectedChannelId: string | null
  onSelectChannel: (imageId: string) => void
  onToggleQuantInverted: (imageId: string, next: boolean) => void
  onToggleQuantControl: (imageId: string, next: boolean) => void
  regions: QuantRegionRow[]
  results: QuantResultRow[]
  selectedIds: Set<string>
  onSelectRegion: (regionId: string | null, additive?: boolean) => void
  // §8.9.8 item 3 — live-drag plumbing. imageId is the channel this Inspector (and its `regions`/
  // `results`) is scoped to, needed to call profilesForGeometry directly (draftGeometry carries no
  // image id of its own). draftGeometry is non-null only during a drag/resize gesture, per
  // useQuantificationRegions's contract (4+); Q-CANVAS publishes it, this component is the only
  // consumer.
  imageId: string | null
  draftGeometry: QuantDraftGeometry | null
  // Prompt 168 (RP-13): in a review package (non-null) the plots are computed from the SHOWN regions (explored or the author's) with this
  // absorbance, read-only; null = the normal stored-region path
  exploreQuantInverted?: boolean | null
  // Prompt 168 (RP-13 / spec point 6): while the measurement is explored, the author's results - what `Copy as image` copies (a copy leaving the app
  // always carries the author's values); null = not exploring
  authorResultsForExport?: QuantResultRow[] | null
}

// Distinct from CHANNEL_COLOR_SWATCHES (shared/channelColors.ts) on purpose: those are saturated
// fluorescence pseudo-colours meant for dark-background channel tints (pure yellow/white/cyan
// included) and would be largely illegible as line colours on this plot's white background. Keyed
// by a region's position in the full results table (not its position within the current
// selection), so an entry's colour stays the same as the selection set changes around it.
export const COPIED_WITH_AUTHOR_MEASUREMENT = "Copied with the author's measurement"

const ENTRY_COLORS = ['#2563eb', '#f97316', '#16a34a', '#db2777', '#7c3aed', '#0891b2', '#ca8a04', '#dc2626']

// The open image's name (for the chart strip's default titles), kept current when it is renamed.
function useImageName(imageId: string | null): string {
  const [name, setName] = useState('')
  useEffect(() => {
    if (!imageId) return
    let live = true
    const load = (): void => {
      void window.api.filesystem.list().then((items) => {
        if (live) setName(items.find((item) => item.id === imageId)?.name ?? '')
      })
    }
    load()
    const unsubscribe = subscribeDataChanged('filesystem_items', load)
    return () => {
      live = false
      unsubscribe()
    }
  }, [imageId])
  return name
}

function colorForIndex(index: number): string {
  return ENTRY_COLORS[index % ENTRY_COLORS.length]
}

// §8.9.8 rev 168 — the repurposed Inspector for the duration of Quantify mode: channel selection,
// the per-channel Band colour (Bright / Dark) control, and the (now multi-region, optionally stacked) profile
// plots for the current selection. A third mutually-exclusive Inspector state alongside
// AdjustmentsPanel/ChannelsPanel (App.tsx picks between the three); none of the normal display
// adjustments are reachable from here at all.
function QuantificationInspector({
  channels,
  selectedChannelId,
  onSelectChannel,
  onToggleQuantInverted,
  onToggleQuantControl,
  regions,
  results,
  selectedIds,
  onSelectRegion,
  imageId,
  draftGeometry,
  exploreQuantInverted = null,
  authorResultsForExport = null
}: QuantificationInspectorProps): JSX.Element {
  const exploring = exploreQuantInverted !== null
  // Prompt 168: the region rows the plots are computed from (current render's), read inside the fetch callbacks
  const regionsRef = useRef(regions)
  useEffect(() => {
    regionsRef.current = regions
  }, [regions])
  // The plots of one region: stored path normally; in a review package the same computation over the shown geometry, full resolution, read-only.
  const profilesOf = useCallback(
    (id: string): Promise<QuantProfiles> => {
      if (exploreQuantInverted === null || !imageId) return window.api.quantification.profiles(id)
      const region = regionsRef.current.find((r) => r.id === id)
      if (!region) return Promise.reject(new Error('region not shown'))
      return window.api.quantification.profilesExplored(imageId, region.tool, JSON.parse(region.geometry_json) as AnnotationGeometry, exploreQuantInverted)
    },
    [exploreQuantInverted, imageId]
  )
  const draftProfilesOf = useCallback(
    (tool: AnnotationTool, geometry: AnnotationGeometry): Promise<QuantProfiles> =>
      exploreQuantInverted === null ? window.api.quantification.profilesForGeometry(imageId!, tool, geometry) : window.api.quantification.profilesExplored(imageId!, tool, geometry, exploreQuantInverted),
    [exploreQuantInverted, imageId]
  )
  const [profilesByRegion, setProfilesByRegion] = useState<Record<string, QuantProfiles>>({})
  // §8.9.15 - stacked by default: with regions present the plots appear automatically (all of the channel's regions when none is selected).
  const [stackPlots, setStackPlots] = useState(true)
  const chartCopied = useCopied() // MOT-5 (Prompt 280): `Copy as image` says `Copied` on itself
  const { plotsHidden, barHidden } = useQuantPlotsVisibility()
  const [valueChoice, setValueChoice] = useState<ValueKind | null>(null)

  // §8.9.4 — the channel's single Background region (this hook instance is always scoped to one
  // image/channel, so `regions` never mixes channels). Sourced from the already-fetched `regions`
  // list's cached `mean_per_pixel` rather than a new IPC call, per the task's instruction — see the
  // report for the one caveat this carries (a just-edited background's mean can lag by one
  // refresh cycle vs. `results`, which always recomputes stale rows before returning).
  // Prompt 168: while exploring, an explored Background has no cached mean - its freshly measured one is on the results row
  const backgroundMean = exploring ? (results.find((r) => r.role === 'background')?.meanPerPixel ?? null) : (regions.find((r) => r.role === 'background')?.mean_per_pixel ?? null)

  // QB-1 (Rev 298): plots are asked only for regions the list still holds (a result row of an undone region is not requested)
  const listedRegionIds = new Set(regions.map((r) => r.id))
  const orderedSelected = results.filter((r) => selectedIds.has(r.regionId) && listedRegionIds.has(r.regionId))
  const plotted = (orderedSelected.length > 0 ? orderedSelected : results).filter((r) => listedRegionIds.has(r.regionId))
  const plotIdsKey = plotted.map((r) => r.regionId).join(',')

  // R3-PANELS Task 1a — this effect previously depended on [selectedIds] alone, so flipping
  // Band colour (which changes a region's cached results/profiles but not the selection itself)
  // left the plots showing the pre-toggle shape while the table's numbers updated correctly.
  // QB-1 (Rev 298): the plots are NOT refetched on the raw 'quantification_regions' event, which fires before the hook has re-read the regions: a plot request
  // then named a region the Undo had just removed. They follow the regions and results the hook actually holds (plotIdsKey, regions, results below).
  // `dataVersion` bumps on an explored edit (Prompt 168); the regions and results props bring every stored change, after the hook's refresh.
  const [dataVersion, setDataVersion] = useState(0)
  useEffect(() => subscribeExploreQuant(() => setDataVersion((v) => v + 1)), []) // Prompt 168: an explored edit / Back redraws the plots

  // Cleared immediately on every selection change (never left showing a deselected region's data),
  // then refetched for the whole new selection — profiles are explicitly uncached/live per §8.9.8,
  // so there is no partial-cache case worth the complexity of only fetching what's missing.
  useEffect(() => {
    if (plotIdsKey === '' || plotsHidden) {
      setProfilesByRegion({})
      return
    }
    let cancelled = false
    const ids = plotIdsKey.split(',')
    void Promise.all(ids.map((id) => profilesOf(id).then((p): [string, QuantProfiles] => [id, p]))).then(
      (pairs) => {
        if (!cancelled) setProfilesByRegion(Object.fromEntries(pairs))
      }
    )
    return () => {
      cancelled = true
    }
  }, [plotIdsKey, plotsHidden, dataVersion, profilesOf, regions, results])

  // §8.9.8 item 3 — live update while the selected region is being dragged/resized. draftGeometry
  // is only ever non-null for ONE region at a time (one gesture). "Throttle with latest-wins
  // semantics (one in-flight request at a time; coalesce anything that arrives while it is
  // running)" per spec, implemented as a depth-1 coalescing queue rather than a fixed-interval
  // timer — a mousemove that lands mid-request is never dropped, just superseded by the next one.
  const inFlightRef = useRef(false)
  const pendingRef = useRef<QuantDraftGeometry | null>(null)
  useEffect(() => {
    if (!draftGeometry || !imageId || !selectedIds.has(draftGeometry.regionId)) return
    pendingRef.current = draftGeometry
    if (inFlightRef.current) return // a request is already running; it will pick this up when it finishes

    const runNext = (): void => {
      const next = pendingRef.current
      if (!next) return
      pendingRef.current = null
      inFlightRef.current = true
      draftProfilesOf(next.tool, next.geometry)
        .then((profiles) => {
          setProfilesByRegion((prev) => ({ ...prev, [next.regionId]: profiles }))
        })
        .catch(() => {
          // A drag can outlive its image (image switched mid-gesture) or hit a transient decode
          // error; the plot just keeps its last good value rather than showing an error state —
          // this is a live preview, not a result that gets trusted on its own.
        })
        .finally(() => {
          inFlightRef.current = false
          if (pendingRef.current) runNext()
        })
    }
    runNext()
  }, [draftGeometry, imageId, selectedIds, draftProfilesOf])

  // When a drag/resize gesture ends (draftGeometry goes non-null -> null), the plot has been
  // showing a live, possibly-downsampled preview (§8.9.8's accepted cost of adding downsampling
  // at all — see quantificationRepository.ts's recommendedDownsampleFactor). Refetch the settled,
  // exact, committed value once the gesture commits, so the plot never keeps showing an
  // approximation after the drag is actually over.
  const draggedRegionIdRef = useRef<string | null>(null)
  useEffect(() => {
    if (draftGeometry) {
      draggedRegionIdRef.current = draftGeometry.regionId
      return
    }
    const justSettledId = draggedRegionIdRef.current
    draggedRegionIdRef.current = null
    if (!justSettledId || !selectedIds.has(justSettledId)) return
    void profilesOf(justSettledId).then(
      (profiles) => setProfilesByRegion((prev) => ({ ...prev, [justSettledId]: profiles })),
      () => undefined
    )
  }, [draftGeometry, selectedIds, profilesOf])

  const activeChannel = channels.find((c) => c.id === selectedChannelId) ?? channels[0] ?? null
  // Prompt 134 (R4): the brightest pixel of a float image - the reference of its Dark bands (shown on the Band colour card)
  const bandStats = useImageStats(activeChannel?.isFloat === true ? activeChannel.id : null)
  // Prompt 178 (LK-2, user decision 2026-12-07 "Refuse all three"): a chart in a locked figure reads this image's quantification. Never in a review package (RP-13 explores).
  const viewOnlyNow = useViewOnly()
  const quantLocks = useImageLocks(viewOnlyNow ? null : activeChannel?.id)
  const stacking = plotted.length > 1 && stackPlots

  // §8.9.8 item 6 (rev 169) — plots are square, sized to the Band colour card's own rendered
  // width, and "scale with the strip" as it's resized. Measuring the real element via
  // ResizeObserver (rather than assuming which particular resize control caused the change) makes
  // this correct regardless of cause — the Inspector pane's own existing resize handle, or this
  // card's content reflowing for any other reason.
  const invertCardRef = useRef<HTMLDivElement>(null)
  const [plotSize, setPlotSize] = useState(140)
  useLayoutEffect(() => {
    const el = invertCardRef.current
    if (!el) return
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width
      if (width && width > 0) setPlotSize(width)
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  // §8.9.8 item 9 (rev 169) — stacked mode restores shading/baseline/hatch, but only when every
  // selected region shares one channel (different channels have different background means).
  // Under the current architecture this hook instance is always scoped to a single channel's own
  // `regions`/`results` (list()/results() both query by one image_id — confirmed against
  // quantificationRepository.ts), so `channelLabel` is already constant across every row here and
  // this condition is always true today; implemented as a real check anyway, both because it's
  // free and correct, and in case that single-channel scoping ever changes.
  const stackedChannelsShareOneChannel = new Set(plotted.map((r) => r.channelLabel)).size <= 1
  const stackedBackgroundMean = stackedChannelsShareOneChannel ? backgroundMean : null

  function curvesFor(axis: 'alongLength' | 'acrossWidth'): ProfileCurveInput[] {
    return plotted.map((r) => {
      const index = results.findIndex((row) => row.regionId === r.regionId)
      const profile = profilesByRegion[r.regionId]
      return {
        regionId: r.regionId,
        entryLabel: r.entryLabel,
        color: colorForIndex(index),
        values: profile ? profile[axis] : null
      }
    })
  }

  // The bar graph: the whole channel's Signal regions for the chosen Value (the automatic default when nothing was chosen).
  const avail = availabilityOf(results)
  const chart = chartDataFor(results, valueChoice)
  const hasSignal = hasSignalRegions(results)
  const imageName = useImageName(imageId)
  // Prompt 305 (spec Rev 338 RS-4): `Show: Lanes | Groups` (DEFAULT Groups when any group has n >= 2), `Error bars: SD | SEM`, `Show ns`; Groups draws the Statistics
  // (the table's final values, the control group and the pooled blots), not the Value chosen for the lanes
  const [statsView, setStatsView] = useQuantStatsView(exploring ? null : imageId)
  const stats = useQuantStatistics(exploring ? null : imageId, results, statsView)
  const hasGroups = stats !== null && stats.groups.length > 0
  const showGroups = hasGroups && effectiveChartShow(statsView, stats) === 'groups'
  const groupsYTitle = statsView.controlGroup ? `Relative to ${stats?.controlGroup ?? statsView.controlGroup}` : chart.kind === 'normalised' || results.some((r) => r.normalisation !== undefined) ? 'Normalised value' : 'Background-subtracted value'
  const chartSource: QuantChartSource = { imageId: imageId ?? '', imageName, channelLabel: activeChannel?.isSetMember ? activeChannel.label : null, results, choice: valueChoice, groups: showGroups && stats ? { stats, view: statsView, yTitle: groupsYTitle } : null }

  return (
    <div className="bs-quant-inspector">
      <div className="bs-quant-inspector__heading">Quantify</div>

      {channels.length > 1 && (
        <section className="bs-quant-inspector__section">
          <div className="bs-quant-inspector__section-title">CHANNEL</div>
          <div className="bs-quant-channel-list">
            {channels.map((channel) => (
              <button
                key={channel.id}
                type="button"
                className={`bs-btn-bare bs-quant-channel-chip${channel.id === activeChannel?.id ? ' bs-quant-channel-chip--active' : ''}`}
                onClick={() => onSelectChannel(channel.id)}
              >
                {channel.label}
              </button>
            ))}
          </div>
        </section>
      )}

      {quantLocks.quant && (
        <div className="bs-adjustments-explored" role="note" title={quantLocks.quant}>
          {quantLocks.quant}: its chart reads these regions, so Bands, the loading control and the regions are locked.
        </div>
      )}
      <section className="bs-quant-inspector__section">
        <div className="bs-quant-inspector__section-title">BAND COLOUR{activeChannel && channels.length > 1 ? ` - ${activeChannel.label}` : ''}</div>
        {activeChannel ? (
          <BandColourControl
            cardRef={invertCardRef}
            quantInverted={activeChannel.quantInverted}
            isFloat={activeChannel.isFloat === true}
            dataMax={bandStats?.dataMax ?? null}
            onToggle={(next) => onToggleQuantInverted(activeChannel.id, next)}
            lockedTip={quantLocks.quant}
          />
        ) : (
          <div className="bs-quant-inspector__empty">No image open.</div>
        )}
        {activeChannel?.isSetMember && (
          <label
            className="bs-quant-invert-toggle"
            title={viewOnlyNow ? VIEW_ONLY_TIP : (quantLocks.quantControl ?? "Every other channel of this set is divided by this channel's Background Subtracted Value, lane by lane (matching Entry numbers). One loading control per set.")}
          >
            <input
              type="checkbox"
              disabled={quantLocks.quantControl !== null || viewOnlyNow}
              aria-disabled={viewOnlyNow || undefined}
              checked={activeChannel.isControl}
              onChange={() => onToggleQuantControl(activeChannel.id, !activeChannel.isControl)}
            />
            <span className="bs-quant-invert-toggle__label">Loading control — {activeChannel.label}</span>
          </label>
        )}
      </section>

      <section className="bs-quant-inspector__section">
        <div className="bs-quant-inspector__section-title-row">
          <div className="bs-quant-inspector__section-title">PROFILES</div>
          {results.length > 0 && (
            <label className="bs-quant-stack-toggle" title="Hide or show the profile plots (remembered for this session)">
              <input type="checkbox" checked={!plotsHidden} onChange={(e) => setPlotsHidden(!e.currentTarget.checked)} />
              Plots
            </label>
          )}
          {plotted.length > 1 && !plotsHidden && (
            <label className="bs-quant-stack-toggle">
              <input type="checkbox" checked={stackPlots} onChange={(e) => setStackPlots(e.currentTarget.checked)} />
              Stack plots
            </label>
          )}
        </div>

        {/* §8.9.15 - with at least one region the plots show automatically: the selected regions, or - with none selected - every region of
            the channel, stacked. A channel with no regions shows neither the plots nor the bar graph. */}
        {results.length === 0 && <div className="bs-quant-inspector__empty">Draw a region to see its profile and the bar graph.</div>}

        {results.length > 0 && !plotsHidden && stacking && (
          <>
            <ProfilePlot label="Along length (X)" curves={curvesFor('alongLength')} backgroundMean={stackedBackgroundMean} onSelectCurve={(id) => onSelectRegion(id)} size={plotSize} />
            <ProfilePlot label="Across width (Y)" curves={curvesFor('acrossWidth')} backgroundMean={stackedBackgroundMean} onSelectCurve={(id) => onSelectRegion(id)} size={plotSize} transpose />
          </>
        )}

        {results.length > 0 && !plotsHidden && !stacking && (
          <div className="bs-quant-inspector__profile-list">
            {plotted.map((r) => {
              const profile = profilesByRegion[r.regionId]
              const color = colorForIndex(results.findIndex((row) => row.regionId === r.regionId))
              return (
                <div key={r.regionId} className="bs-quant-inspector__profile-entry">
                  <div className="bs-quant-inspector__profile-entry-label">Entry {r.entryLabel}</div>
                  <ProfilePlot
                    label="Along length (X)"
                    curves={[{ regionId: r.regionId, entryLabel: r.entryLabel, color, values: profile ? profile.alongLength : null }]}
                    backgroundMean={r.role === 'signal' ? backgroundMean : null}
                    onSelectCurve={(id) => onSelectRegion(id)}
                    size={plotSize}
                  />
                  <ProfilePlot
                    label="Across width (Y)"
                    curves={[{ regionId: r.regionId, entryLabel: r.entryLabel, color, values: profile ? profile.acrossWidth : null }]}
                    backgroundMean={r.role === 'signal' ? backgroundMean : null}
                    onSelectCurve={(id) => onSelectRegion(id)}
                    size={plotSize}
                    transpose
                  />
                </div>
              )
            })}
          </div>
        )}

        {/* §8.9.8 item 11 + §8.9.15 - the bar graph plots EVERY Signal region of the channel (the selected ones highlighted) for the chosen Value, and
            appears automatically once a region exists. A Signal row without a value for that Value is left out rather than drawn as a zero bar.
            The chart strip directly below it adds the chart to a figure, copies it, or saves it as a new figure. */}
        {results.length > 0 && !barHidden && (
          <div className="bs-quant-chart">
            {hasGroups && (
              <div className="bs-quant-chart__modes">
                <span role="group" aria-label="Show">
                  Show{' '}
                  {(['lanes', 'groups'] as const).map((mode) => (
                    <button key={mode} type="button" className="bs-btn bs-btn--sm" aria-pressed={showGroups === (mode === 'groups')} onClick={() => setStatsView({ show: mode })}>
                      {mode === 'lanes' ? 'Lanes' : 'Groups'}
                    </button>
                  ))}
                </span>
                {showGroups && (
                  <span role="group" aria-label="Error bars">
                    Error bars{' '}
                    {(['sd', 'sem'] as const).map((kind) => (
                      <button key={kind} type="button" className="bs-btn bs-btn--sm" aria-pressed={statsView.errorBars === kind} onClick={() => setStatsView({ errorBars: kind })}>
                        {kind === 'sd' ? 'SD' : 'SEM'}
                      </button>
                    ))}
                  </span>
                )}
                {showGroups && (
                  <label>
                    <input type="checkbox" checked={statsView.showNs} onChange={(e) => setStatsView({ showNs: e.currentTarget.checked })} /> Show ns
                  </label>
                )}
              </div>
            )}
            {!showGroups && (
            <div className="bs-quant-chart__value">
              <label>
                Value{' '}
                <select value={chart.kind} aria-label="Bar graph value" onChange={(e) => setValueChoice(e.currentTarget.value as ValueKind)}>
                  {(['raw', 'bs', 'normalised', 'scaled'] as const).map((kind) => {
                    const reason = valueChoiceReason(kind, avail)
                    return (
                      <option key={kind} value={kind} disabled={reason !== null} title={reason ?? undefined}>
                        {VALUE_LABELS[kind]}
                        {reason !== null ? ` (${reason.toLowerCase()})` : ''}
                      </option>
                    )
                  })}
                </select>
              </label>
            </div>
            )}
            {showGroups && stats ? (
              <QuantGroupChart stats={stats} view={statsView} width={plotSize} yTitle={groupsYTitle} />
            ) : chart.bars.length > 0 ? (
              <QuantBarGraph
                title={chart.yTitle}
                bars={chart.bars.map((b) => ({ regionId: b.regionId, entryLabel: b.label, value: b.value as number, color: colorForIndex(b.colourIndex) }))}
                selectedIds={selectedIds}
                size={plotSize}
                onSelectBar={(id) => onSelectRegion(id)}
              />
            ) : (
              <div className="bs-quant-inspector__empty">No Signal region has a value for this choice yet.</div>
            )}
            <div className="bs-quant-chart__strip" role="toolbar" aria-label="Chart actions" data-tutorial="quant-chart">
              <button className="bs-btn bs-btn--sm" type="button" disabled={!hasSignal || viewOnlyNow} aria-disabled={viewOnlyNow || undefined} title={viewOnlyNow ? VIEW_ONLY_TIP : hasSignal ? 'Add this chart to a figure (a new bottom row)' : NO_SIGNAL_REASON} onClick={() => addToFigure(chartSource)}>Add to figure</button>
              <button className="bs-btn bs-btn--sm" type="button" disabled={!hasSignal} title={hasSignal ? 'Copy the bar chart as a PNG' : NO_SIGNAL_REASON} onClick={() => void copyChartAsImage(authorResultsForExport ? { ...chartSource, results: authorResultsForExport } : chartSource).then((ok) => {
                if (!ok) return
                chartCopied.confirm()
                if (authorResultsForExport) showToast(COPIED_WITH_AUTHOR_MEASUREMENT)
              })}><CopiedLabel copied={chartCopied.copied} label="Copy as image" /></button>
              <button className="bs-btn bs-btn--sm" type="button" disabled={!hasSignal || viewOnlyNow} aria-disabled={viewOnlyNow || undefined} title={viewOnlyNow ? VIEW_ONLY_TIP : hasSignal ? 'Make a new figure with the chart and its text as editable cells' : NO_SIGNAL_REASON} onClick={() => void saveAsNewFigure(chartSource)}>Save as new figure</button>
            </div>
          </div>
        )}
        {results.length > 0 && (
          <label className="bs-quant-stack-toggle" title="Hide or show the bar graph (remembered for this session)">
            <input type="checkbox" checked={!barHidden} onChange={(e) => setBarHidden(!e.currentTarget.checked)} />
            Bar graph
          </label>
        )}
      </section>
    </div>
  )
}

export default QuantificationInspector
