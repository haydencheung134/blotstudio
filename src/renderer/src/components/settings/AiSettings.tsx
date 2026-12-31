import { useEffect, useState, useSyncExternalStore } from 'react'
import { AI_ALLOW_CHOICES, AI_CONNECT_CHATGPT_WEB, AI_CONNECT_CLAUDE_CODE, AI_CONNECT_CODEX, AI_CONNECT_STEPS, AI_TARGETS, lastUsedText, prepareProgressText, type AiAddResult, type AiAssistantInfo, type AiCopyWhat, type AiLogLine, type AiTarget } from '../../../../shared/aiAssistantTypes'
import { AI_SUGGEST_LABEL } from '../../../../shared/aiSuggestionTypes'
import { normalizeAiAllow, type AiAllow } from '../../../../shared/appSettingsTypes'
import { CONVERT_HELP_TITLE } from '../../../../shared/newFigureProposal'
import { formatBytes } from '../../../../shared/storageTypes'
import { requestConvertFigureHelp } from '../../state/convertFigureHelp'
import { prepareAllFigures, prepareProgress, stopPreparing, subscribePrepareProgress } from '../figures/aiFigurePictures'
import { Findable, SettingsGroup, SettingsNote, SettingsRow, SwitchRow } from './settingsControls'
import { useSettings } from './useAppSettings'

// What assistants may use besides text (AI-16, AI-20) and may suggest (SG-1)
function Permissions(): JSX.Element {
  const { settings, write } = useSettings()
  const allow = normalizeAiAllow(settings.aiAllow)
  // AI-21 (Prompt 234): it runs in the figure-picture saver, so it goes on if Settings closes
  const prepare = useSyncExternalStore(subscribePrepareProgress, prepareProgress)
  const running = prepare?.running === true
  const progress = prepareProgressText(prepare)
  const change = (key: keyof AiAllow, on: boolean): void => {
    // Rev 309 AI-21: ticking `Figures and charts` prepares the pictures by itself, once the choice is stored (the saver reads it)
    void write({ aiAllow: { ...allow, [key]: on } }).then((stored) => { if (stored && key === 'figures' && on) void prepareAllFigures() })
  }
  return (
    <>
      <SettingsGroup title="What they can see">
        <SettingsRow label="Names, notes, tags and numbers">
          <span className="bs-settings-value">Always</span>
        </SettingsRow>
        {AI_ALLOW_CHOICES.map((choice) => (
          <SwitchRow key={choice.key} name={`ai-${choice.key}`} label={choice.label} note={choice.note} checked={allow[choice.key]} onChange={(on) => change(choice.key, on)} />
        ))}
        {(allow.figures || running) && (
          <SettingsRow name="ai-prepare" sub label="Prepare all figures now" note={progress ? <span className="bs-ai-prepare-progress" role="status">{progress}</span> : 'Saves a picture of every figure once.'}>
            {running && (
              <button type="button" className="bs-btn" onClick={stopPreparing}>
                Stop
              </button>
            )}
            <button type="button" className="bs-btn" disabled={running} onClick={() => void prepareAllFigures()}>
              Prepare
            </button>
          </SettingsRow>
        )}
        <SettingsNote>What you turn on is sent to the AI app you connect.</SettingsNote>
      </SettingsGroup>
      <SettingsGroup title="What they can suggest">
        {/* SG-1 (Prompt 266): suggestions wait in the title bar's `Suggestions` until the user accepts or rejects each one */}
        <SwitchRow name="ai-suggest" label={AI_SUGGEST_LABEL} note="Nothing changes until you accept it." checked={settings.aiSuggestEnabled} onChange={(on) => void write({ aiSuggestEnabled: on })} />
        {/* AF-3 (Prompt 306): the help page for converting an old figure picture */}
        <button type="button" className="bs-btn-bare bs-settings-link bs-ai-convert-help" onClick={() => requestConvertFigureHelp()}>
          {CONVERT_HELP_TITLE}
        </button>
      </SettingsGroup>
    </>
  )
}

