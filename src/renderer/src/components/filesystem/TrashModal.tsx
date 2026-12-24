import { useCallback, useEffect, useState } from 'react'
import { TYPE_BADGE } from './TreeRow'
import { runMutation } from '../../state/mutationRunner'
import { notifyDataChanged, subscribeDataChanged } from '../../state/dataInvalidation'
import type { TrashItemRow } from '../../../../shared/filesystemTypes'
import { rewriteRestoredFigures } from '../figures/figuresFolder'
import './TrashModal.css'
import DelayedLoading from '../common/DelayedLoading' // MOT-8 (Prompt 280): `Loading…` only after 300 ms

interface TrashModalProps {
  isOpen: boolean
  onClose: () => void
}

// §12.3 — Trash view. A flat, is_archived=1 listing across every filesystem_items type (images,
// image sets, folders, figure panels, templates all being plain filesystem_items rows themselves,
// §4's FK) — genuinely one unified view, not a separate mechanism per module. Modal chrome, not a
// dedicated view/third tab: this app's own existing convention for every similarly-scoped "overlay
// something, don't change which module/tab you're on" feature (ResolutionModal,
// ApplyToChannelsModal, DuplicateResolutionModal, all mounted the same way in App.tsx) — Trash isn't
// a persistent "mode" the way Upload-and-Label/My Figures are, so following that existing pattern
// rather than adding a third ModuleTab kept `TopBar.tsx`'s tab union exactly as it already was.
function TrashModal({ isOpen, onClose }: TrashModalProps): JSX.Element | null {
  const [items, setItems] = useState<TrashItemRow[]>([])
  const [loading, setLoading] = useState(true)

  const refresh = useCallback(async () => {
    const next = await window.api.filesystem.listTrash()
    setItems(next)
    setLoading(false)
  }, [])

  useEffect(() => {
    if (!isOpen) return
    setLoading(true)
    void refresh()
  }, [isOpen, refresh])

  // Same "subscribe while mounted, refetch on any filesystem_items change" convention as
  // usePanelList.ts/useFilesystemTree.ts — a restore (from this same modal) or an archive
  // elsewhere in the app while Trash happens to be open both keep this list correct live.
  useEffect(() => {
    if (!isOpen) return
    return subscribeDataChanged('filesystem_items', () => void refresh())
  }, [isOpen, refresh])

  if (!isOpen) return null

  const handleRestore = async (id: string): Promise<void> => {
    await runMutation(() => window.api.filesystem.restore(id))
    notifyDataChanged('filesystem_items')
    rewriteRestoredFigures() // FF-1 (Prompt 272): a restored figure gets its Figures folder back
  }

  return (
    <div className="bs-modal-overlay" onClick={onClose}>
      <div className="bs-trash-modal" onClick={(e) => e.stopPropagation()}>
        <div className="bs-trash-modal-header">
          <p className="bs-trash-modal-title">Recycle Bin</p>
          <button type="button" className="bs-btn bs-btn--quiet bs-btn--sm bs-btn--icon bs-btn--glyph bs-trash-modal-close" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        {loading ? (
          <DelayedLoading><p className="bs-trash-modal-empty">Loading…</p></DelayedLoading>
        ) : items.length === 0 ? (
          <p className="bs-trash-modal-empty">Recycle Bin is empty.</p>
        ) : (
          <ul className="bs-trash-modal-list">
            {items.map((item) => {
              const badge = TYPE_BADGE[item.type] ?? { label: '?', color: '#9ca3af' }
              return (
                <li key={item.id} className="bs-trash-modal-row">
                  <span className="bs-trash-modal-badge" style={{ backgroundColor: badge.color }} aria-hidden>
                    {badge.label}
                  </span>
                  <span className="bs-trash-modal-info">
                    <span className="bs-trash-modal-name">{item.name}</span>
                    <span className="bs-trash-modal-path" title={item.originalParentPath}>
                      {item.originalParentPath}
                    </span>
                  </span>
                  <button type="button" className="bs-btn bs-btn--sm bs-trash-modal-restore" onClick={() => void handleRestore(item.id)}>
                    Restore
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </div>
  )
}

export default TrashModal
