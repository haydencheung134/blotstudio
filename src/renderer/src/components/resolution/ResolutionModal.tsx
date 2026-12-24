import { useEffect, useState } from 'react'
import { RESOLUTION_UNIT_OPTIONS, findResolutionUnitOption } from '../../../../shared/resolutionUnits'
import { runMutation } from '../../state/mutationRunner'
import { notifyDataChanged } from '../../state/dataInvalidation'
import type { ImageRow } from '../../../../shared/imageTypes'
import './ResolutionModal.css'

interface ResolutionModalProps {
  imageId: string
  imageName: string
  onClose: () => void
}

type Mode = 'isotropic' | 'separate'

function parsePositive(text: string): number | null {
  const v = parseFloat(text)
  return Number.isFinite(v) && v > 0 ? v : null
}

// §6.7 "Set image resolution" modal.
function ResolutionModal({ imageId, imageName, onClose }: ResolutionModalProps): JSX.Element {
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [mode, setMode] = useState<Mode>('isotropic')
  const [value, setValue] = useState('')
  const [xValue, setXValue] = useState('')
  const [yValue, setYValue] = useState('')
  const [unitOptionValue, setUnitOptionValue] = useState('')

  // §6.7: "Reopening the modal on an image that already has resolution set pre-fills every field
  // from the stored values, and pre-selects Separate X/Y if resolution_x != resolution_y,
  // otherwise Isotropic."
  useEffect(() => {
    let cancelled = false
    setLoading(true)
    void window.api.images.get(imageId).then((row: ImageRow | undefined) => {
      if (cancelled || !row) return
      if (row.resolution_x != null && row.resolution_y != null) {
        const isotropic = row.resolution_x === row.resolution_y
        setMode(isotropic ? 'isotropic' : 'separate')
        setValue(String(row.resolution_x))
        setXValue(String(row.resolution_x))
        setYValue(String(row.resolution_y))
        const option = findResolutionUnitOption(row.resolution_units, row.resolution_unit_name)
        setUnitOptionValue(option?.value ?? '')
      } else {
        setMode('isotropic')
        setValue('')
        setXValue('')
        setYValue('')
        setUnitOptionValue('')
      }
      setLoading(false)
    })
    return () => {
      cancelled = true
    }
  }, [imageId])

  const parsedValue = mode === 'isotropic' ? parsePositive(value) : null
  const parsedX = mode === 'separate' ? parsePositive(xValue) : null
  const parsedY = mode === 'separate' ? parsePositive(yValue) : null
  const canSave =
    !loading &&
    !saving &&
    unitOptionValue !== '' &&
    (mode === 'isotropic' ? parsedValue !== null : parsedX !== null && parsedY !== null)

  const handleSave = async (): Promise<void> => {
    if (!canSave) return
    const option = RESOLUTION_UNIT_OPTIONS.find((o) => o.value === unitOptionValue)
    if (!option) return
    const resolutionX = mode === 'isotropic' ? parsedValue! : parsedX!
    const resolutionY = mode === 'isotropic' ? parsedValue! : parsedY!
    setSaving(true)
    await runMutation(() =>
      window.api.images.updateResolution(imageId, {
        resolutionX,
        resolutionY,
        resolutionUnits: option.units,
        resolutionUnitName: option.unitName
      })
    )
    notifyDataChanged('images')
    setSaving(false)
    onClose()
  }

  return (
    <div className="bs-modal-overlay" onClick={onClose}>
      <div className="bs-res-modal" onClick={(e) => e.stopPropagation()}>
        <p className="bs-res-modal-title">Set image resolution — {imageName}</p>

        <div className="bs-res-modal-mode">
          <label>
            <input type="radio" checked={mode === 'isotropic'} onChange={() => setMode('isotropic')} />
            Isotropic (same value both axes)
          </label>
          <label>
            <input type="radio" checked={mode === 'separate'} onChange={() => setMode('separate')} />
            Separate X / Y
          </label>
        </div>

        {mode === 'isotropic' ? (
          <div className="bs-res-modal-row">
            <label className="bs-res-modal-field">
              Resolution
              <input type="text" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} placeholder="0.454" />
            </label>
            <select className="bs-res-modal-units" value={unitOptionValue} onChange={(e) => setUnitOptionValue(e.target.value)}>
              <option value="" disabled>
                Select units
              </option>
              {RESOLUTION_UNIT_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <div className="bs-res-modal-row">
            <label className="bs-res-modal-field">
              X
              <input type="text" inputMode="decimal" value={xValue} onChange={(e) => setXValue(e.target.value)} />
            </label>
            <label className="bs-res-modal-field">
              Y
              <input type="text" inputMode="decimal" value={yValue} onChange={(e) => setYValue(e.target.value)} />
            </label>
            <select className="bs-res-modal-units" value={unitOptionValue} onChange={(e) => setUnitOptionValue(e.target.value)}>
              <option value="" disabled>
                Select units
              </option>
              {RESOLUTION_UNIT_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="bs-res-modal-actions">
          <button type="button" className="bs-btn bs-res-modal-btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="bs-btn bs-btn--primary bs-res-modal-btn bs-res-modal-btn--primary" disabled={!canSave} onClick={() => void handleSave()}>
            Save
          </button>
        </div>
      </div>
    </div>
  )
}

export default ResolutionModal
