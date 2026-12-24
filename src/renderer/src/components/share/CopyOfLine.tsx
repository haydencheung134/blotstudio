// Prompt 302 (spec Rev 337 DU-3) - the one secondary line `Copy of "<original name>"` (the original's CURRENT name) in the image's details, for an image made by
// `Duplicate image` or `Import as a copy`; `Copy of a deleted image` once the original is in the Recycle Bin. Nothing for every other image. Same look as the
// `Shared from` line beside it. Re-read when the rows change (a rename of the original, a delete, an undo).
import { useEffect, useState } from 'react'
import { subscribeDataChanged } from '../../state/dataInvalidation'
import './ShareDialog.css'

export function copyOfLineText(record: { name: string | null }): string {
  return record.name === null ? 'Copy of a deleted image' : `Copy of "${record.name}"`
}

export function CopyOfLine({ imageId }: { imageId: string | null }): JSX.Element | null {
  const [record, setRecord] = useState<{ imageId: string | null; name: string | null } | null>(null)
  useEffect(() => {
    if (!imageId) {
      setRecord(null)
      return
    }
    let live = true
    const load = (): void => {
      void window.api.images.duplicateOf(imageId).then(
        (r) => live && setRecord(r),
        () => live && setRecord(null)
      )
    }
    load()
    const offs = ['images', 'filesystem_items'].map((t) => subscribeDataChanged(t, load))
    return () => {
      live = false
      offs.forEach((off) => off())
    }
  }, [imageId])
  if (!record) return null
  return (
    <p className="bs-shared-from" data-copy-of="">
      {copyOfLineText(record)}
    </p>
  )
}
