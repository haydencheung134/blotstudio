import { useEffect, useState } from 'react'
import InspectorSection from '../canvas/InspectorSection'
import PasteEditsDialog from './PasteEditsDialog'
import ReplaceImageDialog from './ReplaceImageDialog'
import { activateEditClipboard, describeSnapshot, setEditClipboard, useEditClipboard } from '../../state/editClipboard'
import { registerClipboardPaster } from '../../state/clipboardHistoryStore'
import type { EditSnapshot } from '../../../../shared/editTransferTypes'
import { showToast } from '../../state/toast'
import { useReplaceStatus } from './useReplaceStatus'
import './TransferEditsSection.css'

// §8.3.4.1 — the `Transfer edits` section of the Upload-and-Label right strip: Copy all edits /
// Paste all edits for the open image or image set. It sits with the image-level controls (below the
// Adjustments / Channels panels), not inside the crop card. Paste targets whichever image/set is open
// right now; there is no target picker. `Replace image` (§8.3.4.2) is rendered here too, but as its own row under the section (UI-16).
interface TransferEditsSectionProps {
  // The open image (kind 'image': a lone image or one layer of a set) or the open set headline.
  target: { kind: 'image' | 'set'; id: string }
  // §8.3.4.2 — Replace image works on one image at a time: the open image, or the ONE channel an open set's target resolves to. RI-4 (Prompt 162): with no
  // single image, `replaceRefusal` says why (the disabled button's tooltip); main adds the plain-file test through `useReplaceStatus`.
  replaceImageId: string | null
  replaceRefusal: string | null
  // §8.3.4.1 rev 200 — the section is not shown while Quantify mode is active. Only the visible section goes: any
  // dialog already open stays mounted, so entering Quantify can never close or disturb it.
  hidden?: boolean
}

function TransferEditsSection({ target, replaceImageId, replaceRefusal, hidden = false }: TransferEditsSectionProps): JSX.Element {
  const clipboard = useEditClipboard()
  const replaceStatus = useReplaceStatus(replaceImageId)
  // disabled until the status is known (one IPC round trip), so an instrument image is never briefly offered
  const replaceDisabledReason = replaceImageId === null ? (replaceRefusal ?? 'Select one channel to replace') : replaceStatus === null ? 'Checking…' : replaceStatus.refusal
  const [dialogOpen, setDialogOpen] = useState(false)
  const [replaceOpen, setReplaceOpen] = useState(false)
  const [copying, setCopying] = useState(false)

  // §3.7 — a Clipboard-window card for an edits bundle: make it the active clipboard and open the NORMAL `Paste all edits` dialog
  // for the open image (its choices are needed; nothing is bypassed). Availability (image vs set) is decided before the click.
  useEffect(() => {
    registerClipboardPaster('edits', (entry) => {
      activateEditClipboard(entry.data as EditSnapshot)
      setDialogOpen(true)
    })
    return () => registerClipboardPaster('edits', null)
  }, [])

  const copy = async (): Promise<void> => {
    if (copying) return
    setCopying(true)
    try {
      const snapshot = await window.api.editTransfer.capture(target.kind, target.id)
      if (!snapshot) {
        showToast('Nothing to copy: this image is no longer available.', 'error')
        return
      }
      setEditClipboard(snapshot)
    } catch {
      showToast('Could not copy the edits.', 'error')
    } finally {
      setCopying(false)
    }
  }

  let pasteDisabledReason: string | null = null
  if (!clipboard) pasteDisabledReason = 'Nothing copied yet. Use "Copy all edits" on an image first.'
  else if (clipboard.kind === 'image' && target.kind !== 'image') pasteDisabledReason = 'These are single-image edits. Open an image (not the image set) to paste them.'
  else if (clipboard.kind === 'set' && target.kind !== 'set') pasteDisabledReason = 'These are image-set edits. Open an image set to paste them.'

  return (
    <>
      {!hidden && (
        <InspectorSection title="Transfer edits">
          <div className="bs-transfer-buttons">
            <button type="button" className="bs-btn bs-btn--sm bs-transfer-btn" onClick={() => void copy()} disabled={copying} title="Copy this image's crops, MW marks, quantification regions, adjustments and orientation">
              Copy all edits
            </button>
            <button type="button" className="bs-btn bs-btn--sm bs-transfer-btn" onClick={() => setDialogOpen(true)} disabled={pasteDisabledReason !== null} title={pasteDisabledReason ?? 'Paste the copied edits onto the open image'}>
              Paste all edits
            </button>
          </div>
          {clipboard && <p className="bs-transfer-summary">{describeSnapshot(clipboard)}</p>}
        </InspectorSection>
      )}
      {/* UI-16 (Prompt 172): `Replace image` swaps the file, it does not copy edits - so it is its own row under `Transfer edits`, not inside it. Same
          guards as the section (hidden in Quantify mode; the caller leaves it out with no image or in a review package). */}
      {!hidden && (
        <div className="bs-replace-image-row">
          <button
            type="button"
            className="bs-btn bs-btn--sm bs-transfer-btn"
            onClick={() => setReplaceOpen(true)}
            disabled={replaceDisabledReason !== null}
            title={replaceDisabledReason ?? 'Import a new file in this image’s place: its crops, marks, regions, adjustments and figures carry over, and this image goes to the Recycle Bin.'}
          >
            Replace image
          </button>
        </div>
      )}
      {replaceOpen && replaceImageId && <ReplaceImageDialog imageId={replaceImageId} onClose={() => setReplaceOpen(false)} />}
      {dialogOpen && clipboard && <PasteEditsDialog snapshot={clipboard} targetId={target.id} onClose={() => setDialogOpen(false)} />}
    </>
  )
}

export default TransferEditsSection
