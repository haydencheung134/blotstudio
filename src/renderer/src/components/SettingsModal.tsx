import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { SETTINGS_PAGES, nextSettingsPage, settingsPage, settingsTabTarget, type SettingsPageId } from '../../../shared/settingsPages'
import { showSettingsPage, takeSettingsFocus, useSettingsPage } from '../state/settingsPage'
import { useTutorialSession } from '../state/tutorial'
import { useViewOnly } from '../state/viewOnly'
import AiSettings from './settings/AiSettings'
import AntibodySettings from './settings/AntibodySettings'
import AppearanceSettings from './settings/AppearanceSettings'
import DisplaySettings from './settings/DisplaySettings'
import ExportSettings, { useWriteAllFigures } from './settings/ExportSettings'
import GeneralSettings from './settings/GeneralSettings'
import ImportSettings from './settings/ImportSettings'
import LadderSettings, { LaddersFound } from './settings/LadderSettings'
import PredictionSettings from './settings/PredictionSettings'
import ShortcutSettings from './settings/ShortcutSettings'
import SigningSettings from './settings/SigningSettings'
import StorageSettings, { useStorageModel } from './settings/StorageSettings'
import TutorialSettings from './settings/TutorialSettings'
import { SettingsSection, SettingsViewContext, type SettingsView } from './settings/settingsControls'
import { AppSettingsContext, useAppSettings } from './settings/useAppSettings'
import './SettingsModal.css'

interface SettingsModalProps {
  isOpen: boolean
  onClose: () => void
}

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'
const NO_HITS: ReadonlySet<SettingsPageId> = new Set()

