// Prompt 305 (spec Rev 338 RS-1..RS-4): replicate groups and their statistics in Quantify.
//   SetGroupDialog       - `Set group…` from the table's row menu (one or several Signal rows): free text, suggestions from this image, then the library.
//   AddBlotDialog        - `Add another blot…`: other images of the library with quantification; their entries join by group name.
//   QuantStatisticsPanel - the `Statistics` section under the Quantify table: `Control group`, the `Blot: <name>` chips, the group table and the comparisons table.
//   QuantGroupChart      - the Quantify chart in `Show: Groups` (the shared chart layout: mean bars, SD / SEM, replicate dots, brackets).
import { useEffect, useMemo, useRef, useState } from 'react'
import type { QuantGroupSuggestions, QuantifiedImage } from '../../../../shared/quantificationTypes'
import { formatP, groupChartInput, NEEDS_REPLICATES_NOTE, sig3, testLabel, type QuantStatistics, type QuantStatsViewSettings } from '../../../../shared/quantStats'
import { layoutChart } from '../../../../shared/chartLayout'
import { entryColour } from '../../../../shared/chartTypes'
import { makeChartMeasurer } from '../figures/chartDraw'
import { runMutation } from '../../state/mutationRunner'
import { notifyDataChanged } from '../../state/dataInvalidation'
import { showToast } from '../../state/toast'
import { userErrorText } from '../../../../shared/userErrorText'
import './QuantStatistics.css'

export async function applyGroup(regionIds: string[], groupName: string | null): Promise<void> {
  try {
    await runMutation(() => window.api.quantification.setGroup(regionIds, groupName))
    notifyDataChanged('quantification_regions')
  } catch (error) {
    showToast(userErrorText(error) ?? 'Could not set the group.', 'error')
  }
}

export function SetGroupDialog({ imageId, regionIds, current, onClose }: { imageId: string; regionIds: string[]; current: string; onClose: () => void }): JSX.Element {
  const [value, setValue] = useState(current)
  const [suggestions, setSuggestions] = useState<QuantGroupSuggestions>({ image: [], library: [] })
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
    let cancelled = false
    void window.api.quantification.groupSuggestions(imageId).then(
      (s) => !cancelled && setSuggestions(s),
      () => undefined
    )
    return () => {
      cancelled = true
    }
  }, [imageId])
  const typed = value.trim().toLowerCase()
  const shown = [...suggestions.image, ...suggestions.library].filter((s) => typed === '' || s.toLowerCase().includes(typed)).slice(0, 12)
  const commit = (name: string | null): void => {
    onClose()
    void applyGroup(regionIds, name)
  }
  return (
    <div className="bs-modal-overlay" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="bs-quant-group-dialog" role="dialog" aria-label="Set group" onKeyDown={(event) => event.key === 'Escape' && onClose()}>
        <div className="bs-quant-group-dialog__title">{regionIds.length === 1 ? 'Set group' : `Set group of ${regionIds.length} entries`}</div>
        <p className="bs-quant-group-dialog__help">Entries with the same group name are replicates of one condition. Leave it empty for no group.</p>
        <input
          ref={inputRef}
          className="bs-quant-group-dialog__input"
          aria-label="Group name"
          value={value}
          maxLength={80}
          placeholder="Group name, e.g. Control"
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              commit(value.trim() === '' ? null : value)
            }
          }}
        />
        {shown.length > 0 && (
          <div className="bs-quant-group-dialog__suggestions" role="listbox" aria-label="Group suggestions">
            {shown.map((s) => (
              <button key={s} type="button" role="option" aria-selected={s === value.trim()} className="bs-btn bs-btn--sm bs-quant-group-chip" onClick={() => commit(s)}>
                {s}
              </button>
            ))}
          </div>
        )}
        <div className="bs-quant-group-dialog__actions">
          {current !== '' && (
            <button type="button" className="bs-btn" onClick={() => commit(null)}>
              Remove group
            </button>
          )}
          <span className="bs-quant-group-dialog__spacer" />
          <button type="button" className="bs-btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="bs-btn bs-btn--primary" onClick={() => commit(value.trim() === '' ? null : value)}>
            Set group
          </button>
        </div>
      </div>
    </div>
  )
}

