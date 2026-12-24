import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef } from 'react'
import FilesystemTree from '../filesystem/FilesystemTree'
import type { FileNavigatorState } from './useFileNavigator'
import { subscribeTutorialShell } from '../../state/tutorial'
import type { ImportOutcome } from '../../state/useImportManager'
import ImportStrip from './ImportStrip'
import { useViewOnly } from '../../state/viewOnly'
import './UploadAndLabelNavigator.css'

const MIN_STRIP_HEIGHT = 120
const MIN_STRIP_FRACTION = 1 / 3
const DEFAULT_STRIP_FRACTION = 0.4

export interface UploadAndLabelNavigatorHandle {
  focusImport: () => void
}

interface UploadAndLabelNavigatorProps {
  nav: FileNavigatorState
  onImport: (paths: string[], parentId: string | null, options?: import('../../../../shared/importDrop').ImportDropOptions) => Promise<void>
  onImportFolder: (folderPath: string) => Promise<void>
  lastOutcome: ImportOutcome | null
  onOpenResolutionModal: (imageId: string, imageName: string) => void
  activeImageSetComposite: { setId: string; dataUrl: string | null } | null
  stripHeight: number | null
  onStripHeightChange: (height: number) => void
  collapsed: boolean
  onCollapsedChange: (collapsed: boolean) => void
}

function clampStripHeight(height: number, paneHeight: number): number {
  return Math.min(paneHeight * 0.6, Math.max(MIN_STRIP_HEIGHT, paneHeight * MIN_STRIP_FRACTION, height))
}

// Owns only the vertical split's session-local UI state. The actual file-browser state is lifted
// to App and supplied to this docked strip.
const UploadAndLabelNavigator = forwardRef<UploadAndLabelNavigatorHandle, UploadAndLabelNavigatorProps>(function UploadAndLabelNavigator(
  { nav, onImport, onImportFolder, lastOutcome, onOpenResolutionModal, activeImageSetComposite, stripHeight, onStripHeightChange, collapsed, onCollapsedChange },
  ref
): JSX.Element {
  const paneRef = useRef<HTMLDivElement>(null)
  const pathInputRef = useRef<HTMLInputElement>(null)
  const dragState = useRef<{ startY: number; startHeight: number } | null>(null)
  // Prompt 174 (RP-14): a review package has no Import strip at all (no divider, no collapsed `Import ▲`); the tree takes the whole height and Ctrl+O does nothing
  const viewOnly = useViewOnly()

  const focusImport = useCallback(() => {
    if (viewOnly) return
    onCollapsedChange(false)
    requestAnimationFrame(() => pathInputRef.current?.focus())
  }, [onCollapsedChange, viewOnly])
  useImperativeHandle(ref, () => ({ focusImport }), [focusImport])
  // Prompt 181 (TU-2): the tutorial's import step shows the Import strip at the sample files
  const navigateWhenReady = nav.navigateWhenReady
  useEffect(
    () =>
      subscribeTutorialShell((request) => {
        if (request.kind !== 'importFolder') return
        onCollapsedChange(false)
        navigateWhenReady(request.folder)
      }),
    [navigateWhenReady, onCollapsedChange]
  )

  useEffect(() => {
    const pane = paneRef.current
    if (!pane) return
    const updateHeight = (): void => {
      const paneHeight = pane.clientHeight
      if (paneHeight === 0) return
      onStripHeightChange(clampStripHeight(stripHeight ?? paneHeight * DEFAULT_STRIP_FRACTION, paneHeight))
    }
    const observer = new ResizeObserver(updateHeight)
    observer.observe(pane)
    updateHeight()
    return () => observer.disconnect()
  }, [onStripHeightChange, stripHeight])

  const onDividerPointerDown = (event: React.PointerEvent<HTMLDivElement>): void => {
    dragState.current = { startY: event.clientY, startHeight: stripHeight ?? MIN_STRIP_HEIGHT }
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  const onDividerPointerMove = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (!dragState.current || !paneRef.current) return
    const verticalDelta = event.clientY - dragState.current.startY
    onStripHeightChange(clampStripHeight(dragState.current.startHeight - verticalDelta, paneRef.current.clientHeight))
  }
  const onDividerPointerUp = (event: React.PointerEvent<HTMLDivElement>): void => {
    dragState.current = null
    event.currentTarget.releasePointerCapture(event.pointerId)
  }

  return (
    <div ref={paneRef} className="bs-upload-label-navigator">
      <div className="bs-upload-label-tree" data-tutorial="file-tree" style={{ flex: collapsed || viewOnly ? '1 1 auto' : '1 1 0', minHeight: 0 }}>
        <FilesystemTree
          onImportFiles={(paths, parentId, options) => void onImport(paths, parentId, options)}
          onOpenResolutionModal={onOpenResolutionModal}
          activeImageSetComposite={activeImageSetComposite}
        />
      </div>
      {viewOnly ? null : collapsed ? (
        <button type="button" className="bs-btn-bare bs-import-strip-collapsed" onClick={focusImport}>Import ▲</button>
      ) : (
        <>
          <div
            className="bs-upload-label-divider"
            onPointerDown={onDividerPointerDown}
            onPointerMove={onDividerPointerMove}
            onPointerUp={onDividerPointerUp}
          />
          <div className="bs-upload-label-import" style={{ height: stripHeight === null ? '40%' : `${stripHeight}px` }}>
            <ImportStrip
              nav={nav}
              onImport={onImport}
              onImportFolder={onImportFolder}
              lastOutcome={lastOutcome}
              onCollapse={() => onCollapsedChange(true)}
              pathInputRef={pathInputRef}
            />
          </div>
        </>
      )}
    </div>
  )
})

export default UploadAndLabelNavigator
