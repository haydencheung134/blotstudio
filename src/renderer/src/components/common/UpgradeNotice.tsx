import { useEffect, useState } from 'react'
import type { UpgradeNotice as UpgradeNoticeData } from '../../../../shared/libraryTypes'
import './UpgradeNotice.css'
import { showToast } from '../../state/toast'
import { cropGeometryBlockedText, cropGeometryToastText } from '../../../../shared/cropGeometryNotice'

// Prompt 133 (R7): the one-time notice after the display-model upgrade cleared the undo history. Fetched once when the library is shown; the main process deletes the
// marker as it hands it over, so this appears once per upgrade.
function UpgradeNotice(): JSX.Element | null {
  const [notice, setNotice] = useState<UpgradeNoticeData | null>(null)
  useEffect(() => {
    let cancelled = false
    void window.api.library.takeUpgradeNotice().then((value) => {
      if (cancelled) return
      // Prompt 177 (CG-6): the crop = figure upgrade is ONE toast (it stays ~10 s: it has an OK button); the modal is only for the older notices
      if (value?.cropGeometry) showToast(cropGeometryToastText(value.cropGeometry), 'info', { actions: [{ label: 'OK', onClick: () => undefined }] })
      if (value?.cropGeometryBlocked) showToast(cropGeometryBlockedText(value.cropGeometryBlocked), 'error', { actions: [{ label: 'OK', onClick: () => undefined }] })
      setNotice(value && value.kind !== 'crop-geometry' ? value : null)
    })
    return () => {
      cancelled = true
    }
  }, [])
  if (!notice) return null
  return (
    <div className="bs-upgrade-notice" role="dialog" aria-modal="true" aria-label="Library updated">
      <div className="bs-upgrade-notice__card">
        <div className="bs-upgrade-notice__title">Library updated</div>
        {notice.kind === 'undo-reset' && (
          <>
            <p>
              This update changed how images are displayed (Min, Max and Gamma in real pixel values). Because the old undo steps could not be carried over safely, the undo history
              was reset ({notice.clearedRows.toLocaleString('en-US')} steps removed). Your images and figures are unchanged.
            </p>
            {notice.backupFile && <p>A copy of the library database from before the update was saved beside it as {notice.backupFile}.</p>}
          </>
        )}
        {notice.quantCorrected && (
          <p>
            Quantification of 16-bit images and of float images has been corrected (and Dark bands of float images are now measured from the brightest pixel): earlier numbers for them were wrong. {notice.quantCorrected.staleRegions.toLocaleString('en-US')}{' '}
            saved {notice.quantCorrected.staleRegions === 1 ? 'result is' : 'results are'} marked as out of date and will recompute the next time you open them. Measurements of
            8-bit images are unchanged.
          </p>
        )}
        <button type="button" className="bs-btn bs-btn--sm bs-adjustments-reset" onClick={() => setNotice(null)} autoFocus>
          OK
        </button>
      </div>
    </div>
  )
}

export default UpgradeNotice