function AddBlotDialog({ imageId, chosen, onAdd, onClose }: { imageId: string; chosen: string[]; onAdd: (ids: string[]) => void; onClose: () => void }): JSX.Element {
  const [images, setImages] = useState<QuantifiedImage[] | null>(null)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  useEffect(() => {
    let cancelled = false
    void window.api.quantification.quantifiedImages().then(
      (list) => !cancelled && setImages(list.filter((i) => i.imageId !== imageId && !chosen.includes(i.imageId))),
      () => !cancelled && setImages([])
    )
    return () => {
      cancelled = true
    }
  }, [imageId, chosen])
  return (
    <div className="bs-modal-overlay" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="bs-quant-group-dialog" role="dialog" aria-label="Add another blot" onKeyDown={(event) => event.key === 'Escape' && onClose()}>
        <div className="bs-quant-group-dialog__title">Add another blot</div>
        <p className="bs-quant-group-dialog__help">Its entries join this table's statistics by group name. With a control group, each blot is scaled to its own control first.</p>
        {images === null ? (
          <div className="bs-quant-stats__note">Loading…</div>
        ) : images.length === 0 ? (
          <div className="bs-quant-stats__note">No other image of this library has quantification yet.</div>
        ) : (
          <div className="bs-quant-blot-list">
            {images.map((i) => (
              <label key={i.imageId} className="bs-quant-blot-list__row">
                <input
                  type="checkbox"
                  checked={picked.has(i.imageId)}
                  onChange={(event) => {
                    const next = new Set(picked)
                    if (event.target.checked) next.add(i.imageId)
                    else next.delete(i.imageId)
                    setPicked(next)
                  }}
                />
                <span className="bs-quant-blot-list__name">{i.name}</span>
                <span className="bs-quant-blot-list__meta">{i.groupedCount === 0 ? `${i.signalCount} entries, no groups yet` : `${i.groupedCount} of ${i.signalCount} entries in groups`}</span>
              </label>
            ))}
          </div>
        )}
        <div className="bs-quant-group-dialog__actions">
          <span className="bs-quant-group-dialog__spacer" />
          <button type="button" className="bs-btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="bs-btn bs-btn--primary"
            disabled={picked.size === 0}
            onClick={() => {
              onAdd([...picked])
              onClose()
            }}
          >
            Add
          </button>
        </div>
      </div>
    </div>
  )
}

function useImageNames(ids: string[]): Record<string, string> {
  const [names, setNames] = useState<Record<string, string>>({})
  const key = ids.join(',')
  useEffect(() => {
    if (key === '') return
    let cancelled = false
    void window.api.quantification.quantifiedImages().then(
      (list) => !cancelled && setNames(Object.fromEntries(list.map((i) => [i.imageId, i.name]))),
      () => undefined
    )
    return () => {
      cancelled = true
    }
  }, [key])
  return names
}

