// §10A.4 - the sidebar's Albums list: smart albums (a saved, LIVE search + chips + facets + sort + group). Click / Enter opens one (the query re-runs against
// the library as it is now). Rename (double-click / F2 / menu), delete (Delete / menu), reorder by drag or Alt+Up / Alt+Down. An album whose tag / folder
// no longer exists still opens (that criterion simply matches nothing) and is shown muted.
import { useRef, useState, type KeyboardEvent } from 'react'
import { showContextMenu } from '../../state/contextMenu'
import type { GalleryAlbum } from '../../../../shared/galleryTypes'
import { useViewOnly } from '../../state/viewOnly'

interface Props {
  albums: GalleryAlbum[]
  activeId: string | null
  mutedIds: ReadonlySet<string>
  onOpen: (album: GalleryAlbum) => void
  onRename: (id: string, name: string) => void
  onDelete: (id: string) => void
  onReorder: (orderedIds: string[]) => void
  onCreatePackage: (album: GalleryAlbum) => void // Prompt 166 (RP-1): `Create review package`
  onSavePdf?: (album: GalleryAlbum) => void // PDF-1 (Prompt 269): `Save as PDF`, the album's figures in one file
  onShare?: (album: GalleryAlbum) => void // SH-1 (Prompt 273): `Share`, the album's figures as an editable copy
}

function GalleryAlbums({ albums, activeId, mutedIds, onOpen, onRename, onDelete, onReorder, onCreatePackage, onSavePdf, onShare }: Props): JSX.Element {
  const viewOnly = useViewOnly() // Prompt 167: a review package's albums are shown, never changed
  const [editing, setEditing] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const dragId = useRef<string | null>(null)
  const [over, setOver] = useState<string | null>(null)

  const move = (id: string, delta: -1 | 1): void => {
    const ids = albums.map((a) => a.id)
    const at = ids.indexOf(id)
    const to = at + delta
    if (at < 0 || to < 0 || to >= ids.length) return
    ;[ids[at], ids[to]] = [ids[to], ids[at]]
    onReorder(ids)
  }
  const startRename = (a: GalleryAlbum): void => {
    setEditing(a.id)
    setDraft(a.name)
  }
  const finishRename = (a: GalleryAlbum, save: boolean): void => {
    setEditing(null)
    if (save && draft.trim() && draft.trim() !== a.name) onRename(a.id, draft.trim())
  }
  const keyDown = (e: KeyboardEvent, a: GalleryAlbum): void => {
    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault()
      move(a.id, e.key === 'ArrowUp' ? -1 : 1)
    } else if (e.key === 'F2') {
      e.preventDefault()
      startRename(a)
    } else if (e.key === 'Delete') {
      e.preventDefault()
      onDelete(a.id)
    }
  }

  if (albums.length === 0) return <div className="bs-gallery-facet-empty">Save a search as an album to keep it here.</div>
  return (
    <ul className="bs-gallery-albums">
      {albums.map((a) => (
        <li
          key={a.id}
          draggable={editing !== a.id && !viewOnly}
          className={over === a.id ? 'is-over' : ''}
          onDragStart={(e) => { dragId.current = a.id; e.dataTransfer.effectAllowed = 'move' }}
          onDragOver={(e) => { if (dragId.current && dragId.current !== a.id) { e.preventDefault(); setOver(a.id) } }}
          onDragLeave={() => setOver((o) => (o === a.id ? null : o))}
          onDrop={(e) => {
            e.preventDefault()
            setOver(null)
            const from = dragId.current
            dragId.current = null
            if (!from || from === a.id) return
            const ids = albums.map((x) => x.id).filter((id) => id !== from)
            ids.splice(ids.indexOf(a.id), 0, from)
            onReorder(ids)
          }}
          onDragEnd={() => { dragId.current = null; setOver(null) }}
        >
          {editing === a.id ? (
            <input
              autoFocus
              className="bs-gallery-album-input"
              value={draft}
              aria-label="Album name"
              onChange={(e) => setDraft(e.target.value)}
              onBlur={() => finishRename(a, true)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') finishRename(a, true)
                else if (e.key === 'Escape') { e.stopPropagation(); finishRename(a, false) }
              }}
            />
          ) : (
            <button
              type="button"
              className={`bs-btn-bare ${activeId === a.id ? 'is-on' : ''}${mutedIds.has(a.id) ? ' is-muted' : ''}`}
              aria-pressed={activeId === a.id}
              title={mutedIds.has(a.id) ? `${a.name} - part of this album no longer matches anything` : a.name}
              onClick={() => onOpen(a)}
              onDoubleClick={() => { if (!viewOnly) startRename(a) }}
              onKeyDown={(e) => keyDown(e, a)}
              onContextMenu={(e) => {
                e.preventDefault()
                showContextMenu(e.clientX, e.clientY, [
                  { label: 'Open', inPackage: true, onClick: () => onOpen(a) },
                  { label: 'Rename', onClick: () => startRename(a) },
                  { label: 'Move up', onClick: () => move(a.id, -1), disabled: albums[0]?.id === a.id },
                  { label: 'Move down', onClick: () => move(a.id, 1), disabled: albums[albums.length - 1]?.id === a.id },
                  { divider: true },
                  { label: 'Create review package', onClick: () => onCreatePackage(a) },
                  ...(onSavePdf ? [{ label: 'Save as PDF', inPackage: true, onClick: () => onSavePdf(a) }] : []),
                  ...(onShare ? [{ label: 'Share', onClick: () => onShare(a) }] : []),
                  { divider: true },
                  { label: 'Delete album', onClick: () => onDelete(a.id) }
                ])
              }}
            >
              <span className="bs-gallery-facet-name">{a.name}</span>
            </button>
          )}
        </li>
      ))}
    </ul>
  )
}

export default GalleryAlbums
