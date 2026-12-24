// Prompt 175 (spec Rev 277 FA-3 / FA-4) - the shell's side of files opened from Windows. Mounted only while a library is open (MainAppShell), so with no
// library the files wait in main's queue until the chooser has opened one. Arrivals are collected until a quiet moment and then asked about ONCE; files that
// arrive while the question is open join it. In a review package nothing is imported (view only): the files are dropped with one toast.
import { useCallback, useEffect, useState } from 'react'
import { mergeOpenFiles, OPEN_FILES_IN_PACKAGE, OPEN_FILES_QUIET_MS } from '../../../../shared/openFilesQuestion'
import { isViewOnlyNow } from '../../state/viewOnly'
import { showToast } from '../../state/toast'
import { isTutorialNow } from '../../state/tutorial'
import { TUTORIAL_HELD_FILES_TOAST } from '../../../../shared/tutorialSteps'

export interface OpenFromWindows {
  files: string[] // the files of the open question (empty = no question)
  dismiss: () => void
}

export function useOpenFromWindows(): OpenFromWindows {
  const [files, setFiles] = useState<string[]>([])

  useEffect(() => {
    let alive = true
    let timer: number | undefined
    const collect = (): void => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        // Prompt 181: during the tutorial main holds them for the user's own library (and hands over none); say so once per arrival burst
        if (isTutorialNow()) return void window.api.openFiles.count().then((n) => n > 0 && showToast(TUTORIAL_HELD_FILES_TOAST(n)))
        void window.api.openFiles.take().then((taken) => {
          if (!alive || taken.length === 0) return
          if (isViewOnlyNow()) return showToast(OPEN_FILES_IN_PACKAGE)
          setFiles((current) => mergeOpenFiles(current, taken))
        })
      }, OPEN_FILES_QUIET_MS)
    }
    const off = window.api.openFiles.onPending(collect)
    collect() // files given at launch, or opened before a library was open
    return () => {
      alive = false
      window.clearTimeout(timer)
      off()
    }
  }, [])

  const dismiss = useCallback(() => setFiles([]), [])
  return { files, dismiss }
}
