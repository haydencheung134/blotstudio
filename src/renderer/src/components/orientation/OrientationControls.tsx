import { useCallback, useEffect, useState } from 'react'
import type { OrientationRequest } from '../../../../shared/imageOrientation'
import { runMutation } from '../../state/mutationRunner'
import { notifyDataChanged } from '../../state/dataInvalidation'
import { setOrientationConfirmOpen } from '../../state/orientationConfirm'
import DeleteCropConfirmModal from '../canvas/DeleteCropConfirmModal'
import './OrientationControls.css'

// §8.7.1 (rev 173/174) — the one orientation control row. In a single image's (or a single set
// layer's) Adjustments panel it orients exactly that image; at the top of the Channels panel (the
// image set's headline view) it orients every layer of the set at once (`wholeSet`).
interface OrientationControlsProps {
  // An image id, or the set's member ids. Empty = nothing open -> every control disabled.
  targetIds: readonly string[]
  // true = every member of the targets' image sets (the set headline); false = exactly targetIds.
  wholeSet?: boolean
  // Prompt 178 (LK-2): `Used in locked figure "Fig 2"` when a locked figure shows one of the targets: every button disabled with it as the tooltip (main refuses too)
  lockedTip?: string | null
}

const ICON_PROPS = { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true } as const

function RotateClockwiseIcon(): JSX.Element {
  return (
    <svg {...ICON_PROPS}>
      <path d="M13 8a5 5 0 1 1-1.76-3.8" />
      <path d="M12.6 1.8v3h-3" />
    </svg>
  )
}

function RotateAnticlockwiseIcon(): JSX.Element {
  return (
    <svg {...ICON_PROPS}>
      <path d="M3 8a5 5 0 1 0 1.76-3.8" />
      <path d="M3.4 1.8v3h3" />
    </svg>
  )
}

// Classic flip glyph: two right-angled triangles back to back with a small gap, and a dashed line
// between them for the axis of the flip.
function FlipHorizontalIcon(): JSX.Element {
  return (
    <svg {...ICON_PROPS} strokeWidth={1}>
      <path d="M8 1.2v13.6" strokeDasharray="1.6 1.6" />
      <path d="M5 4v9H1.4Z" />
      <path d="M11 4v9h3.6Z" />
    </svg>
  )
}

function FlipVerticalIcon(): JSX.Element {
  return (
    <svg {...ICON_PROPS} strokeWidth={1}>
      <g transform="rotate(90 8 8)">
        <path d="M8 1.2v13.6" strokeDasharray="1.6 1.6" />
        <path d="M5 4v9H1.4Z" />
        <path d="M11 4v9h3.6Z" />
      </g>
    </svg>
  )
}

const BUTTONS: Array<{ op: OrientationRequest; label: string; icon: () => JSX.Element }> = [
  { op: 'rotateCCW', label: 'Rotate anticlockwise', icon: RotateAnticlockwiseIcon },
  { op: 'rotateCW', label: 'Rotate clockwise', icon: RotateClockwiseIcon },
  { op: 'flipH', label: 'Flip horizontal', icon: FlipHorizontalIcon },
  { op: 'flipV', label: 'Flip vertical', icon: FlipVerticalIcon }
]

function OrientationControls({ targetIds, wholeSet = false, lockedTip = null }: OrientationControlsProps): JSX.Element {
  const [pendingFlip, setPendingFlip] = useState<{ op: OrientationRequest; cropCount: number } | null>(null)

  // Shared flag read by window-level Escape handlers elsewhere (canvas interaction hook, Channels
  // panel) so they don't also fire underneath the open confirmation. Cleared a tick late: the
  // modal's own Esc listener closes it during the very event the others are still handling.
  useEffect(() => {
    if (!pendingFlip) return
    setOrientationConfirmOpen(true)
    return () => {
      setTimeout(() => setOrientationConfirmOpen(false), 0)
    }
  }, [pendingFlip])

  const commit = useCallback(
    async (op: OrientationRequest) => {
      if (targetIds.length === 0) return
      const changed = await runMutation(() => window.api.images.applyOrientation([...targetIds], op, wholeSet))
      if (!changed) return
      // One command touched all of these tables; refetch each the way undo/redo does.
      for (const table of ['images', 'annotations', 'mw_marks', 'quantification_regions', 'figure_cells']) notifyDataChanged(table)
    },
    [targetIds, wholeSet]
  )

  const request = useCallback(
    async (op: OrientationRequest) => {
      if (targetIds.length === 0) return
      if (op === 'flipH' || op === 'flipV' || op === 'reset') {
        const cropCount = await window.api.images.countFlipFigureCrops([...targetIds], op, wholeSet)
        if (cropCount > 0) {
          setPendingFlip({ op, cropCount })
          return
        }
      }
      await commit(op)
    },
    [targetIds, wholeSet, commit]
  )

  return (
    <>
      <div className="bs-orientation" role="group" aria-label="Image orientation">
        {BUTTONS.map(({ op, label, icon: Icon }) => (
          <button key={op} type="button" className="bs-btn bs-btn--sm bs-btn--icon bs-orientation-btn" aria-label={label} title={lockedTip ?? label} disabled={targetIds.length === 0 || lockedTip !== null} onClick={() => void request(op)}>
            <Icon />
          </button>
        ))}
        <button
          type="button"
          className="bs-btn bs-btn--sm bs-orientation-btn bs-orientation-btn--text"
          aria-label="Reset orientation"
          title={lockedTip ?? 'Reset orientation'}
          disabled={targetIds.length === 0 || lockedTip !== null}
          onClick={() => void request('reset')}
        >
          Reset
        </button>
      </div>
      {pendingFlip && (
        <DeleteCropConfirmModal
          refCount={pendingFlip.cropCount}
          message={pendingFlip.op === 'reset'
            ? `Resetting orientation un-mirrors ${pendingFlip.cropCount} crop${pendingFlip.cropCount === 1 ? '' : 's'} already used in figures. Reset anyway?`
            : `Flipping mirrors ${pendingFlip.cropCount} crop${pendingFlip.cropCount === 1 ? '' : 's'} already used in figures. Flip anyway?`}
          confirmLabel={pendingFlip.op === 'reset' ? 'Reset' : 'Flip'}
          onCancel={() => setPendingFlip(null)}
          onConfirm={() => {
            const { op } = pendingFlip
            setPendingFlip(null)
            void commit(op)
          }}
        />
      )}
    </>
  )
}

export default OrientationControls
