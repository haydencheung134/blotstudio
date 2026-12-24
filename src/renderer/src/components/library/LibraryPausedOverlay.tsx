// Prompt 258 (spec Rev 319 OC-5..OC-9) - the paused window. While the library is released (auto-release: idle, sleep or minimised), a calm card over the work area
// (the app's neutral dialog look, never the orange `temporary`; the one standout of the view) says `Paused: library free for other computers` and `Click anywhere or
// press a key to continue.`. Nothing under it can be clicked or typed into; the views keep what they show (their calls to the library wait in main until the re-take).
// The first click or key press re-takes: split detection (the split dialog; `Cancel` stays paused), another computer's fresh note (Prompt 257's warning; `Cancel`
// stays paused), `Waiting for OneDrive to bring the newest version…` (checks again every 5 s and goes on by itself; `Open this copy anyway`, `Cancel`), then the
// library opens again: when it changed on another computer, the page loads again (every view) and says `Library reloaded: it was changed on another computer.`.
// Also tells main when a typed-input dialog is open or a drag is in progress (OC-9: the release waits; the idle clock starts again when it ends).
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { PAUSED_HINT, PAUSED_TITLE, SYNC_WAIT_OPEN_ANYWAY, SYNC_WAIT_TITLE, syncWaitText, type RetakeOptions } from '../../../../shared/autoRelease'
import type { LibrarySplitReport } from '../../../../shared/librarySplit'
import type { OpenElsewhereReport } from '../../../../shared/libraryOpenNote'
import { formatTimestampFull } from '../filesystem/treeFormat'
import { userErrorText } from '../../../../shared/userErrorText'
import { watchQueuedText } from '../../../../shared/watchFolder'
import { switchLibraryInPlace } from '../../state/librarySwitch'
import LibraryOpenElsewhereDialog from './LibraryOpenElsewhereDialog'
import LibrarySplitDialog from './LibrarySplitDialog'
import './LibrarySplitDialog.css'

// the page loads again after a re-take that found the library changed: the toast and the tab are shown again after it (App reads these)
export const RELOADED_FLAG = 'bs-library-reloaded'
export const RELOADED_TAB = 'bs-library-reloaded-tab'

type Step =
  | { kind: 'card'; error?: string }
  | { kind: 'working' }
  | { kind: 'split'; report: LibrarySplitReport }
  | { kind: 'openElsewhere'; report: OpenElsewhereReport }
  | { kind: 'waiting'; computer: string; savedAt: string; checkEveryMs: number }

const DIALOG_SELECTOR = '[role="dialog"], [role="alertdialog"], [aria-modal="true"]'

// OC-9: a dialog the user typed into (until it closes), or a mouse button held down (a drag): main postpones the release
function useBusyReporter(): void {
  useEffect(() => {
    const typed = new Set<Element>()
    let pointerDown = false
    let dragging = false
    let sent = false
    const onInput = (event: Event): void => {
      const target = event.target as Element | null
      const dialog = target?.closest?.(DIALOG_SELECTOR)
      if (dialog && !dialog.closest('.bs-paused-overlay')) typed.add(dialog)
    }
    const down = (): void => {
      pointerDown = true
    }
    const up = (): void => {
      pointerDown = false
    }
    const dragOn = (): void => {
      dragging = true
    }
    const dragOff = (): void => {
      dragging = false
    }
    const report = (): void => {
      for (const el of [...typed]) if (!el.isConnected) typed.delete(el)
      const busy = pointerDown || dragging || typed.size > 0
      if (busy === sent) return
      sent = busy
      void window.api.library.setAutoReleaseBusy(busy).catch(() => undefined)
    }
    document.addEventListener('input', onInput, true)
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('pointerup', up, true)
    window.addEventListener('pointercancel', up, true)
    window.addEventListener('blur', up)
    document.addEventListener('dragstart', dragOn, true)
    document.addEventListener('dragend', dragOff, true)
    document.addEventListener('drop', dragOff, true)
    const timer = window.setInterval(report, 1000)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('input', onInput, true)
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('pointerup', up, true)
      window.removeEventListener('pointercancel', up, true)
      window.removeEventListener('blur', up)
      document.removeEventListener('dragstart', dragOn, true)
      document.removeEventListener('dragend', dragOff, true)
      document.removeEventListener('drop', dragOff, true)
      if (sent) void window.api.library.setAutoReleaseBusy(false).catch(() => undefined)
    }
  }, [])
}

