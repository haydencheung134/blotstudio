// Prompt 317 (spec Rev 341 WP-1..WP-5) - the welcome page, from the user's `Welcome page.svg`. Prompt 322 (spec Rev 343 WN-1..WN-6, MO-1): it is what Prepare's canvas shows
// whenever no image is selected (Home = Prepare with the selection cleared; no start-time full view any more), centred in the canvas when it fits (WN-5), page 1 of the pager
// (WN-4), and each card's illustration loops only while the pointer moves inside the card (usePointerMotion). Every button does what the app already does elsewhere (App passes the actions in):
//   header: the mascot, this launch's greeting line (WP-3), the fixed lead line; `Start the tutorial` (the one standout: the tour picker, as the `?` button)
//   `Make your figure`: 1 Prepare `Import images` (Prepare + the open dialog), 2 Assemble `New figure` (Assemble + the new-figure form), 3 Gallery `Open Gallery`
//   `Finish` / `Share and publish`: the real Finish entries; `Open Gallery to send a figure` (no figure is open here)
//   `Lost a blot? Find it fast.` (the magnifier opens the search), `Open shared file`, `Connect an AI assistant` (Settings > AI assistants); footer wordmark + version.
// Layout (container queries on the canvas width): one row of cards and Finish when the canvas is wide; below, Finish takes its own row and the cards wrap. Tokens only (welcome.css).
import { useEffect, useState, type ReactNode } from 'react'
import { TabIcon } from '../tabIcons'
import { TAB_LABELS, TAB_LINES } from '../../../../shared/tabLabels'
import { displayedGreeting, PLAIN_GREETING, type GreetingGroupId } from '../../../../shared/welcomeGreetings'
import { useWelcomeSettings } from '../../state/welcomeSettings'
import { useToasts } from '../../state/toast'
import { VIEW_ONLY_TIP } from '../../state/viewOnly'
import { SearchIcon } from '../TopBarIcons'
import { Mascot } from './Mascot'
import { PagePager } from './PagePager'
import { usePointerMotion } from '../illustration/usePointerMotion'
import { AssembleIllustration, FinishIllustration, GalleryIllustration, PrepareIllustration } from './WelcomeIllustrations'
import './welcome.css'

export const WELCOME_LEAD = 'Every panel stays linked to its original scan, and the scan is never changed.'
export const WELCOME_FINISH_BUTTON = 'Open Gallery to send a figure' // WP-2 DEFAULT

export interface WelcomeActions {
  onStartTutorial: () => void
  onImport: () => void
  onNewFigure: () => void
  onOpenGallery: () => void
  onSearch: () => void
  onOpenSharedFile: () => void
  onConnectAi: () => void
}

// this launch's line, asked once per page load (main keeps the same line for the whole launch)
let greetingAsked: Promise<{ line: string; group: GreetingGroupId | 'plain' }> | null = null
function askGreeting(): Promise<{ line: string; group: GreetingGroupId | 'plain' }> {
  greetingAsked ??= window.api.welcome.greeting().catch(() => ({ line: PLAIN_GREETING, group: 'plain' as const }))
  return greetingAsked
}

function useGreeting(): string {
  const { playful } = useWelcomeSettings()
  const [pick, setPick] = useState<{ line: string; group: GreetingGroupId | 'plain' } | null>(null)
  useEffect(() => {
    let alive = true
    void askGreeting().then((p) => { if (alive) setPick(p) })
    return () => { alive = false }
  }, [])
  const warningShown = useToasts().some((t) => t.variant === 'error')
  if (!playful || !pick) return PLAIN_GREETING
  return displayedGreeting(pick, warningShown)
}

// MO-1: the card is the illustration's panel frame - its picture loops while the pointer moves anywhere inside it
function MotionCard({ className, card, labelledBy, children }: { className: string; card: string; labelledBy?: string; children: ReactNode }): JSX.Element {
  const motion = usePointerMotion()
  return (
    <section className={`${className} bs-illustration-frame`} aria-labelledby={labelledBy} data-welcome-card={card} {...motion.props}>
      {children}
    </section>
  )
}

function StepCard({ n, tab, illustration, button }: { n: number; tab: 'uploadAndLabel' | 'myFigures' | 'gallery'; illustration: JSX.Element; button: JSX.Element }): JSX.Element {
  return (
    <MotionCard className={`bs-wp-card bs-wp-card--${tab}`} labelledBy={`bs-wp-card-${tab}`} card={tab}>
      <div className="bs-wp-ill">{illustration}<svg className="bs-step-arrow bs-wp-arrow" viewBox="0 0 16 12" width="16" height="12" aria-hidden="true" focusable="false"><path d="M1 6h13M10 2l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg></div>
      <div className="bs-wp-card-body">
        <div className="bs-wp-card-head">
          <h2 id={`bs-wp-card-${tab}`} className="bs-wp-card-title">
            <span className="bs-wp-num">{n}</span> {TAB_LABELS[tab]}
          </h2>
          <span className="bs-wp-card-icon bs-tab-icon-host">
            <TabIcon tab={tab} size={28} open />
          </span>
        </div>
        <p className="bs-wp-card-text">{TAB_LINES[tab]}</p>
        <div className="bs-wp-card-action">{button}</div>
      </div>
    </MotionCard>
  )
}

