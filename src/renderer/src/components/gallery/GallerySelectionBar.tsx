// §10A.5 - the selection controls (`N selected` with Copy, Save to folder, Create review package, Share, Star, Move to Recycle Bin, Clear), and the progress / Cancel of a
// running copy or save job (shown even when nothing is checked, so a long job can always be cancelled).
// Prompt 284 (K-10, K-11): they sit in the MIDDLE of the Gallery's top strip (was a bar at the bottom of All), so every view, Compare included, shows them. Star / Unstar,
// Move to Recycle Bin and Clear are icon buttons with their words as tooltip and accessible name (Prompt 287 swaps in the picked icons). `compact`: the strip is too narrow, so
// Prompt 290 (G-3, G-5): this is the RIGHT group of the strip; the select hint is gone; `folded` moves the details into `More ▾`.
import { useState, useSyncExternalStore } from 'react'
import { cancelJob, getJob, subscribeJob } from './galleryJobs'
import type { SaveFormat } from './galleryActions'
import { useViewOnly, VIEW_ONLY_TIP } from '../../state/viewOnly'
import { PickedIcon } from '../pickedIcons'

// K-11 (Prompt 284): the bin's words, in the bar and the figure right-click menu. The spec wrote `Move to Trash`; the app calls that place the `Recycle Bin` everywhere
// (UI-10, the title-bar button), so the words follow it.
export const MOVE_TO_BIN_LABEL = 'Move to Recycle Bin'

interface Props {
  count: number
  allStarred: boolean
  onCopy: () => void
  onCopyOne: () => void
  onCopySvg: () => void // only offered for a single figure
  onSave: (format: SaveFormat) => void
  onSavePdf?: () => void // PDF-1 (Prompt 269): the checked figures as ONE PDF, one per page
  onStar: () => void
  onClear: () => void
  onCreatePackage: () => void // Prompt 166 (RP-1): `Create review package` of the checked figures
  onShare?: () => void // SH-1 (Prompt 273): `Share` of the checked figures
  onTrash?: () => void // K-11 (Prompt 284): `Move to Recycle Bin` of the checked figures (the spec's `Move to Trash`; UI-10: `Recycle Bin` is the app's one spelling)
  trashRefusal?: string | null // why it cannot act (a locked figure); a review package greys it with the view-only tip
  compact?: boolean // Prompt 290: `Create review package` and `Share` are in the strip's `More ▾` (the first thing to fold)
  folded?: boolean // Prompt 290 (G-3): the strip is too narrow, so the selection details live in the strip's `More ▾`; only a running job shows here
}

// Prompt 287: the bin, star and clear glyphs are the picked icons (I-3, I-4, I-5 option 1), from the one icon module
export function TrashGlyph(): JSX.Element {
  return <PickedIcon name="bin" />
}

