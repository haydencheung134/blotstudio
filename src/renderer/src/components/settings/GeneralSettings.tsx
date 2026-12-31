import { useEffect } from 'react'
import { loadWelcomeSettings, setPlayfulGreetings, useWelcomeSettings } from '../../state/welcomeSettings'
import { CitationText, CopyCitationButton } from '../CiteStatement'
import { useAppVersion } from '../useAppVersion'
import logoUrl from '../../assets/logo.svg'
import { CITE_GITHUB_URL, createdByLine, LICENCE_LINE, LICENCE_RIGHTS } from '../../../../shared/citeStatement'
import { Findable, SettingsGroup, SettingsRow, SwitchRow } from './settingsControls'

// Prompt 317 (spec Rev 341 WP-3): the welcome page's greeting; Wave 326 P329 (FR-9): the about block; ST-12 (Prompt 344): the row to cite the app, and what the licence means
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
            <p className="bs-about-meta bs-about-meta--licence" data-licence-rights>{LICENCE_RIGHTS}</p>
          </div>
        </div>
      </Findable>
      <SettingsRow name="cite" label="Cite BlotStudio" note="Used it in a paper, poster, thesis or talk? A citation helps others find it." below={<CitationText />}>
        <CopyCitationButton />
      </SettingsRow>
      <SwitchRow name="playful-greetings" label="Playful greetings" note="A different line on the welcome page at each start." checked={welcome.playful} onChange={setPlayfulGreetings} />
    </SettingsGroup>
  )
}

export default GeneralSettings