// §3.7 (rev 209), ST-1..ST-5 (Prompt 343, spec Rev 358, settings mock-up 2) - the Settings window: modal, NO Save button (every change applies live and is written at once). The
// list of pages with `Find a setting` above it on the left, the page beside it, the X (or Esc) closes it. One size on every page. Each page is a file in settings/.
function SettingsModal({ isOpen, onClose }: SettingsModalProps): JSX.Element | null {
  const page = useSettingsPage() // session memory in state/settingsPage.ts
  const viewOnly = useViewOnly()
  const tutorial = useTutorialSession()
  const appSettings = useAppSettings(isOpen)
  // these go on when another page is shown or the window closes
  const storage = useStorageModel(isOpen, viewOnly)
  const writeAll = useWriteAllFigures(isOpen)

  const dialogRef = useRef<HTMLDivElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const findRef = useRef<HTMLInputElement>(null)
  const tabRefs = useRef(new Map<SettingsPageId, HTMLButtonElement>())

  // ST-5: `Find a setting`. Each row on the drawn pages decides whether it is found (settingsControls.tsx); the pages with a found row are read back here.
  const [find, setFind] = useState('')
  const query = find.trim()
  const [hits, setHits] = useState<ReadonlySet<SettingsPageId>>(NO_HITS)
  useEffect(() => setFind(''), [isOpen, page])
  useLayoutEffect(() => {
    const body = bodyRef.current
    if (!isOpen || !body || query === '') return
    const read = (): void => {
      const now = SETTINGS_PAGES.filter((p) => body.querySelector(`[data-settings-section="${p.id}"] [data-find]:not([hidden])`)).map((p) => p.id)
      setHits((before) => (before.size === now.length && now.every((id) => before.has(id)) ? before : new Set(now)))
    }
    read()
    const observer = new MutationObserver(read)
    observer.observe(body, { subtree: true, childList: true, attributes: true, attributeFilter: ['hidden'] })
    return () => observer.disconnect()
  }, [isOpen, query])

  const open = useCallback((id: SettingsPageId): void => {
    setFind('')
    showSettingsPage(id)
    tabRefs.current.get(id)?.focus()
  }, [])
  const view = useMemo<SettingsView>(() => ({ page, query, hits, open }), [page, query, hits, open])

  // SP-3: a new page starts at its top
  useLayoutEffect(() => {
    if (bodyRef.current) bodyRef.current.scrollTop = 0
  }, [page, isOpen, query])
  // Prompt 186: a tutorial step that points into this window (Verify passport) has its control in view when the window opens
  useEffect(() => {
    if (isOpen && tutorial) dialogRef.current?.querySelector('.bs-settings-body [data-tutorial]')?.scrollIntoView({ block: 'nearest' })
  }, [isOpen, tutorial, page])

  // SP-2: Up / Down / Home / End move through the list and show the page (focus follows); Tab leaves the list into the page
  const onTabKey = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (query !== '') {
      // while searching the keys only walk the pages with a result; Enter opens one
      const found = SETTINGS_PAGES.filter((p) => hits.has(p.id))
      const at = found.findIndex((p) => tabRefs.current.get(p.id) === document.activeElement)
      const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: found.length - 1 }[event.key]
      if (next === undefined) return
      event.preventDefault()
      tabRefs.current.get(found[next]?.id)?.focus()
      return
    }
    const to = nextSettingsPage(page, event.key)
    if (to === null) return
    event.preventDefault()
    event.stopPropagation()
    open(to)
  }

  const onEscape = useRef(onClose)
  useEffect(() => {
    onEscape.current = () => {
      if (find === '') return onClose()
      setFind('')
      findRef.current?.focus()
    }
  })
  // Focus moves into the window on open and returns to whatever had it on close; Tab / Shift+Tab stay inside while open; Esc empties the search, then closes (captured, so the
  // canvas underneath never also sees it).
  useEffect(() => {
    if (!isOpen) return
    const opener = document.activeElement as HTMLElement | null
    const dialog = dialogRef.current
    // Prompt 250 (SP-2): focus starts on the selected list entry (Tab goes on into its page); LC-3 (Prompt 337): or on the control the opener asked for
    const asked = takeSettingsFocus()
    const start = (asked && dialog?.querySelector<HTMLElement>(asked)) || dialog?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]') || dialog?.querySelector<HTMLElement>(FOCUSABLE)
    start?.focus()
    const onKeyDown = (event: KeyboardEvent): void => {
      // Prompt 186: a window opened above this one (`Verify passport`) owns the keys: Escape closes IT, and Tab is not pulled back into Settings
      const overlays = document.querySelectorAll('.bs-modal-overlay')
      if (overlays.length > 0 && overlays[overlays.length - 1] !== dialog?.closest('.bs-modal-overlay')) return
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        onEscape.current()
        return
      }
      if (event.key !== 'Tab' || !dialog) return
      const items = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.tabIndex >= 0 && el.offsetParent !== null) // the list's other entries (tabIndex -1) are reached by arrows
      if (items.length === 0) return
      const first = items[0]
      const last = items[items.length - 1]
      const active = document.activeElement
      if (!dialog.contains(active)) {
        event.preventDefault()
        first.focus()
      } else if (event.shiftKey && active === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && active === last) {
        event.preventDefault()
        first.focus()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      opener?.focus?.()
    }
  }, [isOpen])

  if (!isOpen) return null
  const searching = query !== ''
  // the one list entry Tab reaches: the selected page, or while searching the first page with a result
  const tabStop = searching ? SETTINGS_PAGES.find((p) => hits.has(p.id))?.id : page
  return (
    <div className="bs-modal-overlay" onClick={onClose}>
      <div ref={dialogRef} className="bs-settings-modal" role="dialog" aria-modal="true" aria-label="Settings" onClick={(event) => event.stopPropagation()}>
        <div className="bs-settings-side">
          <h2 className="bs-settings-title">Settings</h2>
          <input ref={findRef} type="search" className="bs-settings-input bs-settings-find" placeholder="Find a setting" aria-label="Find a setting" autoComplete="off" spellCheck={false} value={find} onChange={(event) => setFind(event.target.value)} />
          <div className="bs-settings-nav" role="tablist" aria-orientation="vertical" aria-label="Settings pages" onKeyDown={onTabKey}>
            {SETTINGS_PAGES.map((p, i) => {
              const selected = !searching && page === p.id
              return (
                <Fragment key={p.id}>
                  {p.group !== '' && p.group !== SETTINGS_PAGES[i - 1]?.group && (
                    <div className="bs-settings-nav-group" role="presentation">
                      {p.group}
                    </div>
                  )}
                  <button
                    ref={(el) => {
                      if (el) tabRefs.current.set(p.id, el)
                      else tabRefs.current.delete(p.id)
                    }}
                    type="button"
                    role="tab"
                    id={`${p.elementId}-tab`}
                    aria-selected={selected}
                    aria-controls={selected ? p.elementId : undefined}
                    tabIndex={tabStop === p.id ? 0 : -1}
                    disabled={searching && !hits.has(p.id)}
                    className={`bs-btn-bare bs-settings-nav-item${selected ? ' bs-settings-nav-item--selected' : ''}`}
                    data-tutorial={settingsTabTarget(p.id)}
                    data-settings-page={p.id}
                    onClick={() => open(p.id)}
                  >
                    {p.title}
                  </button>
                </Fragment>
              )
            })}
          </div>
        </div>
        <div className="bs-settings-main">
          <h2 className="bs-settings-page-title" aria-live={searching ? 'polite' : undefined}>
            {searching ? `Results for “${query}”` : settingsPage(page).title}
          </h2>
          <div className={`bs-settings-body${searching ? ' bs-settings-body--results' : ''}`} ref={bodyRef}>
            <SettingsViewContext.Provider value={view}>
              <AppSettingsContext.Provider value={appSettings}>
                <SettingsSection page="general">
                  <GeneralSettings />
                </SettingsSection>
                <SettingsSection page="appearance">
                  <AppearanceSettings />
                </SettingsSection>
                <SettingsSection page="shortcuts">
                  <ShortcutSettings />
                </SettingsSection>
                <SettingsSection page="tutorial">
                  <TutorialSettings viewOnly={viewOnly} onClose={onClose} />
                </SettingsSection>
                <SettingsSection page="import">
                  <ImportSettings viewOnly={viewOnly} />
                </SettingsSection>
                <SettingsSection page="display">
                  <DisplaySettings />
                </SettingsSection>
                <SettingsSection page="ladders">
                  {searching ? <LaddersFound /> : <LadderSettings />}
                </SettingsSection>
                <SettingsSection page="antibodies">
                  <AntibodySettings />
                </SettingsSection>
                <SettingsSection page="save">
                  <ExportSettings viewOnly={viewOnly} writeAll={writeAll} />
                </SettingsSection>
                <SettingsSection page="signing">
                  <SigningSettings />
                </SettingsSection>
                <SettingsSection page="prediction">
                  <PredictionSettings />
                </SettingsSection>
                <SettingsSection page="storage">
                  <StorageSettings model={storage} viewOnly={viewOnly} />
                </SettingsSection>
                <SettingsSection page="ai">
                  <AiSettings />
                </SettingsSection>
              </AppSettingsContext.Provider>
            </SettingsViewContext.Provider>
            {searching && hits.size === 0 && (
              <p className="bs-settings-none" role="status">
                No setting matches. Try a shorter word.
              </p>
            )}
          </div>
          {/* last, so that Tab goes from the list into the page */}
          <button type="button" className="bs-btn bs-btn--quiet bs-btn--icon bs-settings-x" aria-label="Close" title="Close (Esc)" onClick={onClose}>
            <svg viewBox="0 0 12 12" width={12} height={12} aria-hidden="true" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round">
              <path d="M1 1l10 10M11 1L1 11" />
            </svg>
          </button>
        </div>
      </div>
    </div>
  )
}

export default SettingsModal