function GallerySelectionBar({ count, allStarred, onCopy, onCopyOne, onCopySvg, onSave, onSavePdf, onStar, onClear, onCreatePackage, onShare, onTrash, trashRefusal = null, compact = false, folded = false }: Props): JSX.Element | null {
  const job = useSyncExternalStore(subscribeJob, getJob)
  const viewOnly = useViewOnly()
  const [saveOpen, setSaveOpen] = useState(false)
  const [copyOpen, setCopyOpen] = useState(false) // GA-2 (Prompt 186): one `Copy ▾` menu replaces the separate Copy / Copy as one image / Copy as SVG buttons
  if ((count === 0 || folded) && !job) return null
  const starWord = allStarred ? 'Unstar' : 'Star'
  const trashTip = viewOnly ? VIEW_ONLY_TIP : trashRefusal ?? (count === 1 ? 'Move to the Recycle Bin (it can be restored from there)' : `Move ${count} figures to the Recycle Bin (they can be restored from there)`)
  return (
    <div className="bs-gallery-selbar" role="toolbar" aria-label="Selection">
      {count > 0 && !folded && (
        <>
          <strong className="bs-gallery-selbar-count">{count} selected</strong>
          <span className="bs-gallery-savewrap" data-gallery-menu="copy">
            <button type="button" className="bs-btn bs-gallery-btn" disabled={!!job} aria-haspopup="menu" aria-expanded={copyOpen} aria-label="Copy" title="Copy" data-selbar="copy" onClick={() => { setSaveOpen(false); setCopyOpen(!copyOpen) }}>
              {/* Prompt 287 (I-23 option 3): the copy icon before the word, both on the middle line */}
              <span className="bs-icon-label"><PickedIcon name="copy" /><span>Copy</span></span> ▾
            </button>
            {copyOpen && (
              <span className="bs-gallery-savemenu" role="menu" onMouseLeave={() => setCopyOpen(false)}>
                <button className="bs-btn-bare" type="button" role="menuitem" title={count === 1 ? 'Copy the figure as an image' : 'Copy as separate image files (paste into PowerPoint, Word, Slack)'} onClick={() => { setCopyOpen(false); onCopy() }}>Copy</button>
                {count > 1 && <button className="bs-btn-bare" type="button" role="menuitem" title="All checked figures in one tidy picture" onClick={() => { setCopyOpen(false); onCopyOne() }}>Copy as one image</button>}
                {count === 1 && <button className="bs-btn-bare" type="button" role="menuitem" onClick={() => { setCopyOpen(false); onCopySvg() }}>Copy as SVG</button>}
              </span>
            )}
          </span>
          <span className="bs-gallery-savewrap">
            <button type="button" className="bs-btn bs-gallery-btn" disabled={!!job} aria-haspopup="menu" aria-expanded={saveOpen} aria-label="Save to folder" title="Save to folder" data-selbar="save" onClick={() => { setCopyOpen(false); setSaveOpen(!saveOpen) }}>
              {/* Prompt 287 (I-24 option 2, the user's note: with the word Save) */}
              <span className="bs-icon-label"><PickedIcon name="saveTray" /><span>Save</span></span> ▾
            </button>
            {saveOpen && (
              <span className="bs-gallery-savemenu" role="menu" onMouseLeave={() => setSaveOpen(false)}>
                <button className="bs-btn-bare" type="button" role="menuitem" onClick={() => { setSaveOpen(false); onSave('png') }}>As PNG files</button>
                <button className="bs-btn-bare" type="button" role="menuitem" onClick={() => { setSaveOpen(false); onSave('svg') }}>As SVG files</button>
                <button className="bs-btn-bare" type="button" role="menuitem" title="Lossless TIFF at 300 dpi, the passport embedded as for Finish ▾ > Save to library with TIFF" onClick={() => { setSaveOpen(false); onSave('tiff') }}>As TIFF files</button>
                {onSavePdf && <button className="bs-btn-bare" type="button" role="menuitem" title="One PDF file, one figure per page, in the Gallery's order" onClick={() => { setSaveOpen(false); onSavePdf() }}>As one PDF file</button>}
              </span>
            )}
          </span>
          {!viewOnly && !compact && <button type="button" className="bs-btn bs-gallery-btn" disabled={!!job} onClick={onCreatePackage} title="Pack the checked figures, their images and a standard copy of each into one .blotreview file">Create review package</button>}
          {!viewOnly && !compact && onShare && <button type="button" className="bs-btn bs-gallery-btn" disabled={!!job} onClick={onShare} title="An editable copy of the checked figures and their images, for someone with their own BlotStudio library">Share</button>}
          {!viewOnly && (
            // Prompt 287 (I-3 option 1, the user's note: no button outline): the filled star says starred, so the pressed state draws no fill or border of its own
            <button type="button" className="bs-btn bs-btn--quiet bs-btn--icon bs-gallery-btn bs-gallery-icon-btn bs-btn--state-in-icon" aria-label={starWord} title={allStarred ? 'Unstar the selected figures' : 'Star the selected figures'} aria-pressed={allStarred} data-selbar="star" onClick={onStar}>
              <PickedIcon name={allStarred ? 'starFilled' : 'star'} />
            </button>
          )}
          {onTrash && (
            <button type="button" className="bs-btn bs-btn--quiet bs-btn--icon bs-gallery-btn bs-gallery-icon-btn" aria-label={MOVE_TO_BIN_LABEL} title={trashTip} data-selbar="trash" disabled={viewOnly || !!trashRefusal || !!job} onClick={onTrash}>
              <TrashGlyph />
            </button>
          )}
          <button type="button" className="bs-btn bs-btn--quiet bs-btn--icon bs-gallery-btn bs-gallery-icon-btn" aria-label="Clear" title="Clear the selection" data-selbar="clear" onClick={onClear}>
            <PickedIcon name="clearSelection" />
          </button>
        </>
      )}
      {job && (
        <span className="bs-gallery-job" role="status">
          {job.label}… {job.done}/{job.total}
          <progress max={job.total} value={job.done} />
          <button type="button" className="bs-btn bs-gallery-btn" onClick={cancelJob} disabled={job.cancelled}>{job.cancelled ? 'Cancelling…' : 'Cancel'}</button>
        </span>
      )}
    </div>
  )
}

export default GallerySelectionBar
