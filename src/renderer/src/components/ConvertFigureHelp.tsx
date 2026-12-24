import { useEffect, useState } from 'react'
import { subscribeConvertFigureHelp } from '../state/convertFigureHelp'
import { showToast } from '../state/toast'
import { CONVERT_HELP_TITLE, COPY_REQUEST_LABEL, convertHelpSteps, convertRequestText } from '../../../shared/newFigureProposal'
import './canvas/DeleteCropConfirmModal.css'
import './ConvertFigureHelp.css'

// Prompt 306 (spec Rev 338 AF-3) - the short help page `Convert an old figure with AI`: the contract's three steps; with an image, step 2 names it and `Copy request` copies
// the sentence to ask the assistant. Opened from the `?` window, Settings > AI assistants and an image's right-click `Convert to figure with AI…`. Plain text, no standout
// beyond the one button (the page is read, then closed).
function ConvertFigureHelp(): JSX.Element | null {
  const [open, setOpen] = useState(false)
  const [imageName, setImageName] = useState<string | null>(null)
  useEffect(
    () =>
      subscribeConvertFigureHelp((request) => {
        setImageName(request.imageName ?? null)
        setOpen(true)
        if (!request.imageName && request.imageId) {
          void window.api.aiSuggestions
            .imageName(request.imageId)
            .then((name) => setImageName(name))
            .catch(() => undefined)
        }
      }),
    []
  )
  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])
  if (!open) return null
  const copy = (): void => {
    if (!imageName) return
    void navigator.clipboard.writeText(convertRequestText(imageName)).then(
      () => showToast('Copied the request'),
      () => showToast('Nothing was copied', 'error')
    )
  }
  return (
    <div className="bs-modal-overlay" onClick={() => setOpen(false)}>
      <div className="bs-delete-crop-modal bs-convert-help" role="dialog" aria-modal="true" aria-label={CONVERT_HELP_TITLE} onClick={(event) => event.stopPropagation()}>
        <p className="bs-delete-crop-modal-title">{CONVERT_HELP_TITLE}</p>
        <ol className="bs-convert-help-steps">
          {convertHelpSteps(imageName).map((step) => (
            <li key={step.slice(0, 2)}>{step.replace(/^\d\. /, '')}</li>
          ))}
        </ol>
        <div className="bs-delete-crop-modal-actions">
          <button type="button" className="bs-btn bs-delete-crop-modal-btn" onClick={() => setOpen(false)}>
            Close
          </button>
          {imageName && (
            <button type="button" className="bs-btn bs-btn--primary bs-delete-crop-modal-btn bs-convert-help-copy" onClick={copy}>
              {COPY_REQUEST_LABEL}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

export default ConvertFigureHelp