function Connect(): JSX.Element {
  const [info, setInfo] = useState<AiAssistantInfo | null>(null)
  const [target, setTarget] = useState<AiTarget>('claude')
  const [asking, setAsking] = useState(false)
  const [message, setMessage] = useState<AiAddResult | null>(null)
  const [log, setLog] = useState<AiLogLine[] | null>(null)
  const [lastUsed, setLastUsed] = useState('Not used yet') // the finished line, worked out when the log is read (not at every draw)
  useEffect(() => {
    void window.api.aiAssistants.info().then(setInfo).catch(() => setInfo(null))
    const refresh = (): void => void window.api.aiAssistants.readLog().then((lines) => setLastUsed(lastUsedText(lines[0]?.time ?? null, Date.now()))).catch(() => undefined)
    refresh()
    // an assistant may be used while this window stays open: look again when the window is focused
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [])
  const app = AI_TARGETS.find((x) => x.id === target) ?? AI_TARGETS[0]
  const appInfo = info?.targets.find((x) => x.id === target) ?? null
  const toggleLog = (): void => {
    if (log !== null) return setLog(null)
    void window.api.aiAssistants
      .readLog()
      .then((lines) => {
        setLog(lines)
        setLastUsed(lastUsedText(lines[0]?.time ?? null, Date.now()))
      })
      .catch(() => setLog([]))
  }
  const copy = (what: AiCopyWhat): void => {
    void window.api.aiAssistants
      .copy(what)
      .then(() => setMessage({ ok: true, message: what === 'configuration' ? 'Copied the configuration.' : 'Copied the command.' }))
      .catch(() => setMessage({ ok: false, message: 'Nothing was copied.' }))
  }
  const add = (): void => {
    setAsking(false)
    void window.api.aiAssistants
      .addTo(target)
      .then(setMessage)
      .catch(() => setMessage({ ok: false, message: 'Nothing was changed. Use Copy configuration instead.' }))
  }
  return (
    <SettingsGroup title="Connect">
      <Findable>
        <ol className="bs-ai-steps" aria-label="Connect">
          <li className="bs-ai-step bs-ai-step--done">
            <span className="bs-ai-step-text">{AI_CONNECT_STEPS[0]}</span>
          </li>
          <li className="bs-ai-step">
            <span className="bs-ai-step-text">{AI_CONNECT_STEPS[1]}</span>
            <div className="bs-ai-step-buttons">
              <select className="bs-ai-target" aria-label="AI app" value={target} onChange={(event) => { setTarget(event.target.value as AiTarget); setAsking(false) }}>
                {AI_TARGETS.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>
              <button type="button" className="bs-btn" aria-label={`Add to ${app.label}`} disabled={!appInfo?.addEnabled} title={appInfo?.addEnabled === false ? 'Available in the installed app.' : undefined} onClick={() => setAsking(true)}>
                Add
              </button>
              <button type="button" className="bs-btn" onClick={() => copy('configuration')}>
                Copy configuration
              </button>
            </div>
            {asking && appInfo && (
              <div className="bs-settings-question" role="alertdialog" aria-label={`Add to ${app.label}`}>
                <p className="bs-settings-question-text">
                  This adds BlotStudio to the settings file of {app.name}, <span className="bs-ai-path">{appInfo.path}</span>. Nothing else in the file is changed, and a copy of the file is kept first as {appInfo.path.split(/[\\/]/).pop()}.blotstudio-backup.
                </p>
                <div className="bs-settings-question-buttons">
                  <button type="button" className="bs-btn" onClick={() => setAsking(false)}>
                    Cancel
                  </button>
                  <button type="button" className="bs-btn bs-btn--primary" onClick={add}>
                    Add
                  </button>
                </div>
              </div>
            )}
            {/* Rev 309 AI-20, AI-22, Rev 315 AI-23: what only the picked app needs */}
            {target === 'claude' && (
              <p className="bs-ai-code">
                <span>{AI_CONNECT_CLAUDE_CODE}</span>{' '}
                <button type="button" className="bs-btn bs-btn--sm" onClick={() => copy('command')}>
                  Copy command
                </button>
              </p>
            )}
            {target === 'codex' && (
              <p className="bs-ai-code bs-ai-follow">
                <span>{AI_CONNECT_CODEX}</span>{' '}
                <button type="button" className="bs-btn bs-btn--sm" onClick={() => copy('codexCommand')}>
                  Copy Codex command
                </button>{' '}
                <span>{AI_CONNECT_CHATGPT_WEB}</span>
              </p>
            )}
            {message && (
              <p className="bs-ai-message" role="status">
                {message.message}
              </p>
            )}
          </li>
          <li className="bs-ai-step">
            <span className="bs-ai-step-text">{AI_CONNECT_STEPS[2]}</span>
          </li>
        </ol>
      </Findable>
      <SettingsRow name="ai-activity" label="Activity" note={<span className="bs-ai-last-used" role="status">{lastUsed}</span>}>
        {log !== null && (
          <button type="button" className="bs-btn" onClick={() => void window.api.aiAssistants.openLogFolder()}>
            Open folder
          </button>
        )}
        <button type="button" className="bs-btn" aria-expanded={log !== null} onClick={toggleLog}>
          {log === null ? 'Show log' : 'Hide log'}
        </button>
      </SettingsRow>
      {log !== null &&
        (log.length === 0 ? (
          <SettingsNote>No calls yet.</SettingsNote>
        ) : (
          <ol className="bs-ai-log" aria-label="Assistant calls, newest first">
            {log.map((line, i) => (
              <li key={i} className="bs-ai-log-row">
                <span className="bs-ai-log-time">{line.time.replace('T', ' ').replace(/\.\d+Z$/, ' UTC')}</span> <span className="bs-ai-log-tool">{line.tool}</span> {line.outcome === 'ok' ? 'ok' : `error: ${line.outcome}`}, {formatBytes(line.bytes)}, {line.library}
              </li>
            ))}
          </ol>
        ))}
      <SettingsNote>The AI apps are separate programs you choose. They start BlotStudio&apos;s reader on this computer; BlotStudio itself sends nothing anywhere.</SettingsNote>
    </SettingsGroup>
  )
}

// Prompt 231 (spec 10D AI-2, AI-12): the access switch (default off); everything else shows only while it is on (ST-11)
function AiSettings(): JSX.Element {
  const { settings, write } = useSettings()
  return (
    <>
      <SettingsGroup>
        <SwitchRow name="ai-access" label="Let AI assistants read my libraries" note="Read only. They can never change images, display settings or measurements." checked={settings.aiAccessEnabled} onChange={(on) => void write({ aiAccessEnabled: on })} />
      </SettingsGroup>
      {settings.aiAccessEnabled && (
        <>
          <Permissions />
          <Connect />
        </>
      )}
    </>
  )
}

export default AiSettings
