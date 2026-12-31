import { useEffect } from 'react'
import { loadWelcomeSettings, setPlayfulGreetings, useWelcomeSettings } from '../../state/welcomeSettings'
import CiteStatement from '../CiteStatement'
import { useAppVersion } from '../useAppVersion'
import logoUrl from '../../assets/logo.svg'
import { CITE_GITHUB_URL, createdByLine, LICENCE_LINE } from '../../../../shared/citeStatement'
import { Findable, SettingsGroup, SwitchRow } from './settingsControls'

// Prompt 317 (spec Rev 341 WP-3): the welcome page's greeting; Wave 326 P329 (FR-9): the about block and the cite statement
function GeneralSettings(): JSX.Element {
  const appVersion = useAppVersion()
  const welcome = useWelcomeSettings()
  useEffect(() => loadWelcomeSettings(), [])
  return (
    <SettingsGroup>
      <Findable words="about version licence license" className="bs-settings-lead">
        <div className="bs-about" data-settings-row="about">
          <img className="bs-about-logo" src={logoUrl} width={56} height={56} alt="" />
          <div>
            <p className="bs-about-name">BlotStudio</p>
            <p className="bs-about-meta">{[appVersion && `Version ${appVersion}`, createdByLine()].filter(Boolean).join(' · ')}</p>
            <p className="bs-about-meta bs-about-meta--licence">
              <span data-licence-line>{LICENCE_LINE}</span>{' '}
              <button type="button" className="bs-btn-bare bs-settings-link" onClick={() => window.open(CITE_GITHUB_URL)}>
                GitHub
              </button>
            </p>
          </div>
        </div>
      </Findable>
      <Findable words="citation" className="bs-settings-row bs-settings-row--wide">
        <CiteStatement />
      </Findable>
      <SwitchRow name="playful-greetings" label="Playful greetings" note="A different line on the welcome page at each start." checked={welcome.playful} onChange={setPlayfulGreetings} />
    </SettingsGroup>
  )
}

export default GeneralSettings