export function QuantStatisticsPanel({
  imageId,
  stats,
  view,
  onView,
  groupNames
}: {
  imageId: string
  stats: QuantStatistics | null
  view: QuantStatsViewSettings
  onView: (patch: Partial<QuantStatsViewSettings>) => void
  groupNames: string[] // the open table's group names (the Control group choices; the pooled blots' join by name)
}): JSX.Element | null {
  const [adding, setAdding] = useState(false)
  const names = useImageNames(view.extraImageIds)
  const choices = useMemo(() => {
    const seen = new Set<string>()
    const out: string[] = []
    for (const n of [...groupNames, ...(stats?.groups.map((g) => g.name) ?? [])]) {
      const k = n.trim().toLowerCase()
      if (k === '' || seen.has(k)) continue
      seen.add(k)
      out.push(n.trim())
    }
    return out
  }, [groupNames, stats])
  if (choices.length === 0 && view.extraImageIds.length === 0) {
    return (
      <section className="bs-quant-stats" aria-label="Statistics">
        <div className="bs-quant-stats__heading">Statistics</div>
        <div className="bs-quant-stats__note">Right-click entries and choose Set group… to mark replicates (the same group name = one condition).</div>
      </section>
    )
  }
  const controlValue = view.controlGroup ?? ''
  return (
    <section className="bs-quant-stats" aria-label="Statistics">
      <div className="bs-quant-stats__heading">Statistics</div>
      <div className="bs-quant-stats__controls">
        <label className="bs-quant-stats__control">
          Control group{' '}
          <select aria-label="Control group" value={choices.some((c) => c.toLowerCase() === controlValue.toLowerCase()) ? choices.find((c) => c.toLowerCase() === controlValue.toLowerCase()) : ''} onChange={(event) => onView({ controlGroup: event.target.value === '' ? null : event.target.value })}>
            <option value="">None</option>
            {choices.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
        <div className="bs-quant-stats__chips" aria-label="Blots in the statistics">
          {view.extraImageIds.map((id) => (
            <span key={id} className="bs-quant-blot-chip">
              Blot: {names[id] ?? 'an image no longer quantified'}
              <button type="button" className="bs-btn-bare bs-quant-blot-chip__remove" aria-label={`Remove blot ${names[id] ?? ''}`.trim()} title="Remove this blot from the statistics" onClick={() => onView({ extraImageIds: view.extraImageIds.filter((x) => x !== id) })}>
                ×
              </button>
            </span>
          ))}
          <button type="button" className="bs-btn bs-btn--sm" onClick={() => setAdding(true)}>
            Add another blot…
          </button>
        </div>
      </div>
      {stats && stats.groups.length > 0 ? (
        <>
          <table className="bs-quant-stats__table" aria-label="Groups">
            <thead>
              <tr>
                <th>Group</th>
                <th className="bs-quant-table__cell--right">n</th>
                <th className="bs-quant-table__cell--right">Mean</th>
                <th className="bs-quant-table__cell--right">SD</th>
                <th className="bs-quant-table__cell--right">SEM</th>
              </tr>
            </thead>
            <tbody>
              {stats.groups.map((g) => (
                <tr key={g.name} title={g.tested ? undefined : NEEDS_REPLICATES_NOTE}>
                  <td>
                    {g.name}
                    {!g.tested && <span className="bs-quant-stats__muted"> ({NEEDS_REPLICATES_NOTE.toLowerCase()})</span>}
                  </td>
                  <td className="bs-quant-table__cell--right">{g.n}</td>
                  <td className="bs-quant-table__cell--right">{sig3(g.mean)}</td>
                  <td className="bs-quant-table__cell--right">{sig3(g.sd)}</td>
                  <td className="bs-quant-table__cell--right">{sig3(g.sem)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {stats.comparisons.length > 0 && (
            <table className="bs-quant-stats__table" aria-label="Comparisons">
              <thead>
                <tr>
                  <th>Comparison</th>
                  <th>Test</th>
                  <th className="bs-quant-table__cell--right">p</th>
                  <th>Significance</th>
                </tr>
              </thead>
              <tbody>
                {stats.comparisons.map((c) => (
                  <tr key={`${c.a}|${c.b}`}>
                    <td>{`${c.a} vs ${c.b}`}</td>
                    <td>{testLabel(c.test)}</td>
                    <td className="bs-quant-table__cell--right">{formatP(c.p)}</td>
                    <td>{c.stars}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {stats.anova && <div className="bs-quant-stats__note">{`One-way ANOVA: F(${stats.anova.df1}, ${stats.anova.df2}) = ${sig3(stats.anova.f)}, ${formatP(stats.anova.p).startsWith('p') ? formatP(stats.anova.p) : `p = ${formatP(stats.anova.p)}`}`}</div>}
          {stats.test === null && <div className="bs-quant-stats__note">At least two groups with 2 or more replicates are needed for a test.</div>}
          {stats.notes.map((n) => (
            <div key={n} className="bs-quant-stats__note">
              {n}
            </div>
          ))}
        </>
      ) : (
        <div className="bs-quant-stats__note">No grouped entry has a value yet.</div>
      )}
      {adding && <AddBlotDialog imageId={imageId} chosen={view.extraImageIds} onAdd={(ids) => onView({ extraImageIds: [...view.extraImageIds, ...ids] })} onClose={() => setAdding(false)} />}
    </section>
  )
}

const SCREEN_FONT = 12 // RS-4: chart text 12 px or larger on screen
const measure = makeChartMeasurer('Segoe UI, system-ui, sans-serif')

export function QuantGroupChart({ stats, view, width, yTitle }: { stats: QuantStatistics; view: QuantStatsViewSettings; width: number; yTitle: string }): JSX.Element {
  const height = Math.round(Math.max(190, width * 0.95))
  const input = groupChartInput(stats, view.errorBars, view.showNs, (_name, i) => entryColour(i))
  const layout = layoutChart({
    width,
    height,
    bars: [],
    yTitle,
    fontSize: SCREEN_FONT,
    textColour: 'currentColor',
    lineColour: 'currentColor',
    lineThickness: 1,
    barWidthPct: 60,
    valueLabels: false,
    startAtZero: true,
    measure,
    groups: input
  })
  return (
    <svg className="bs-quant-group-chart" width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${yTitle} by group`}>
      {layout.bars.map((b) => (
        <rect key={`b${b.index}`} x={b.x} y={b.y} width={b.width} height={b.height} fill={b.colour} opacity={0.85}>
          <title>{`${stats.groups[b.index]?.name}: mean ${sig3(stats.groups[b.index]?.mean ?? null)}, n = ${stats.groups[b.index]?.n}`}</title>
        </rect>
      ))}
      {layout.lines.map((l, i) => (
        <line key={`l${i}`} x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} stroke="currentColor" strokeWidth={1} data-role={l.role} />
      ))}
      {layout.dots.map((d, i) => (
        <circle key={`d${i}`} cx={d.x} cy={d.y} r={d.r} className="bs-quant-group-chart__dot" />
      ))}
      {layout.texts.map((t, i) => (
        <text key={`t${i}`} x={t.x} y={t.y} textAnchor={t.anchor} fontSize={SCREEN_FONT} fill="currentColor" transform={t.rotate !== 0 ? `rotate(${t.rotate}, ${t.x}, ${t.y})` : undefined} data-role={t.role}>
          {t.text}
        </text>
      ))}
    </svg>
  )
}
