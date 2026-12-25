import { useEffect, useState } from 'react'
import { useUndoRedo } from '../state/useUndoRedo'
import { useViewOnly, VIEW_ONLY_TIP } from '../state/viewOnly'
import { useClipboardHistory } from '../state/clipboardHistoryStore'
import { useTutorialSession } from '../state/tutorial'
import SaveIndicator from './SaveIndicator'
import HistorySplitButton from './HistorySplitButton'
import { ClipboardIcon, HomeIcon, LibraryIcon, RecycleBinIcon, RedoIcon, SearchIcon, SettingsIcon, UndoIcon } from './TopBarIcons'
import { PickedIcon } from './pickedIcons'
import { TabIcon } from './tabIcons'
import { TAB_LABELS, TAB_ORDER, type TabId } from '../../../shared/tabLabels'
import ReviewPill from './reviewPackage/ReviewPill'
import AiSuggestions from './AiSuggestions'
import ConvertFigureHelp from './ConvertFigureHelp'
import './TopBar.css'

// UI-43 (amended, Prompt 215): from this window width the Library button shows the library name beside its glyph; narrower it is the glyph only
export const LIBRARY_NAME_MIN_WIDTH = 1400

function useWindowWide(): boolean {
  const [wide, setWide] = useState(() => window.innerWidth >= LIBRARY_NAME_MIN_WIDTH)
  useEffect(() => {
    const onResize = (): void => setWide(window.innerWidth >= LIBRARY_NAME_MIN_WIDTH)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  return wide
}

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
  // Prompt 317 (HM-1): the welcome page shows (no tab selected) / the Home button was pressed
  homeOpen?: boolean
  onHome?: () => void
}

// §3.1 Top bar: `Prepare` tab · `Assemble` tab (Prompt 316; ids uploadAndLabel / myFigures) · `Trash` (§12.3) · `Cite` (§12.3) ·
// Help (`?`) → Tutorial modal (K-3: the only tutorial button) · `Save` control (§12). K-1 (Prompt 282): Library, the saved text, Undo, Redo, then Recycle Bin, Clipboard, Cite, `?`. §12.1: there is deliberately no "Save"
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
function TopBar({ activeTab, onTabChange, onHelp, onTrash, onCite, onSearch, onSettings, isClipboardOpen, onToggleClipboard, libraryName, onOpenLibraryChooser, homeOpen = false, onHome }: TopBarProps): JSX.Element {
  const { canUndo, canRedo, undo, redo, undoTo, redoTo, listUndo, listRedo } = useUndoRedo()
  const viewOnly = useViewOnly() // Prompt 167: a review package has no history and no Recycle Bin actions
  const clipboardCount = useClipboardHistory().length
  const libraryTip = `${viewOnly ? 'Review package' : 'Library'}: ${libraryName ?? '…'}`
  // Prompt 204 (TU-20): the Library button is disabled and shaded during a tutorial; its hover title says why
  const inTutorial = useTutorialSession() !== null
  const showLibraryName = useWindowWide() && !!libraryName

  return (
    <header className={viewOnly ? 'bs-topbar bs-topbar--package' : 'bs-topbar'}>
      <div className="bs-topbar-start">
        {/* Prompt 317 (spec Rev 341 HM-1): `Home` - the house, left of the tabs, in the strip's one icon-button style; it shows the welcome page (pressed while it shows).
            Disabled during a tutorial like the Library button. */}
        <button
          type="button"
          className={`bs-btn bs-btn--sm bs-topbar-history-btn bs-topbar-icon-btn bs-topbar-home-btn${homeOpen ? ' bs-btn--on' : ''}`}
          onClick={onHome}
          title={inTutorial ? 'Not during the tutorial' : 'Home'}
          aria-label="Home"
          aria-pressed={homeOpen}
          data-testid="topbar-home"
          disabled={inTutorial}
          data-shaded={inTutorial ? 'true' : undefined}
        >
          <HomeIcon />
        </button>
        {/* Prompt 316 (TB-1, TB-2): `Prepare` / `Assemble` / `Gallery` (the stored ids stay), each with its icon left of the label; the open tab's icon bands are magenta.
            Prompt 317 (HM-1): while the welcome page shows, no tab is selected. */}
        <nav className="bs-topbar-tabs">
          {TAB_ORDER.map((tab) => {
            const selected = !homeOpen && activeTab === tab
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
        <button type="button" className="bs-btn bs-btn--sm bs-topbar-history-btn bs-topbar-search-btn" onClick={onSearch} title="Search library (Ctrl/Cmd+Shift+F)" aria-label="Search library">
          <SearchIcon />
        </button>
        {/* §3.7 — the gear: opens the Settings window (same plain icon-button style as the search magnifier beside it). */}
        <button type="button" className="bs-btn bs-btn--sm bs-topbar-history-btn bs-topbar-search-btn" onClick={onSettings} title="Settings" aria-label="Settings">
          <SettingsIcon />
        </button>
        {/* §0.5 — always-visible library indicator/switcher: the app never shows a native menu bar (KB-1, main/index.ts)
            so there's no native OS menu bar to hang a "File > Open Library" item off of, so this is the
            switcher's own home. Opens the same Library Chooser screen used at launch, reachable at
            any time (§0.5's own explicit requirement) — picking a DIFFERENT library from it
            relaunches the whole app rather than hot-swapping in place. */}
        {/* UI-43 (Rev 301): a library glyph; from 1400 px wide also the library (or package) name, one line, cut with an ellipsis; the tooltip and accessible name always carry the full name */}
        {/* the idle pill (LibraryPausedOverlay portals `Library idle: released` here, right before the library button) */}
        <span id="bs-library-pill-slot" className="bs-library-pill-slot" />
        <button
          type="button"
          className={`bs-btn bs-btn--sm bs-topbar-history-btn bs-topbar-icon-btn${showLibraryName ? ' bs-topbar-library-btn--named' : ''}`}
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
        {/* K-1 (Prompt 282): the saved text right of the Library button, then Undo and Redo; the rest of the bar stays where it was */}
        <SaveIndicator />
        {/* K-2 (Prompt 282): Undo / Redo are split buttons; the ▾ lists the last 10 named actions of that stack */}
        <HistorySplitButton kind="undo" icon={<UndoIcon />} enabled={canUndo} viewOnly={viewOnly} onMain={() => void undo()} loadEntries={listUndo} onChoose={(entry) => void undoTo(entry)} />
        <HistorySplitButton kind="redo" icon={<RedoIcon />} enabled={canRedo} viewOnly={viewOnly} onMain={() => void redo()} loadEntries={listRedo} onChoose={(entry) => void redoTo(entry)} />
        {/* UI-1 (Prompt 147): Recycle bin and Clipboard are icon-only glyphs with tooltips and accessible names */}
        <button type="button" className="bs-btn bs-btn--sm bs-topbar-history-btn bs-topbar-icon-btn" onClick={onTrash} disabled={viewOnly} title={viewOnly ? VIEW_ONLY_TIP : 'Recycle Bin'} aria-label="Recycle Bin">
          <RecycleBinIcon />
        </button>
        {/* §3.7 — toggles the floating Clipboard window; a small count shows when it holds items. Pressing it never takes focus away
            from a text edit in progress. */}
        <button
          type="button"
          className={`bs-btn bs-btn--sm bs-topbar-history-btn bs-topbar-icon-btn bs-topbar-clipboard-btn${isClipboardOpen ? ' bs-topbar-clipboard-btn--open' : ''}`}
          onMouseDown={(event) => event.preventDefault()}
          onClick={onToggleClipboard}
          aria-pressed={isClipboardOpen}
          title="Clipboard: the latest things you copied, click one to paste it"
          aria-label={clipboardCount > 0 ? `Clipboard, ${clipboardCount} item${clipboardCount === 1 ? '' : 's'}` : 'Clipboard'}
        >
          <ClipboardIcon />
          {clipboardCount > 0 && <span className="bs-topbar-clipboard-count">{clipboardCount}</span>}
        </button>
        {/* Prompt 287 (K-16, I-22 option 1): quotation marks, like the other top bar icons; the word is the tooltip and the accessible name */}
        <button type="button" className="bs-btn bs-btn--sm bs-topbar-history-btn bs-topbar-icon-btn" onClick={onCite} title="Cite BlotStudio" aria-label="Cite">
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
