import { useEffect, useState } from 'react'
import type { ImageRow } from '../../../../shared/imageTypes'
import { formatChannelLabel } from './channelLabel'
import { sizeMismatchReason, type SizedImage } from '../../../../shared/imageSetSizes'
import './ApplyToChannelsModal.css'

interface ApplyToChannelsModalProps {
  setId: string
  excludeImageIds: string[] // the source's own image(s) + already-linked channels
  sourceImage?: SizedImage // IS-1: members of another size are shown unticked and disabled, with the reason as tooltip
  onConfirm: (targetImageIds: string[]) => void
  onCancel: () => void
}

// §8.5 — "Apply to channel(s)" right-click item's own picker: a checkbox list over the current
// image set's OTHER channels, already-linked channels excluded per spec. Deliberately a small,
// separate modal rather than reusing AssignChannelsModal (§8.7) — different purpose (choosing
// LINK TARGETS for one action, not editing the set's own channel assignments) and no natural
// overlap with that modal's own slot/colour/preview machinery.
function ApplyToChannelsModal({ setId, excludeImageIds, sourceImage, onConfirm, onCancel }: ApplyToChannelsModalProps): JSX.Element {
  const [loading, setLoading] = useState(true)
  const [members, setMembers] = useState<ImageRow[]>([])
  const [checked, setChecked] = useState<Set<string>>(new Set())

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    void window.api.imageSet.getMembers(setId).then((rows) => {
      if (cancelled) return
      const excludeSet = new Set(excludeImageIds)
      setMembers(rows.filter((r) => !excludeSet.has(r.id)))
      setLoading(false)
    })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [setId])

  const toggle = (id: string): void => {
    setChecked((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  return (
    <div className="bs-modal-overlay" onClick={onCancel}>
      <div className="bs-apply-channels-modal" onClick={(e) => e.stopPropagation()}>
        <p className="bs-apply-channels-modal-title">Apply to channel(s)</p>
        {loading ? (
          <p className="bs-apply-channels-modal-empty">Loading channels…</p>
        ) : members.length === 0 ? (
          <p className="bs-apply-channels-modal-empty">No other channels available to link.</p>
        ) : (
          <ul className="bs-apply-channels-modal-list">
            {members.map((m) => {
              const sizeReason = sourceImage ? sizeMismatchReason(m.original_filename, m, sourceImage) : null
              return (
              <li key={m.id}>
                <label title={sizeReason ?? undefined}>
                  <input type="checkbox" checked={sizeReason === null && checked.has(m.id)} disabled={sizeReason !== null} onChange={() => toggle(m.id)} />
                  {m.original_filename}
                  {m.channel_slot ? ` (${formatChannelLabel(m)})` : ''}
                </label>
              </li>
              )
            })}
          </ul>
        )}
        <div className="bs-apply-channels-modal-actions">
          <button type="button" className="bs-btn bs-apply-channels-modal-btn" onClick={onCancel}>
            Cancel
          </button>
          <button
            type="button"
            className="bs-btn bs-btn--primary bs-apply-channels-modal-btn bs-apply-channels-modal-btn--primary"
            disabled={checked.size === 0}
            onClick={() => onConfirm([...checked])}
          >
            Apply
          </button>
        </div>
      </div>
    </div>
  )
}

export default ApplyToChannelsModal
