// rev 232 - the read-only `Info` section of the left strip: title, folder path, dates, tags, notes and the crops' protein names for the FOCUSED figure
// (the selected card in `All`, the active slot in a split view).
import type { GalleryFigure } from '../../../../shared/galleryTypes'
import { formatGalleryDate } from '../../../../shared/galleryDates'


function GalleryInfo({ figure }: { figure: GalleryFigure | null }): JSX.Element {
  if (!figure) return <div className="bs-gallery-facet-empty">Select a figure</div>
  return (
    <dl className="bs-gallery-info-list">
      <dt>Title</dt>
      <dd>{figure.title}</dd>
      <dt>Folder</dt>
      <dd>{figure.folderPath || 'Library root'}</dd>
      <dt>Created</dt>
      <dd>{formatGalleryDate(figure.createdAt)}</dd>
      <dt>Edited</dt>
      <dd>{formatGalleryDate(figure.editedAt)}</dd>
      <dt>Tags</dt>
      <dd>{figure.tags.length > 0 ? figure.tags.join(', ') : '—'}</dd>
      <dt>Proteins</dt>
      <dd>{figure.proteins.length > 0 ? figure.proteins.join(', ') : '—'}</dd>
      <dt>Notes</dt>
      <dd className="bs-gallery-info-notes">{figure.notes.trim() ? figure.notes : '—'}</dd>
    </dl>
  )
}

export default GalleryInfo
