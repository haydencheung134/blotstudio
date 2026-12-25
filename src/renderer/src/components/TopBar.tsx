import { useLayoutEffect, useRef, useState } from 'react'
import { useUndoRedo } from '../state/useUndoRedo'
import { useViewOnly, VIEW_ONLY_TIP } from '../state/viewOnly'
import { useClipboardHistory } from '../state/clipboardHistoryStore'
import { useTutorialSession } from '../state/tutorial'
import SaveIndicator from './SaveIndicator'
import HistorySplitButton from './HistorySplitButton'
import { ClipboardIcon, HomeIcon, LibraryIcon, RecycleBinIcon, RedoIcon, SearchIcon, SettingsIcon, UndoIcon } from './TopBarIcons'
import { TabIcon } from './tabIcons'
import { PickedIcon } from './pickedIcons'
import { TAB_LABELS, TAB_ORDER, type TabId } from '../../../shared/tabLabels'
import ReviewPill from './reviewPackage/ReviewPill'
import AiSuggestions from './AiSuggestions'
import ConvertFigureHelp from './ConvertFigureHelp'
import './TopBar.css'

export type ModuleTab = TabId

// Prompt 316 (TB-2): the tab icon's size in the title bar (the small, two-band form)
export const TOPBAR_TAB_ICON_SIZE = 18

interface TopBarProps {
  activeTab: ModuleTab
  onTabChange: (tab: ModuleTab) => void
  // Prompt 181 (TU-3), K-3 (Prompt 282): `?` is the one tutorial button: it opens the tour picker (`Start the tutorial?`); during the tutorial, it shows the card again
  onHelp: () => void
  onTrash: () => void
  onCite: () => void
  // §7.1.10 — opens the global search overlay (also Ctrl/Cmd+Shift+F, handled in App).
  onSearch: () => void
  // §3.7 (rev 209) — opens the Settings window.
  onSettings: () => void
  // §3.7 (rev 209) — toggles the Clipboard mini window.
  isClipboardOpen: boolean
  onToggleClipboard: () => void
  // §0.5 (rev 61) — the always-visible library indicator/switcher. `libraryName` is null only
  // during the brief moment before the first library:getStatus fetch resolves (TopBar itself is
  // never rendered at all while the Library Chooser is showing with nothing open, §0.5's own
  // full-window replacement of the normal UI) — shown as a plain disabled-looking placeholder
  // rather than omitting the button, so the toolbar's layout doesn't visibly shift once it loads.
  libraryName: string | null
  onOpenLibraryChooser: () => void
  // Prompt 322 (WN-3): Home = Prepare with the image selection cleared (the welcome page shows there); an action, not a view, so it has no pressed state
  onHome?: () => void
}

