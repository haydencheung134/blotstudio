// Prompt 245 (spec Rev 314 SD-6) - while a library is open, a sync conflict copy can appear at any time. When the window regains focus the main process lists the
// library folder (at most once a minute) and names copies that were not there before; one shows this warning-style banner (amber, never the orange `temporary`)
// with `Details` (the split dialog; `Use … instead` there closes the library, swaps the files and opens it again) and ×. Closing the banner is not
// don't-show-again.
import { useCallback, useEffect, useState } from 'react'
import type { LibrarySplitReport } from '../../../../shared/librarySplit'
import { splitBannerText } from '../../../../shared/librarySplit'
import { switchLibraryInPlace } from '../../state/librarySwitch'
import LibrarySplitDialog from './LibrarySplitDialog'
import './LibrarySplitDialog.css'

function LibrarySplitBanner(): JSX.Element | null {
  const [copy, setCopy] = useState<string | null>(null)
  const [report, setReport] = useState<LibrarySplitReport | null>(null)

  useEffect(() => {
    const onFocus = (): void => {
      void window.api.library
        .checkSplitOnFocus()
        .then((names) => {
          if (names.length > 0) setCopy(names[0])
        })
        .catch(() => undefined)
    }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [])

  const openDetails = useCallback(async (): Promise<void> => {
    const next = await window.api.library.splitDetails()
    if (next) setReport(next)
  }, [])

  const useWhileOpen = useCallback((fileName: string, dontShowAgain: boolean, keptName: string): void => {
    setReport(null)
    void switchLibraryInPlace('Opening the other version…', async () => {
      const result = await window.api.library.resolveSplit({ kind: 'use', fileName, dontShowAgain, keptName })
      return result.ok ? null : (result.error ?? 'The versions could not be swapped.')
    })
  }, [])

  return (
    <>
      {copy && (
        <div className="bs-split-banner" role="status">
          <span className="bs-split-banner-text">{splitBannerText(copy)}</span>
          <button type="button" className="bs-btn bs-btn--sm bs-split-banner-btn" onClick={() => void openDetails()}>
            Details
          </button>
          <button type="button" className="bs-btn bs-btn--quiet bs-btn--sm bs-btn--icon bs-btn--glyph bs-split-banner-close" aria-label="Close" title="Close" onClick={() => setCopy(null)}>
            ×
          </button>
        </div>
      )}
      {report && (
        <LibrarySplitDialog
          report={report}
          libraryOpen
          onUseWhileOpen={useWhileOpen}
          onDone={() => {
            setReport(null)
            setCopy(null)
          }}
        />
      )}
    </>
  )
}

export default LibrarySplitBanner
