import { Fragment, useState, type ReactNode } from 'react'
import type { QuantResultRow } from '../../../../shared/quantificationTypes'
import { showContextMenu } from '../../state/contextMenu'
import { buildQuantColumns, detectorClippedColumn, rowsToTsv, tableToTsvWithClipping } from '../../../../shared/quantTable'
import { regionClippedTooltip } from '../../../../shared/detectorClipping'
import { exploreColumns, exploredTable, exploredTableToTsv, REMOVED_MARK } from '../../../../shared/quantExplore'
import { CopiedLabel, useCopied } from '../common/CopiedLabel'
import { statisticsCsvLines } from '../../../../shared/quantStats'
import { QuantStatisticsPanel, SetGroupDialog } from './QuantStatistics'
import { useQuantStatistics, useQuantStatsView } from './quantStatsState'
import { useViewOnly } from '../../state/viewOnly'
import './QuantificationTable.css'

// Mirrors the same-named helper already duplicated across ImageCanvas.tsx, useCropCanvasInteraction.ts,
// Stepper.tsx, FigureGridCanvas.tsx and useUndoRedo.ts (none of them export it) — matching the
// existing convention rather than introducing the first shared export of it.
function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable
}

interface QuantificationTableProps {
  results: QuantResultRow[]
  // Prompt 238 (IR-13): the lossy / palette / drawing note of the open image, shown once under the table (null = none)
  sourceNote?: string | null
  // §8.9.6 rev 168 — the shared multi-select set, driven by and driving canvas/table/plots
  // together. A plain click replaces it with just that region; Ctrl/Cmd+click toggles it
  // (rev 169 — see handleRowClick); Shift+click range-selects via onSelectRange.
  selectedIds: Set<string>
  onSelectRegion: (regionId: string | null, additive?: boolean) => void
  // rev 169 — Shift+click's contiguous range, over the table's current displayed order. A
  // separate prop from onSelectRegion (rather than overloading it with a third meaning) because
  // it replaces the WHOLE selection with a list, matching the hook's own selectMany(ids).
  onSelectRange: (regionIds: string[]) => void
  onDeleteRegion: (regionId: string) => void
  // rev 170 — right-click Delete on a multi-row selection removes all of them in ONE undo step.
  onDeleteMany: (regionIds: string[]) => void
  // rev 172 (R5-PANELS Task 2) — Delete/Backspace with rows selected. Wired to quant.requestDelete
  // (useQuantificationRegions.ts, R5-CANVAS Task 1) — that same call is also the canvas keyboard
  // handler's trigger, so both open the identical DeleteCropConfirmModal instance/confirmation
  // instead of this table building a second one. Unlike onDeleteMany above, this does NOT delete
  // immediately — it only requests confirmation; the actual deleteMany happens on confirm, owned
  // entirely by the hook.
  onRequestDelete: (regionIds: string[]) => void
  // §8.9.7 rev 168 — drag-to-reorder. Only Signal region ids, in the new desired order; Background
  // rows are never part of this list (they're not draggable and stay pinned at the bottom).
  onReorder: (orderedSignalRegionIds: string[]) => void
  // §8.9.13 — the channel pager, rendered in the thin header between the title and Copy table (set members only).
  headerExtra?: ReactNode
  // Copy these regions (as shapes, pasted back onto the canvas with Ctrl/Cmd+V) - distinct from Ctrl/Cmd+C on the table, which copies its TEXT.
  onCopyRegions?: (regionIds: string[]) => void
  // Prompt 168 (RP-13): while exploring the measurement in a review package - the author's results and the regions edited; the table then shows the
  // muted `Explored` and `Author` columns and the author's deleted regions as `removed (explored)`, and `Copy table` copies it as shown
  explore?: { authorResults: QuantResultRow[]; editedIds: Set<string> }
  // Prompt 301 (DC-5): per region, its full-resolution pixels clipped at the detector (null = not counted yet): the Entry cell's warning glyph and the
  // `Detector-clipped px` column of Copy table / Ctrl+C
  detectorClipped?: Record<string, number> | null
  // Prompt 305 (spec Rev 338 RS-1..RS-4): the open image (the active channel): `Set group…` on the row menu and the Statistics section under the table
  imageId?: string | null
}