// §3.1 Top bar: `Prepare` tab · `Assemble` tab (Prompt 316; ids uploadAndLabel / myFigures) · `Trash` (§12.3) · `Cite` (§12.3) ·
// Help (`?`) → Tutorial modal (K-3: the only tutorial button) · `Save` control (§12). TB2-2 (Prompt 320): Home and the tabs on the left; on the right TOPBAR_RIGHT_ORDER. §12.1: there is deliberately no "Save"
// button (autosave, transactional — every mutation is durable the instant it happens) — the
// "Save control" from §3.1 is the Saved/Saving… micro-indicator, not a clickable action. Undo/redo
// buttons' exact placement isn't spec'd; placed here next to the indicator since both are
// "current save/history state at a glance," to be refined later.
//
// `Trash`/`Cite` are plain buttons that open a modal, not a third/fourth ModuleTab — §3.1
// deliberately left this open ("implementer's choice of exact chrome"); neither is a persistent
// "mode" the way Prepare / Assemble are (you stay on whichever tab you're on, the modal
// just overlays it), matching this app's existing modal convention for every similarly-scoped
// feature (ResolutionModal, ApplyToChannelsModal, etc.) rather than widening
// the ModuleTab union for something that isn't really a tab.
function TopBar({ activeTab, onTabChange, onHelp, onTrash, onCite, onSearch, onSettings, isClipboardOpen, onToggleClipboard, libraryName, onOpenLibraryChooser, onHome }: TopBarProps): JSX.Element {
  const { canUndo, canRedo, undo, redo, undoTo, redoTo, listUndo, listRedo } = useUndoRedo()
  const viewOnly = useViewOnly() // Prompt 167: a review package has no history and no Recycle Bin actions
  const clipboardCount = useClipboardHistory().length
  const libraryTip = `${viewOnly ? 'Review package' : 'Library'}: ${libraryName ?? '…'}`
  // Prompt 204 (TU-20): the Library button is disabled and shaded during a tutorial; its hover title says why
  const inTutorial = useTutorialSession() !== null
  const showLibraryName = !!libraryName
  // FR-2 (wave 326): one moving shape under the tabs (the open tab's folder-tab background and outline) slides to the chosen tab; the label and the page change at once
  const tabsRef = useRef<HTMLElement>(null)
  const [shape, setShape] = useState<{ left: number; width: number } | null>(null)
  const [shapeReady, setShapeReady] = useState(false)
  useLayoutEffect(() => {
    const nav = tabsRef.current
    if (!nav) return undefined
    const measure = (): void => {
      const el = nav.querySelector<HTMLElement>(`[data-tab="${activeTab}"]`)
      if (el) setShape((prev) => (prev && prev.left === el.offsetLeft && prev.width === el.offsetWidth ? prev : { left: el.offsetLeft, width: el.offsetWidth }))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(nav)
    return () => observer.disconnect()
  }, [activeTab])
  // the first placement jumps; later ones slide
  useLayoutEffect(() => {
    if (!shape || shapeReady) return undefined
    const frame = window.requestAnimationFrame(() => setShapeReady(true))
    return () => window.cancelAnimationFrame(frame)
  }, [shape, shapeReady])

  return (
    <header className={viewOnly ? 'bs-topbar bs-topbar--package' : 'bs-topbar'}>
      <div className="bs-topbar-start">
        {/* Prompt 317 (spec Rev 341 HM-1): `Home` - the house, left of the tabs, in the strip's one icon-button style; it shows the welcome page (pressed while it shows).
            Disabled during a tutorial like the Library button. TB2-3 (Prompt 320): a quiet icon in the closed tabs' grey. WN-3 (Prompt 322): it switches to Prepare and clears the
            image selection, so the welcome page shows in Prepare's canvas (no pressed state: the Prepare tab is the open one). */}
        <button
          type="button"
          className="bs-btn bs-btn--quiet bs-btn--sm bs-topbar-history-btn bs-topbar-icon-btn bs-topbar-home-btn"
          onClick={onHome}
          title={inTutorial ? 'Not during the tutorial' : 'Home'}
          aria-label="Home"
          data-testid="topbar-home"
          disabled={inTutorial}
          data-shaded={inTutorial ? 'true' : undefined}
        >
          <HomeIcon />
        </button>
        {/* Prompt 316 (TB-1, TB-2): `Prepare` / `Assemble` / `Gallery` (the stored ids stay), each with its icon left of the label; the open tab's icon bands are magenta.
            TB2-1 (Prompt 320): folder tabs - the open tab joins the page (page colour, one outline
            with the page's top edge, no line under it); closed tabs are grey words on the strip (TopBar.css). */}
        <nav className="bs-topbar-tabs" ref={tabsRef}>
          {shape && (
            <span
              className={`bs-topbar-tab-shape${shapeReady ? ' bs-topbar-tab-shape--slides' : ''}`}
              aria-hidden="true"
              style={{ transform: `translateX(${shape.left}px)`, width: shape.width }}
            />
          )}
          {TAB_ORDER.map((tab) => {
            const selected = activeTab === tab
            return (
              <button
                key={tab}
                type="button"
                className={`bs-btn-bare bs-topbar-tab bs-tab-icon-host${selected ? ' bs-topbar-tab--active' : ''}`}
                data-label={TAB_LABELS[tab]}
                data-tab={tab}
                data-tutorial={tab === 'gallery' ? 'tab-gallery' : undefined}
                onClick={() => onTabChange(tab)}
              >
                <TabIcon tab={tab} size={TOPBAR_TAB_ICON_SIZE} open={selected} />
                <span className="bs-topbar-tab-label" data-label={TAB_LABELS[tab]}>
                  {TAB_LABELS[tab]}
                </span>
              </button>
            )
          })}
        </nav>
      </div>
      {/* Prompt 196 (RP-23): the review-package pill, right after the tabs (renders nothing in an ordinary library) */}
      <div className="bs-topbar-pill-slot">
        <ReviewPill />
      </div>
      <div className="bs-topbar-actions">
        {/* Prompt 266 (SG-3): `Suggestions (<n>)` while an AI assistant's suggested changes wait (nothing shows otherwise) */}
        <AiSuggestions />
        {/* Prompt 306 (AF-3): the help page `Convert an old figure with AI` (renders nothing until it is opened) */}
        <ConvertFigureHelp />
        {/* TB2-2 (Prompt 320, spec Rev 343): the right group in the contract's order - My library, the quiet save status | Undo ▾, Redo ▾ | Search, Clipboard,
            Recycle Bin, Settings, `Cite` (a word), `?`. Every tooltip, accessible name, disabled rule and action is the one these buttons had before. */}
        {/* §0.5 — always-visible library indicator/switcher: the app never shows a native menu bar (KB-1, main/index.ts), so this is the switcher's own home. Opens the
            same Library Chooser screen used at launch (a screen, not a menu: so no ▾). UI-43 / TB2-4: the library glyph and the name, one line; the name shrinks first
            with an ellipsis on a narrow bar; the tooltip and accessible name always carry the full name. */}
        {/* the idle pill (LibraryPausedOverlay portals `Library idle: released` here, right before the library button) */}
        <span id="bs-library-pill-slot" className="bs-library-pill-slot" />
        <button
          type="button"
          className={`bs-btn bs-btn--quiet bs-btn--sm bs-topbar-history-btn bs-topbar-icon-btn bs-topbar-library-btn${showLibraryName ? ' bs-topbar-library-btn--named' : ''}`}
          onClick={onOpenLibraryChooser}
          title={inTutorial ? 'Not during the tutorial' : libraryTip}
          aria-label={libraryTip}
          data-tutorial="library-switch"
          disabled={inTutorial}
          data-shaded={inTutorial ? 'true' : undefined}
        >
          <LibraryIcon />
          {showLibraryName && <span className="bs-topbar-library-name">{libraryName}</span>}
        </button>
        {/* K-1 (Prompt 282): the saved text right of the Library button (TB2-2: plain grey, never orange; hidden in view only; TB2-4: hidden below 1280 px) */}
        <SaveIndicator />
        <span className="bs-topbar-divider" aria-hidden="true" />
        {/* K-2 (Prompt 282): Undo / Redo are split buttons; the ▾ lists the last 10 named actions of that stack */}
        <HistorySplitButton kind="undo" icon={<UndoIcon />} enabled={canUndo} viewOnly={viewOnly} onMain={() => void undo()} loadEntries={listUndo} onChoose={(entry) => void undoTo(entry)} />
        <HistorySplitButton kind="redo" icon={<RedoIcon />} enabled={canRedo} viewOnly={viewOnly} onMain={() => void redo()} loadEntries={listRedo} onChoose={(entry) => void redoTo(entry)} />
        <span className="bs-topbar-divider" aria-hidden="true" />
        <button type="button" className="bs-btn bs-btn--quiet bs-btn--sm bs-topbar-history-btn bs-topbar-icon-btn bs-topbar-search-btn" onClick={onSearch} title="Search library (Ctrl/Cmd+Shift+F)" aria-label="Search library">
          <SearchIcon />
        </button>
        {/* §3.7 — toggles the floating Clipboard window; a small count shows when it holds items. Pressing it never takes focus away
            from a text edit in progress. */}
        <button
          type="button"
          className={`bs-btn bs-btn--quiet bs-btn--sm bs-topbar-history-btn bs-topbar-icon-btn bs-topbar-clipboard-btn${isClipboardOpen ? ' bs-topbar-clipboard-btn--open' : ''}`}
          onMouseDown={(event) => event.preventDefault()}
          onClick={onToggleClipboard}
          aria-pressed={isClipboardOpen}
          title="Clipboard: the latest things you copied, click one to paste it"
          aria-label={clipboardCount > 0 ? `Clipboard, ${clipboardCount} item${clipboardCount === 1 ? '' : 's'}` : 'Clipboard'}
        >
          <ClipboardIcon />
          {clipboardCount > 0 && <span className="bs-topbar-clipboard-count">{clipboardCount}</span>}
        </button>
        {/* UI-1 (Prompt 147): Recycle bin and Clipboard are icon-only glyphs with tooltips and accessible names */}
        <button type="button" className="bs-btn bs-btn--quiet bs-btn--sm bs-topbar-history-btn bs-topbar-icon-btn" onClick={onTrash} disabled={viewOnly} title={viewOnly ? VIEW_ONLY_TIP : 'Recycle Bin'} aria-label="Recycle Bin">
          <RecycleBinIcon />
        </button>
        {/* §3.7 — the gear: opens the Settings window. */}
        <button type="button" className="bs-btn bs-btn--quiet bs-btn--sm bs-topbar-history-btn bs-topbar-icon-btn bs-topbar-search-btn" onClick={onSettings} title="Settings" aria-label="Settings">
          <SettingsIcon />
        </button>
        {/* FR-3 (wave 326): the quotation-mark icon is back (Prompt 287); tooltip and accessible name `Cite BlotStudio` */}
        <button type="button" className="bs-btn bs-btn--quiet bs-btn--sm bs-topbar-history-btn bs-topbar-icon-btn bs-topbar-cite-btn" onClick={onCite} title="Cite BlotStudio" aria-label="Cite BlotStudio">
          <PickedIcon name="cite" />
        </button>
        {/* K-3 (Prompt 282): the one tutorial button (the text `Tutorial` button is gone); its title is the old button's, so tours and tests find it the same way */}
        <button type="button" className="bs-btn bs-btn--quiet bs-btn--sm bs-btn--icon bs-topbar-help" onClick={onHelp} aria-label="Help" title="A guided tour on a sample library of made-up blots">
          ?
        </button>
      </div>
    </header>
  )
}

export default TopBar
