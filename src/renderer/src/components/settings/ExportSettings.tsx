import { useEffect, useRef, useState } from 'react'
import { PDF_PAGE_SIZE_LABELS, type FigureBackground, type PdfPageSize } from '../../../../shared/appSettingsTypes'
import { FIGURES_FOLDER_LABEL } from '../../../../shared/storageTypes'
import { failureMessage } from '../../../../shared/userErrorText'
import { openVerifyPassport } from '../../state/verifyPassport'
import { writeFigureFolder } from '../figures/figuresFolder'
import { SegmentedChoice, SettingsGroup, SettingsNote, SettingsRow, SwitchRow } from './settingsControls'
import { useSettings } from './useAppSettings'

const BACKGROUNDS: ReadonlyArray<{ value: FigureBackground; label: string }> = [
  { value: 'transparent', label: 'Transparent' },
  { value: 'white', label: 'White' }
]
const PDF_PAGES: ReadonlyArray<{ value: PdfPageSize; label: string }> = (['figure', 'a4'] as const).map((value) => ({ value, label: PDF_PAGE_SIZE_LABELS[value] }))

export interface WriteAllFigures {
  progress: { done: number; total: number } | null
  note: string | null
  run: () => Promise<void>
  cancel: () => void
}

// Prompt 272 (FF-1): `Write all figures now` with progress and `Cancel` between figures. Held by the window, not the page: it goes on when another page is shown or Settings closes.
export function useWriteAllFigures(isOpen: boolean): WriteAllFigures {
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const cancelled = useRef(false)
  useEffect(() => {
    if (isOpen) setNote(null)
  }, [isOpen])
  const run = async (): Promise<void> => {
    setNote(null)
    const list = await window.api.storage.figuresForFolder()
    if (list.blocked) return setNote(`Not written now: ${list.blocked}.`)
    cancelled.current = false
    setProgress({ done: 0, total: list.figures.length })
    let written = 0
    const failed: string[] = []
    for (const figure of list.figures) {
      if (cancelled.current) break
      const result = await writeFigureFolder(figure.id)
      if (result.state === 'written') written++
      else if (result.state === 'failed') failed.push(`${figure.name} (${result.reason})`)
      setProgress({ done: written + failed.length, total: list.figures.length })
    }
    setProgress(null)
    const stopped = cancelled.current ? ' (stopped)' : ''
    setNote(`Wrote ${written} of ${list.figures.length} figures into the Figures folder${stopped}.${failed.length > 0 ? ` Not written: ${failed.join('; ')}.` : ''}`)
  }
  return { progress, note, run, cancel: () => { cancelled.current = true } }
}

function ExportSettings({ viewOnly, writeAll }: { viewOnly: boolean; writeAll: WriteAllFigures }): JSX.Element {
  const { settings, write } = useSettings()
  const { progress } = writeAll
  // Prompt 243 (IR-11): the result of `Save offline verifier`
  const [verifierSaved, setVerifierSaved] = useState<string | null>(null)
  const saveOfflineVerifier = (): void => {
    void window.api.passport
      .saveOfflineVerifier()
      .then((r) => setVerifierSaved(r === null ? null : r.ok ? `Saved: ${r.filePath}` : failureMessage('save the offline verifier', r.reason)))
      .catch((error: unknown) => setVerifierSaved(failureMessage('save the offline verifier', error)))
  }
  return (
    <>
      <SettingsGroup title="Figures">
        <SettingsRow name="figure-background" label="Background" note="For copied figures and PNG files. TIFF is always white.">
          <SegmentedChoice label="Figure background" name="bs-figure-background" value={settings.figureBackground} options={BACKGROUNDS} onChange={(value) => void write({ figureBackground: value })} />
        </SettingsRow>
        <SettingsRow name="pdf-page-size" label="PDF page" note="A4 shrinks a figure only when it is wider than 186 mm.">
          <SegmentedChoice label="PDF page" name="bs-pdf-page-size" value={settings.pdfPageSize} options={PDF_PAGES} onChange={(value) => void write({ pdfPageSize: value })} />
        </SettingsRow>
        {!viewOnly && (
          <>
            <SwitchRow name="figures-folder" label={FIGURES_FOLDER_LABEL} note="Save to library also writes a PDF and a PNG there." checked={settings.keepFiguresFolder} onChange={(on) => void write({ keepFiguresFolder: on })} />
            <SettingsRow name="write-all-figures" sub label="Write all figures now" note="Puts every figure into the Figures folder once." off={!settings.keepFiguresFolder && !progress}>
              {progress ? (
                <>
                  <span className="bs-settings-value" role="status" data-figures-progress="">
                    Writing figure {Math.min(progress.done + 1, progress.total)} of {progress.total}…
                  </span>
                  <button type="button" className="bs-btn" onClick={writeAll.cancel}>
                    Cancel
                  </button>
                </>
              ) : (
                <button type="button" className="bs-btn" disabled={!settings.keepFiguresFolder} onClick={() => void writeAll.run()}>
                  Write all
                </button>
              )}
            </SettingsRow>
            {writeAll.note && <SettingsNote role="status" data-figures-note="">{writeAll.note}</SettingsNote>}
          </>
        )}
      </SettingsGroup>
      <SettingsGroup title="Figure Passports">
        {/* GA-3 (Prompt 186): the window it opens is mounted at the top of the app (VerifyPassportHost), so it outlives this one */}
        <SettingsRow label="Check a saved figure" note="Compares it and its passport with the files and this library.">
          <button type="button" className="bs-btn" data-tutorial="verify-passport" onClick={openVerifyPassport}>
            Verify passport
          </button>
        </SettingsRow>
        <SettingsRow name="offline-verifier" label="Offline verifier" note="A page for editors and reviewers that checks passports and review packages in any browser.">
          <button type="button" className="bs-btn" onClick={saveOfflineVerifier}>
            Save offline verifier
          </button>
        </SettingsRow>
        {verifierSaved !== null && <SettingsNote role="status" data-verifier-saved="">{verifierSaved}</SettingsNote>}
        {/* IR-8 (Prompt 239): there is no switch - every save and copy writes its passport into the library */}
        <SettingsNote>Every saved or copied figure gets a Figure Passport in the library&apos;s passports folder: the facts behind every panel and the legend text. A saved PNG, SVG or TIFF also carries a copy of those facts inside the file. Finish ▾ &gt; Get Figure Passport writes the full passport with the source files to a folder you choose.</SettingsNote>
      </SettingsGroup>
      {/* RP-2 (Prompt 169), IR-6 (Prompt 237): read by main at every package; private unless the author opts in */}
      <SettingsGroup title="Review packages">
        <SwitchRow name="package-open-review" label="Include names, comments and file paths" note="Leave this off for a blinded review: the package’s records then leave out folder paths in file names, the scanner user name, scan comments and raw instrument metadata. The original files are packed unchanged." checked={settings.reviewPackageOpenReview} onChange={(on) => void write({ reviewPackageOpenReview: on })} />
        <SwitchRow name="package-every-channel" label="Include every channel" note="Off packs only the channels your figures need." checked={settings.reviewPackageEveryChannel} onChange={(on) => void write({ reviewPackageEveryChannel: on })} />
      </SettingsGroup>
    </>
  )
}

export default ExportSettings
