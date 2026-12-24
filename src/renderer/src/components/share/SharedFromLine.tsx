// Prompt 274 (spec Rev 326 SH-6) - the one secondary line `Shared from <library> on <date>` in the info / details panel of an image, an image set or a figure that was
// added from a share. Renders nothing for every other item. Re-read when the rows change (an add, its undo).
import { useEffect, useState } from 'react'
import { subscribeDataChanged } from '../../state/dataInvalidation'
import { shareDateOnly, sharedFromLine, type SharedFromRecord } from '../../../../shared/shareTypes'
import './ShareDialog.css'

export function SharedFromLine({ itemId }: { itemId: string | null }): JSX.Element | null {
  const [record, setRecord] = useState<SharedFromRecord | null>(null)
  useEffect(() => {
    if (!itemId) {
      setRecord(null)
      return
    }
    let live = true
    const load = (): void => {
      void window.api.share.sharedFrom(itemId).then(
        (r) => live && setRecord(r),
        () => live && setRecord(null)
      )
    }
    load()
    const offs = ['shared_from', 'filesystem_items'].map((t) => subscribeDataChanged(t, load))
    return () => {
      live = false
      offs.forEach((off) => off())
    }
  }, [itemId])
  if (!record) return null
  return (
    <p className="bs-shared-from" data-shared-from="" title={`Share ${record.shareId}; its id there: ${record.originalId}`}>
      {sharedFromLine(record.sourceLibrary, shareDateOnly(record.sharedAt))}
    </p>
  )
}
