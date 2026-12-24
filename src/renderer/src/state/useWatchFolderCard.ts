// Prompt 286 (K-19, IR-16) - the watch folder's card in the toast host. Main imports the files and keeps the card's numbers until it is closed (so a page reload shows
// it again, and a second batch adds to the same card); this hook shows or updates it, refreshes the tree and the Undo button after each batch, and closes it in main.
// `Go to new import` opens the newest imported image (the latest by file time) and reveals it in the tree; `Done` closes the card. The unreadable-folder card has
// `Choose folder`.
import { useEffect } from 'react'
import { removeCardToast, showCardToast, showToast } from './toast'
import { notifyDataChanged } from './dataInvalidation'
import { notifyLibraryItemCreated } from './libraryItemCreated'
import { refreshHistoryStatus } from './historyStatus'
import { revealSourceInNavigator } from './navigateToImage'
import { WATCH_CHOOSE_LABEL, WATCH_DONE_LABEL, WATCH_GO_LABEL, watchErrorText, watchNoticeText } from '../../../shared/watchFolder'

const NOTICE_KEY = 'watch-folder'
const ERROR_KEY = 'watch-folder-error'

export function useWatchFolderCard(): void {
  useEffect(() => {
    let lastSeq = -1
    let lastBatch = ''
    let disposed = false
    const dismiss = (which: 'notice' | 'error'): void => void window.api.library.watchFolderDismiss(which).catch(() => undefined)
    const refresh = async (): Promise<void> => {
      const { seq, notice, errorFolder } = await window.api.library.watchFolderNotice()
      if (disposed || seq === lastSeq) return
      lastSeq = seq
      if (notice) {
        const batch = notice.imageIds.join(',')
        if (batch !== lastBatch && notice.imageIds.length > 0) {
          notifyLibraryItemCreated('images', notice.imageIds)
          notifyDataChanged('filesystem_items')
          void refreshHistoryStatus()
        }
        lastBatch = batch
        const latest = notice.latestImageId
        showCardToast(
          NOTICE_KEY,
          watchNoticeText(notice),
          [...(latest ? [{ label: WATCH_GO_LABEL, primary: true, onClick: () => revealSourceInNavigator(latest) }] : []), { label: WATCH_DONE_LABEL, onClick: () => undefined }],
          { onClose: () => dismiss('notice') }
        )
      } else removeCardToast(NOTICE_KEY)
      if (errorFolder) {
        showCardToast(
          ERROR_KEY,
          watchErrorText(errorFolder),
          [
            {
              label: WATCH_CHOOSE_LABEL,
              primary: true,
              onClick: () =>
                void window.api.library
                  .watchFolderChoose()
                  .then((r) => {
                    if (!r.ok && r.message) showToast(r.message, 'error')
                  })
                  .catch(() => undefined)
            }
          ],
          { variant: 'error', onClose: () => dismiss('error') }
        )
      } else removeCardToast(ERROR_KEY)
    }
    void refresh().catch(() => undefined)
    const off = window.api.library.onWatchFolderChanged(() => void refresh().catch(() => undefined))
    return () => {
      disposed = true
      off()
    }
  }, [])
}