function WelcomePage({ viewOnly, actions }: { viewOnly: boolean; actions: WelcomeActions }): JSX.Element {
  const greeting = useGreeting()
  const [version, setVersion] = useState('')
  useEffect(() => {
    let alive = true
    void window.api.appInfo.version().then((v) => { if (alive) setVersion(v) }).catch(() => undefined)
    return () => { alive = false }
  }, [])
  const blocked = (on: boolean): { disabled: boolean; title?: string } => (on ? { disabled: true, title: VIEW_ONLY_TIP } : { disabled: false })
  return (
    <div className="bs-wp" data-testid="welcome-page">
      <div className="bs-wp-page">
        <header className="bs-wp-header">
          <Mascot size={84} variant="smile" />
          <div className="bs-wp-header-text">
            <h1 className="bs-wp-title" data-testid="welcome-greeting">{greeting}</h1>
            <p className="bs-wp-lead">{WELCOME_LEAD}</p>
          </div>
          <button type="button" className="bs-btn bs-btn--primary bs-wp-start" data-welcome-action="tutorial" onClick={actions.onStartTutorial}>
            Start the tutorial
          </button>
        </header>
        <div className="bs-wp-main">
          <section className="bs-wp-make" aria-labelledby="bs-wp-make-h">
            <div className="bs-wp-make-head">
              <h2 id="bs-wp-make-h">Make your figure</h2>
              <span className="bs-wp-hint">Move between these three at any time</span>
            </div>
            <div className="bs-wp-cards">
              <StepCard
                n={1}
                tab="uploadAndLabel"
                illustration={<PrepareIllustration />}
                button={<button type="button" className="bs-btn" data-welcome-action="import" onClick={actions.onImport} {...blocked(viewOnly)}>Import images</button>}
              />
              <StepCard
                n={2}
                tab="myFigures"
                illustration={<AssembleIllustration />}
                button={<button type="button" className="bs-btn" data-welcome-action="newFigure" onClick={actions.onNewFigure} {...blocked(viewOnly)}>New figure</button>}
              />
              <StepCard n={3} tab="gallery" illustration={<GalleryIllustration />} button={<button type="button" className="bs-btn" data-welcome-action="gallery" onClick={actions.onOpenGallery}>Open Gallery</button>} />
            </div>
          </section>
          <section className="bs-wp-finish" aria-labelledby="bs-wp-finish-h">
            <div className="bs-wp-finish-head">Finish</div>
            <MotionCard className="bs-wp-card bs-wp-card--finish" card="finish">
              <div className="bs-wp-ill">
                <FinishIllustration />
              </div>
              <div className="bs-wp-card-body">
                <h2 id="bs-wp-finish-h" className="bs-wp-card-title">Share and publish</h2>
                <p className="bs-wp-card-text">Copy, save, share or publish it. Let readers explore it.</p>
                <div className="bs-wp-card-action">
                  <button type="button" className="bs-btn" data-welcome-action="finishGallery" onClick={actions.onOpenGallery}>{WELCOME_FINISH_BUTTON}</button>
                </div>
              </div>
            </MotionCard>
          </section>
        </div>
        <div className="bs-wp-bottom">
          <section className="bs-wp-find" aria-labelledby="bs-wp-find-h">
            <button type="button" className="bs-btn bs-btn--icon bs-wp-find-lens" data-welcome-action="search" onClick={actions.onSearch} aria-label="Search library" title="Search library (Ctrl/Cmd+Shift+F)">
              <SearchIcon />
            </button>
            <div>
              <h2 id="bs-wp-find-h">Lost a blot? Find it fast.</h2>
              <p>Press Ctrl+Shift+F or the magnifier in the top bar and type what you remember. A protein, a tag, a scribbled note: it is all searchable.</p>
            </div>
          </section>
          <div className="bs-wp-side">
            <button type="button" className="bs-btn" data-welcome-action="openShared" onClick={actions.onOpenSharedFile} {...blocked(viewOnly)}>Open shared file</button>
            <button type="button" className="bs-btn" data-welcome-action="connectAi" onClick={actions.onConnectAi}>Connect an AI assistant</button>
          </div>
        </div>
        <PagePager current={1} />
        {/* data-workflow-version: the start page's version line keeps the hook the workflow map's line had (Prompt 322: this page replaced the map) */}
        <footer className="bs-wp-footer" data-workflow-version="">
          <span className="bs-wp-wordmark"><b>Blot</b>Studio</span> · Version {version}
        </footer>
      </div>
    </div>
  )
}

export default WelcomePage