async function writeClipboardText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch (error) {
    console.error('Could not write to clipboard:', error)
    return false
  }
}

// §8.9.7 — the bottom-strip results table. Selecting cells/rows and Ctrl/Cmd+C copies
// tab-separated text (the format Excel/Sheets paste natively into cells); a separate "Copy table"
// action always copies everything including the header row. CSV file export is out of scope.
//
// rev 168: reorder handle + right-click Delete (Task 4), and the row-selection model is now the
// SAME shared multi-select the canvas and plots use (§8.9.6) — the first wave's separate local
// "copy selection" concept is gone; Ctrl/Cmd+C simply copies whatever is currently selected.
function QuantificationTable({
  results,
  sourceNote,
  selectedIds,
  onSelectRegion,
  onSelectRange,
  onDeleteRegion,
  onDeleteMany,
  onRequestDelete,
  onReorder,
  headerExtra,
  onCopyRegions,
  explore,
  detectorClipped = null,
  imageId = null
}: QuantificationTableProps): JSX.Element {
  // Prompt 305 (RS-1..RS-4): replicate groups. Not while exploring a review package's measurement (the groups are the author's; Set group writes the library)
  const viewOnly = useViewOnly()
  const [groupDialog, setGroupDialog] = useState<{ ids: string[]; current: string } | null>(null)
  const [statsView, setStatsView] = useQuantStatsView(imageId)
  const stats = useQuantStatistics(explore ? null : imageId, results, statsView)
  const groupNames = results.filter((r) => r.role === 'signal' && (r.groupName ?? '').trim() !== '').map((r) => (r.groupName ?? '').trim())
  const canSetGroup = imageId !== null && !explore && !viewOnly
  const setGroupEntry = (ids: string[]) => {
    const signalIds = ids.filter((id) => results.find((r) => r.regionId === id)?.role === 'signal')
    const currents = [...new Set(signalIds.map((id) => results.find((r) => r.regionId === id)?.groupName ?? ''))]
    return {
      label: 'Set group…',
      disabled: signalIds.length === 0,
      disabledReason: 'Only Signal entries have a group',
      onClick: () => setGroupDialog({ ids: signalIds, current: currents.length === 1 ? currents[0] : '' })
    }
  }
  const explored = explore ? exploredTable(results, explore.authorResults, explore.editedIds) : null
  const shownRows = explored ? explored.rows : results
  const columns = explored ? exploreColumns(explored.rows, explored.info) : buildQuantColumns(results)
  const isRemoved = (regionId: string): boolean => explored?.info.get(regionId)?.mark === REMOVED_MARK

  const signalRows = shownRows.filter((r) => r.role === 'signal')
  const backgroundRows = shownRows.filter((r) => r.role === 'background')
  // Table's current displayed order — Signal rows in Entry order, then Background rows pinned at
  // the bottom (§8.9.7) — is exactly what a Shift+click range spans, so it can legitimately
  // include a BG row when the range crosses the Signal/Background boundary.
  const displayOrder = [...signalRows, ...backgroundRows].map((r) => r.regionId)
  const [draggingId, setDraggingId] = useState<string | null>(null)
  const [dropIndex, setDropIndex] = useState<number | null>(null)
  // rev 169 — "the last row selected by a plain or Ctrl-click"; Shift+click reads it but never
  // moves it, so repeated Shift+clicks extend/shrink the same range rather than each other.
  const [anchorId, setAnchorId] = useState<string | null>(null)
  // rev 170 Task 4 — a double-clicked cell's own highlight/copy target, independent of row
  // selection. Cleared by any subsequent row click (handleRowClick) since that's a different,
  // incompatible selection mode.
  const [cellSelection, setCellSelection] = useState<{ regionId: string; columnKey: string } | null>(null)

  // Clicking a <tr>/<td> doesn't move keyboard focus by itself (neither is a naturally focusable
  // element) — without this, Ctrl/Cmd+C after a click silently does nothing because handleKeyDown
  // is bound to this scroll container, which never actually had focus. Found via an actual
  // clipboard read during R4-PANELS Task 4 verification, not by inspection alone. Derived from the
  // event's own currentTarget (a plain DOM reference) rather than a useRef — eslint's
  // react-hooks/refs rule flags a ref read reachable from a .map() render callback even when the
  // actual .current access only happens later, inside the click handler itself.
  function focusTable(event: React.MouseEvent): void {
    ;(event.currentTarget as HTMLElement).closest<HTMLElement>('.bs-quant-table-strip__scroll')?.focus()
  }

  function handleRowClick(regionId: string, event: React.MouseEvent): void {
    focusTable(event)
    setCellSelection(null)
    if (event.shiftKey) {
      const anchorIndex = anchorId ? displayOrder.indexOf(anchorId) : -1
      const clickedIndex = displayOrder.indexOf(regionId)
      if (anchorIndex < 0 || clickedIndex < 0) {
        // No usable anchor (first-ever click, or it scrolled out of the current result set) —
        // degrade to a plain click rather than a range of one confusingly-anchored row.
        onSelectRegion(regionId)
        setAnchorId(regionId)
        return
      }
      const [lo, hi] = anchorIndex <= clickedIndex ? [anchorIndex, clickedIndex] : [clickedIndex, anchorIndex]
      onSelectRange(displayOrder.slice(lo, hi + 1))
      return
    }
    if (event.ctrlKey || event.metaKey) {
      onSelectRegion(regionId, true)
      setAnchorId(regionId)
      return
    }
    onSelectRegion(regionId)
    setAnchorId(regionId)
  }

  function handleCellDoubleClick(regionId: string, columnKey: string, event: React.MouseEvent): void {
    event.stopPropagation()
    focusTable(event)
    setCellSelection({ regionId, columnKey })
  }

  // Shared between the Signal and Background row loops below so double-click selection/highlight
  // (rev 170 Task 4) is implemented once, not duplicated per loop.
  function renderCells(row: QuantResultRow): JSX.Element[] {
    return columns.map((c) => {
      const isCellSelected = cellSelection?.regionId === row.regionId && cellSelection?.columnKey === c.key
      return (
        <td
          key={c.key}
          className={[c.align === 'right' ? 'bs-quant-table__cell--right' : null, isCellSelected ? 'bs-quant-table__cell--selected' : null, c.key === 'exploredMark' || c.key === 'authorValue' ? 'bs-quant-table__cell--explore' : null]
            .filter(Boolean)
            .join(' ') || undefined}
          title={c.title?.(row)}
          onDoubleClick={(event) => handleCellDoubleClick(row.regionId, c.key, event)}
        >
          {c.render(row)}
          {c.key === 'entry' && (detectorClipped?.[row.regionId] ?? 0) > 0 && (
            <span className="bs-quant-clip-warn" role="img" aria-label={regionClippedTooltip(detectorClipped![row.regionId])} title={regionClippedTooltip(detectorClipped![row.regionId])}>
              ⚠
            </span>
          )}
        </td>
      )
    })
  }

  // rev 170 Task 2 — right-clicking a row that's part of a >1 selection acts on the WHOLE
  // selection (one deleteMany, one undo step, never a loop of single deletes); right-clicking a
  // row outside the current selection acts on just that row and selects it first, matching
  // standard multi-select list behaviour elsewhere in this app (see PanelList.tsx's own
  // isSelected-then-contextIds convention).
  function handleContextMenu(row: QuantResultRow, event: React.MouseEvent): void {
    event.preventDefault()
    if (isRemoved(row.regionId)) return // an author's region deleted while exploring: nothing to act on (Back restores it)
    if (selectedIds.has(row.regionId) && selectedIds.size > 1) {
      const ids = [...selectedIds]
      showContextMenu(event.clientX, event.clientY, [
        ...(canSetGroup ? [setGroupEntry(ids), { divider: true as const }] : []),
        ...(onCopyRegions ? [{ label: `Copy ${ids.length} regions`, inPackage: true, onClick: () => onCopyRegions(ids) }, { divider: true as const }] : []),
        { label: `Delete ${ids.length} regions`, inPackage: true, onClick: () => onDeleteMany(ids) }
      ])
      return
    }
    onSelectRegion(row.regionId)
    setAnchorId(row.regionId)
    showContextMenu(event.clientX, event.clientY, [
      ...(canSetGroup && row.role === 'signal' ? [setGroupEntry([row.regionId]), { divider: true as const }] : []),
      ...(onCopyRegions ? [{ label: 'Copy region', inPackage: true, onClick: () => onCopyRegions([row.regionId]) }, { divider: true as const }] : []),
      { label: 'Delete', inPackage: true, onClick: () => onDeleteRegion(row.regionId) }
    ])
  }

  function handleKeyDown(event: React.KeyboardEvent): void {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'c') {
      // rev 170 Task 4 — a double-clicked cell takes priority over row selection for copy: it's
      // the more specific, more recent action, and copying it must use the SAME unformatted
      // copyValue() every other copy path uses, never the rounded on-screen text.
      if (cellSelection) {
        const row = results.find((r) => r.regionId === cellSelection.regionId)
        const column = columns.find((c) => c.key === cellSelection.columnKey)
        if (row && column) {
          event.preventDefault()
          void writeClipboardText(column.copyValue(row))
        }
        return
      }
      if (selectedIds.size === 0) return
      event.preventDefault()
      const selectedRows = results.filter((r) => selectedIds.has(r.regionId))
      void writeClipboardText(rowsToTsv(explored ? columns : [...columns, detectorClippedColumn(detectorClipped)], selectedRows, false))
      return
    }

    // rev 172 Task 2 — Delete/Backspace requests confirmation for the whole selection (never a
    // loop of single deletes; the eventual deleteMany happens behind R5-CANVAS's modal, on
    // confirm). Deliberately does NOT fire while a cell is selected for copying (rev 170 Task 4 —
    // that's a different, incompatible pending action on this same keypress) or while focus is
    // actually in a text input/contentEditable somewhere.
    if ((event.key === 'Delete' || event.key === 'Backspace') && !cellSelection && selectedIds.size > 0) {
      if (isEditableTarget(event.target)) return
      event.preventDefault()
      onRequestDelete([...selectedIds])
    }
  }

  // MOT-5 (Prompt 280): `Copy table` says `Copied` on itself (it said nothing before)
  const { copied: tableCopied, confirm: confirmTableCopied } = useCopied()
  function copyTable(): void {
    // RS-5 (Prompt 305): the statistics tables follow the rows (tab-separated like the rows), when there are grouped entries
    const statsLines = !explored && stats && stats.groups.length > 0 ? `\n${statisticsCsvLines(stats, '\t').join('\n')}` : ''
    void writeClipboardText(explored ? exploredTableToTsv(explored) : `${tableToTsvWithClipping(results, detectorClipped)}${statsLines}`).then((ok) => ok && confirmTableCopied())
  }

  // Native HTML5 DnD, matching ChannelsPanel.tsx's own channel-reorder convention (≡ handle +
  // insertion line) — a lighter-weight established pattern in this codebase than
  // FigureGridCanvas's mouse-tracked drag system (§10.2.1), and a better fit for a plain row list.
  // See the report for why this reads §10.2.1's instruction as "the same convention" in spirit
  // (grip handle + live insertion-line indicator) rather than its literal implementation.
  function moveDraggedTo(insertionIndex: number): void {
    if (!draggingId) return
    const ids = signalRows.map((r) => r.regionId)
    const from = ids.indexOf(draggingId)
    if (from < 0) return
    ids.splice(from, 1)
    ids.splice(insertionIndex > from ? insertionIndex - 1 : insertionIndex, 0, draggingId)
    onReorder(ids)
    setDraggingId(null)
    setDropIndex(null)
  }

  return (
    <div className="bs-quant-table-strip" data-tutorial="quant-table">
      <div className="bs-quant-table-strip__toolbar">
        <span className="bs-quant-table-strip__title">Quantification results</span>
        {headerExtra}
        <button type="button" className="bs-btn bs-btn--sm bs-quant-table-strip__copy-all" onClick={copyTable} disabled={shownRows.length === 0}>
          <CopiedLabel copied={tableCopied} label="Copy table" />
        </button>
      </div>
      <div className="bs-quant-table-strip__scroll" tabIndex={0} onKeyDown={handleKeyDown}>
        <table className="bs-quant-table">
          <thead>
            <tr>
              <th className="bs-quant-table__handle-col" aria-hidden="true" />
              {columns.map((c) => (
                <th key={c.key} className={c.align === 'right' ? 'bs-quant-table__cell--right' : undefined}>
                  {c.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shownRows.length === 0 && (
              <tr>
                <td className="bs-quant-table__empty" colSpan={columns.length + 1}>
                  No regions drawn on this image yet.
                </td>
              </tr>
            )}
            {/* Signal rows: draggable via the ≡ handle, in table (Entry) order. */}
            {signalRows.map((row, signalIndex) => {
              const isSelected = selectedIds.has(row.regionId)
              return (
                <Fragment key={row.regionId}>
                  {dropIndex === signalIndex && (
                    <tr className="bs-quant-table__insertion-row" aria-hidden="true">
                      <td colSpan={columns.length + 1} />
                    </tr>
                  )}
                  <tr
                    className={[isSelected ? 'bs-quant-table__row--selected' : null, isRemoved(row.regionId) ? 'bs-quant-table__row--removed' : null].filter(Boolean).join(' ') || undefined}
                    onClick={(event) => handleRowClick(row.regionId, event)}
                    onContextMenu={(event) => handleContextMenu(row, event)}
                    onDragOver={(event) => {
                      if (!draggingId) return
                      event.preventDefault()
                      const bounds = event.currentTarget.getBoundingClientRect()
                      setDropIndex(event.clientY < bounds.top + bounds.height / 2 ? signalIndex : signalIndex + 1)
                    }}
                    onDrop={(event) => {
                      if (!draggingId) return
                      event.preventDefault()
                      moveDraggedTo(dropIndex ?? signalIndex)
                    }}
                  >
                    <td className="bs-quant-table__handle-col">
                      <button
                        type="button"
                        className="bs-btn-bare bs-quant-table__handle"
                        draggable={!isRemoved(row.regionId)}
                        disabled={isRemoved(row.regionId)}
                        aria-label={`Reorder Entry ${row.entryLabel}`}
                        title="Drag to reorder"
                        onClick={(event) => event.stopPropagation()}
                        onDragStart={(event) => {
                          event.stopPropagation()
                          event.dataTransfer.effectAllowed = 'move'
                          setDraggingId(row.regionId)
                        }}
                        onDragEnd={() => {
                          setDraggingId(null)
                          setDropIndex(null)
                        }}
                      >
                        ≡
                      </button>
                    </td>
                    {renderCells(row)}
                  </tr>
                </Fragment>
              )
            })}
            {dropIndex === signalRows.length && (
              <tr className="bs-quant-table__insertion-row" aria-hidden="true">
                <td colSpan={columns.length + 1} />
              </tr>
            )}

            {/* §8.9.7 rev 168 — Background rows pin to the bottom regardless of channel: no handle,
                not draggable, no participation in Signal reordering. */}
            {backgroundRows.map((row) => {
              const isSelected = selectedIds.has(row.regionId)
              return (
                <tr
                  key={row.regionId}
                  className={[isSelected ? 'bs-quant-table__row--selected' : null, isRemoved(row.regionId) ? 'bs-quant-table__row--removed' : null].filter(Boolean).join(' ') || undefined}
                  onClick={(event) => handleRowClick(row.regionId, event)}
                  onContextMenu={(event) => handleContextMenu(row, event)}
                >
                  <td className="bs-quant-table__handle-col" />
                  {renderCells(row)}
                </tr>
              )
            })}
          </tbody>
        </table>
        {imageId !== null && !explore && results.some((r) => r.role === 'signal') && <QuantStatisticsPanel imageId={imageId} stats={stats} view={statsView} onView={setStatsView} groupNames={groupNames} />}
      </div>
      {groupDialog && imageId !== null && <SetGroupDialog imageId={imageId} regionIds={groupDialog.ids} current={groupDialog.current} onClose={() => setGroupDialog(null)} />}
      {/* Prompt 133: NaN / +-Inf pixels of a float image are not measurements - excluded from the sum and from Area, and reported here. */}
      {results.some((r) => (r.nonFiniteCount ?? 0) > 0) && (
        <div className="bs-quant-table-strip__note" role="note">
          Not-a-number pixels excluded from the measurement:{' '}
          {results
            .filter((r) => (r.nonFiniteCount ?? 0) > 0)
            .map((r) => `${r.entryLabel} (${(r.nonFiniteCount ?? 0).toLocaleString('en-US')})`)
            .join(', ')}
        </div>
      )}
      {sourceNote && (
        <div className="bs-quant-table-strip__note" role="note">
          {sourceNote}
        </div>
      )}
    </div>
  )
}

export default QuantificationTable