// Prompt 259 (Y-2): a click, a key press or scrolling in the window restarts the idle clock, as an edit does (mouse moves alone do not, nor a scroll the app makes
// by itself). Told to main at most every 500 ms (the first one at once).
const ACTIVITY_EVERY_MS = 500
function useActivityReporter(): void {
  useEffect(() => {
    let last = 0
    const activity = (): void => {
      const now = Date.now()
      if (now - last < ACTIVITY_EVERY_MS) return
      last = now
      void window.api.library.noteAutoReleaseActivity().catch(() => undefined)
    }
    window.addEventListener('pointerdown', activity, true)
    window.addEventListener('keydown', activity, true)
    window.addEventListener('wheel', activity, { capture: true, passive: true }) // scrolling by wheel or touchpad; a scroll bar drag starts with a pointerdown, keys with a keydown
    return () => {
      window.removeEventListener('pointerdown', activity, true)
      window.removeEventListener('keydown', activity, true)
      window.removeEventListener('wheel', activity, { capture: true })
    }
  }, [])
}

function LibraryPausedOverlay({ activeTab }: { activeTab: string }): JSX.Element | null {
  useBusyReporter()
  useActivityReporter()
  const [paused, setPaused] = useState(false)
  const [step, setStep] = useState<Step>({ kind: 'card' })
  const options = useRef<RetakeOptions>({})
  const overlayRef = useRef<HTMLDivElement>(null)
  const working = useRef(false)
  const tabRef = useRef(activeTab)
  useEffect(() => {
    tabRef.current = activeTab
  }, [activeTab])

  // Prompt 286 (K-19): files waiting in the watched folder while paused (`3 new files in Scans: Import now`; the click that re-takes imports them)
  const [queued, setQueued] = useState<{ count: number; folderName: string } | null>(null)
  useEffect(() => {
    if (!paused) {
      setQueued(null)
      return
    }
    const load = (): void =>
      void window.api.library
        .watchFolderState()
        .then((s) => setQueued(s.queued > 0 && s.folder ? { count: s.queued, folderName: s.folder.split(/[\\/]/).filter(Boolean).pop() ?? s.folder } : null))
        .catch(() => undefined)
    load()
    return window.api.library.onWatchFolderChanged(load)
  }, [paused])

  useEffect(() => {
    void window.api.library.autoReleaseState().then((s) => setPaused(s.paused)).catch(() => undefined)
    return window.api.library.onAutoReleaseChanged((s) => {
      setPaused(s.paused)
      if (s.paused) {
        options.current = {}
        setStep({ kind: 'card' })
      }
    })
  }, [])

  // `quiet`: the wait's own re-check (the waiting card stays as it is until something changes)
  const retake = useCallback(async (more: RetakeOptions, quiet = false): Promise<void> => {
    if (working.current) return
    working.current = true
    options.current = { ...options.current, ...more }
    if (!quiet) setStep({ kind: 'working' })
    try {
      const r = await window.api.library.retake(options.current)
      if (r.kind === 'done') {
        if (r.reloaded) {
          // OC-8: every view is loaded again before any edit (the stores of the old file are dropped with the page)
          window.sessionStorage.setItem(RELOADED_FLAG, '1')
          window.sessionStorage.setItem(RELOADED_TAB, tabRef.current)
          window.location.reload()
          return
        }
        options.current = {}
        setPaused(false)
        setStep({ kind: 'card' })
      } else if (r.kind === 'split') setStep({ kind: 'split', report: r.report })
      else if (r.kind === 'openElsewhere') setStep({ kind: 'openElsewhere', report: r.report })
      else if (r.kind === 'waiting') setStep((prev) => (prev.kind === 'waiting' && prev.computer === r.computer && prev.savedAt === r.savedAt ? prev : { kind: 'waiting', computer: r.computer, savedAt: r.savedAt, checkEveryMs: r.checkEveryMs }))
      else {
        options.current = {}
        setStep({ kind: 'card', error: r.error })
      }
    } catch (error) {
      options.current = {}
      setStep({ kind: 'card', error: userErrorText(error) ?? 'The library could not be opened again.' })
    } finally {
      working.current = false
    }
  }, [])

  const backToCard = useCallback((): void => {
    options.current = {}
    setStep({ kind: 'card' })
  }, [])

  // the card: the first click or key press anywhere re-takes; nothing under it gets the event
  const onCard = paused && step.kind === 'card'
  useEffect(() => {
    if (!paused) return
    const onKey = (event: KeyboardEvent): void => {
      const inside = overlayRef.current?.contains(event.target as Node) ?? false
      if (onCard) {
        // the idle pill never blocks: the key goes through, and re-takes the library (calls to it wait in main until it is open)
        if (['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) return
        void retake({})
      } else if (!inside) {
        event.preventDefault()
        event.stopImmediatePropagation()
      }
    }
    const onPointer = (): void => {
      if (onCard) void retake({})
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('pointerdown', onPointer, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('pointerdown', onPointer, true)
    }
  }, [paused, onCard, retake])

  // the wait checks again by itself
  const waitEvery = paused && step.kind === 'waiting' ? step.checkEveryMs : null
  useEffect(() => {
    if (waitEvery === null) return
    const timer = window.setInterval(() => void retake({}, true), Math.max(200, waitEvery))
    return () => window.clearInterval(timer)
  }, [waitEvery, retake])

  if (!paused) return null

  const useWhileOpen = (fileName: string, dontShowAgain: boolean, keptName: string): void => {
    void switchLibraryInPlace('Opening the other version…', async () => {
      const result = await window.api.library.resolveSplit({ kind: 'use', fileName, dontShowAgain, keptName })
      return result.ok ? null : (result.error ?? 'The versions could not be swapped.')
    })
  }

  const cardLike = step.kind === 'card' || step.kind === 'working'
  const label = step.kind === 'working' ? 'Reopening library…' : step.kind === 'card' && step.error ? 'Library idle: could not reopen, click to retry' : 'Library idle: released'
  // a small pill next to the library button in the top bar (the slot is TopBar's); a fixed corner pill when there is no slot
  const slot = typeof document !== 'undefined' ? document.getElementById('bs-library-pill-slot') : null
  const pill = (
    <button
      type="button"
      className={`bs-btn-bare bs-idle-pill${slot ? '' : ' bs-idle-pill--fixed'}`}
      data-paused-step={step.kind}
      title={step.kind === 'card' && step.error ? step.error : `${PAUSED_TITLE}. ${PAUSED_HINT}`}
      onClick={() => void retake({})}
    >
      <span className="bs-idle-pill-dot" aria-hidden="true" />
      {label}
      {queued && step.kind === 'card' && !step.error && (
        <span className="bs-idle-pill-queued" data-watch-queued="">
          {' · '}
          {watchQueuedText(queued.count, queued.folderName)}
        </span>
      )}
    </button>
  )

  return (
    <>
      {cardLike && (slot ? createPortal(pill, slot) : pill)}
      {!cardLike && (
    <div
      ref={overlayRef}
      className={`bs-split-overlay bs-paused-overlay${step.kind === 'split' || step.kind === 'openElsewhere' ? ' bs-paused-overlay--bare' : ''}`}
      data-paused-step={step.kind}
    >
      {step.kind === 'waiting' && (
        <div
          className="bs-split-dialog bs-paused-card bs-sync-wait"
          role="dialog"
          aria-modal="true"
          aria-labelledby="bs-sync-wait-title"
          onKeyDown={(event) => {
            if (event.key !== 'Escape') return
            event.preventDefault()
            backToCard()
          }}
        >
          <h2 id="bs-sync-wait-title" className="bs-split-title">{SYNC_WAIT_TITLE}</h2>
          <p className="bs-split-text">{syncWaitText(step.computer, formatTimestampFull(step.savedAt))}</p>
          <div className="bs-split-actions">
            <span className="bs-split-actions-gap" />
            <button type="button" className="bs-btn bs-split-btn bs-sync-wait-open" onClick={() => void retake({ openThisCopy: true })}>
              {SYNC_WAIT_OPEN_ANYWAY}
            </button>
            <button type="button" className="bs-btn bs-btn--primary bs-split-btn bs-split-btn--primary bs-sync-wait-cancel" autoFocus onClick={backToCard}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {step.kind === 'openElsewhere' && <LibraryOpenElsewhereDialog report={step.report} onDone={backToCard} onAnswer={(kind) => (kind === 'open' ? void retake({ openAnyway: true }) : backToCard())} />}
      {step.kind === 'split' && (
        <LibrarySplitDialog report={step.report} libraryOpen onUseWhileOpen={useWhileOpen} onOpenWhileOpen={() => void retake({ skipSplit: true })} onDone={(status) => (status ? void retake({ skipSplit: true }) : backToCard())} />
      )}
    </div>
      )}
    </>
  )
}

export default LibraryPausedOverlay
