// Prompt 236 (spec Rev 310 IR-2) - `Re-draw and compare` in an open review package. Started from the review pill or `Finish ▾`; the run and its result live here (outside
// any window that starts it) and the result window is rendered once at the top of the app (RedrawCompareHost), as `Verify passport` is. Each figure of the package
// is drawn again by the export code (renderExportPng = exportPanelToPng, 3x on white: how `standard/<figure>.png` was drawn) and main compares it with that PNG.
// Read only: nothing is written into the package, its cache folder or its database.
import { useSyncExternalStore } from 'react'
import { renderExportPng } from '../components/gallery/galleryExport'
import { emptyLayoutRecord } from '../components/figures/figureExport'
import { localIsoWithOffset } from '../../../shared/passport/buildPassport'
import { userErrorText } from '../../../shared/userErrorText'
import type { RedrawFigureOutcome, RedrawReportFacts } from '../../../shared/redrawCompare'

export interface RedrawState {
  open: boolean
  running: boolean
  stopRequested: boolean
  stopped: boolean
  current: number // 1-based figure being drawn
  total: number
  outcomes: RedrawFigureOutcome[]
  differences: Record<string, string> // panelId -> the differences picture as a data: URL
  facts: RedrawReportFacts | null
  error: string | null
}

const idle = (): RedrawState => ({ open: false, running: false, stopRequested: false, stopped: false, current: 0, total: 0, outcomes: [], differences: {}, facts: null, error: null })
let state: RedrawState = idle()
let runId = 0 // a run that was closed (or replaced) stops touching the state
const listeners = new Set<() => void>()
function set(patch: Partial<RedrawState>): void {
  state = { ...state, ...patch }
  listeners.forEach((l) => l())
}
function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
export function useRedrawState(): RedrawState {
  return useSyncExternalStore(subscribe, () => state)
}
export function redrawStateNow(): RedrawState {
  return state
}

export function stopRedrawCompare(): void {
  if (state.running) set({ stopRequested: true })
}

export function closeRedrawCompare(): void {
  if (state.running) set({ stopRequested: true })
  runId++
  state = idle()
  listeners.forEach((l) => l())
}

// one run over every figure of the package, one at a time; `Stop` ends it after the figure being drawn
export async function startRedrawCompare(): Promise<void> {
  if (state.running) {
    set({ open: true })
    return
  }
  const token = ++runId
  const live = (): boolean => token === runId
  state = { ...idle(), open: true, running: true }
  listeners.forEach((l) => l())
  try {
    const start = await window.api.reviewPackage.redrawStart()
    if (!live()) return
    if (!start.ok) {
      set({ running: false, error: start.reason })
      return
    }
    const total = start.figures.length
    set({ total, facts: { packageName: start.packageName, packageSha256: start.packageSha256, appVersion: start.appVersion, date: localIsoWithOffset(new Date()), total, stopped: false } })
    for (let i = 0; i < total; i++) {
      if (!live()) return
      if (state.stopRequested) break
      const f = start.figures[i]
      set({ current: i + 1 })
      let outcome: RedrawFigureOutcome
      if (!f.hasPng) outcome = { kind: 'failed', panelId: f.panelId, name: f.name, reason: 'the package holds no PNG for this figure' }
      else {
        try {
          const layout = emptyLayoutRecord()
          const drawn = await renderExportPng(f.panelId, layout)
          const compared = await window.api.reviewPackage.redrawCompare({ panelId: f.panelId, png: await drawn.blob.arrayBuffer(), layout })
          if (!compared.ok) outcome = { kind: 'failed', panelId: f.panelId, name: f.name, reason: compared.reason }
          else {
            outcome = { kind: 'compared', panelId: f.panelId, name: f.name, result: compared.result }
            if (compared.result.verdict === 'differs' && compared.differencesDataUrl && live()) set({ differences: { ...state.differences, [f.panelId]: compared.differencesDataUrl } })
          }
        } catch (e) {
          outcome = { kind: 'failed', panelId: f.panelId, name: f.name, reason: `the figure could not be drawn (${userErrorText(e) ?? 'unknown error'})` }
        }
      }
      if (!live()) return // closed while drawing: the result is not kept
      set({ outcomes: [...state.outcomes, outcome] })
    }
    const stopped = state.outcomes.length < total
    set({ running: false, stopped, stopRequested: false, facts: state.facts ? { ...state.facts, stopped } : null })
  } catch (e) {
    if (live()) set({ running: false, error: userErrorText(e) ?? 'Could not re-draw the figures.' })
  }
}
