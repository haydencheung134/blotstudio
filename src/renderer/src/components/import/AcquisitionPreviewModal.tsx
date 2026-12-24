import { tintSwatchStyle } from '../channels/tintSwatch'
import { useMemo, useState } from 'react'
import { describeAreaOutcome, type AcquisitionChoices, type AcquisitionPreview } from '../../../../shared/acquisitionTypes'
import { formatAcquiredLocal } from '../../../../shared/acquisitionInfo'
import ScanDetails from './ScanDetails'
import { IMPORT_AS_COPY_LABEL } from './DuplicateResolutionModal'
import './DuplicateResolutionModal.css'
import './AcquisitionPreviewModal.css'

interface AcquisitionPreviewModalProps {
  preview: AcquisitionPreview
  busy: boolean
  onImport: (choices: AcquisitionChoices) => void
  onCancel: () => void
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`
}

// §8.2.5.4 - the import preview card for an instrument acquisition (a LI-COR zip). Same modal styling as the §8.2.3 duplicate modal. Nothing has been
// imported when it is shown; Import runs ONE commit for the whole zip (one undo step), Cancel changes nothing.
function AcquisitionPreviewModal({ preview: original, busy, onImport, onCancel }: AcquisitionPreviewModalProps): JSX.Element {
  // IM-4: a `binned` row (the bytes are only in the Recycle Bin) can be restored from here; the row then reads as already in the library
  const [restored, setRestored] = useState<Record<string, boolean>>({})
  const [restoreError, setRestoreError] = useState<string | null>(null)
  const preview = useMemo(() => ({ ...original, areas: original.areas.map((area, a) => ({ ...area, channels: area.channels.map((channel, c) => (restored[`${a}:${c}`] ? { ...channel, status: 'existing' as const } : channel)) })) }), [original, restored])
  const restoreRow = (a: number, c: number): void => {
    const hider = original.areas[a].channels[c].binned
    if (!hider) return
    setRestoreError(null)
    void window.api.filesystem
      .restore(hider.hiderId)
      .then(() => {
        setRestored((previous) => ({ ...previous, [`${a}:${c}`]: true }))
        setTicks((previous) => previous.map((row, ai) => (ai === a ? row.map((value, ci) => (ci === c ? false : value)) : row)))
      })
      .catch(() => setRestoreError('The entry could not be restored. Open the Recycle Bin and restore it there.'))
  }
  // ticks[area][channel]: a NEW channel defaults to ticked; an EXISTING one is unticked and cannot be ticked (the library already holds those bytes).
  const [ticks, setTicks] = useState<boolean[][]>(() => preview.areas.map((area) => area.channels.map((channel) => channel.status === 'new' || channel.status === 'binned')))
  // Prompt 302 (DU-1): an EXISTING row's third choice `Import as a copy`, unticked by default (the row's default unchanged)
  const [copies, setCopies] = useState<boolean[][]>(() => preview.areas.map((area) => area.channels.map(() => false)))
  const toggleCopy = (a: number, c: number): void => setCopies((previous) => previous.map((row, ai) => (ai === a ? row.map((value, ci) => (ci === c ? !value : value)) : row)))
  const outcomes = useMemo(() => preview.areas.map((area, a) => describeAreaOutcome(area, ticks[a], copies[a])), [preview, ticks, copies])
  // IM-1: the full instrument text of every scan area, collapsed under `Show all scan details` (one area: its text; several: headed by the area name)
  const detailsText =
    preview.areas.length === 1
      ? preview.areas[0].detailsText ?? null
      : preview.areas.map((area) => (area.detailsText ? `--- ${area.name} ---\n${area.detailsText}` : null)).filter(Boolean).join('\n\n') || null
  const anything = preview.separateReason ? true : outcomes.some((outcome) => outcome.creates !== 'nothing')
  const instrument = [preview.instrument?.model, preview.instrument?.name].filter(Boolean).join(' · ')

  const toggle = (a: number, c: number): void => {
    setTicks((previous) => previous.map((row, ai) => (ai === a ? row.map((value, ci) => (ci === c ? !value : value)) : row)))
  }

  const submit = (): void => {
    if (preview.separateReason) {
      onImport({ scanAreas: [] })
      return
    }
    onImport({
      scanAreas: preview.areas.map((area, a) => ({
        channels: area.channels.map((channel, c) => ({
          include: (channel.status === 'new' || channel.status === 'binned') && ticks[a][c],
          duplicate: channel.status === 'existing' && copies[a]?.[c] === true ? ('copy' as const) : ('use-existing' as const)
        }))
      }))
    })
  }

  return (
    <div className="bs-modal-overlay" onClick={busy ? undefined : onCancel}>
      <div className="bs-dup-modal bs-acq-modal" onClick={(event) => event.stopPropagation()} role="dialog" aria-label="Import scan">
        <p className="bs-dup-modal-title">
          {preview.separateReason
            ? `${preview.areas[0]?.channels.length ?? 0} TIFF files in ${preview.sourceName} will be imported as separate images`
            : `${[preview.instrument?.vendor, preview.instrument?.model].filter(Boolean).join(' ') || 'Instrument'} scan in ${preview.sourceName}`}
        </p>
        {preview.summaryLine && <p className="bs-acq-reason">{preview.summaryLine}</p>}
        {/* one muted line per note (Prompt 158: the iBright card lists the renders and the .g2i that are not imported on their own lines) */}
        {preview.analysisNote?.split('\n').map((line) => <p key={line} className="bs-acq-note">{line}</p>)}
        {preview.unconfirmedFormat && (
          <p className="bs-acq-reason bs-acq-unconfirmed" role="note">
            <strong>Unconfirmed format.</strong> {preview.formatLabel ?? 'This format'} has not yet been checked against the instrument&apos;s own export; the values may be wrong.
          </p>
        )}
        {preview.separateReason && <p className="bs-acq-reason">Not grouped as channels of one scan: {preview.separateReason}</p>}
        <div className="bs-acq-meta">
          {instrument && <span>{instrument}</span>}
          {preview.user && <span>{preview.user}</span>}
          {formatAcquiredLocal(preview.acquiredAt) && <span>Acquired {formatAcquiredLocal(preview.acquiredAt)}</span>}
        </div>
        <div className="bs-acq-areas">
          {!preview.separateReason && preview.areas.map((area, a) => {
            const outcome = outcomes[a]
            return (
              <section key={`${area.name}-${a}`} className="bs-acq-area">
                <div className="bs-acq-area-head">
                  <strong>{area.name}</strong>
                  <span className="bs-acq-area-summary">
                    {plural(area.channels.length, 'channel', 'channels')} ({area.channels.map((channel) => channel.label).join(', ')}) -{' '}
                    {outcome.creates === 'set' ? 'will create 1 image set' : outcome.creates === 'image' ? 'will import 1 image' : 'Nothing new'}
                  </span>
                </div>
                {area.comment && <div className="bs-acq-comment">{area.comment}</div>}
                <ul className="bs-acq-channels">
                  {area.channels.map((channel, c) => (
                    <li key={channel.sha256 + channel.rawLabel} className="bs-acq-channel">
                      <label>
                        <input type="checkbox" checked={ticks[a][c]} disabled={busy || channel.status === 'existing'} title={channel.status === 'existing' ? 'Already in the library: nothing to import' : undefined} onChange={() => toggle(a, c)} />
                        <span className="bs-acq-swatch" style={channel.color ? tintSwatchStyle(channel.color, false) : { background: 'transparent' }} aria-hidden="true" />
                        <span className="bs-acq-channel-label">{channel.label}</span>
                        <span className="bs-acq-channel-file">{channel.fileName}</span>
                      </label>
                      <span className={`bs-acq-status${channel.status === 'existing' ? ' bs-acq-status--existing' : ''}`}>
                        {channel.status === 'new'
                          ? 'new'
                          : channel.status === 'binned'
                            ? `In the Recycle Bin${channel.binned ? ` (deleted with "${channel.binned.hiderName}")` : ''} - imports as new`
                            : `already in library as ${channel.existingName ?? 'an image'}${channel.existingSetName ? ` (in image set "${channel.existingSetName}", not moved)` : ''} - ${copies[a]?.[c] === true ? 'imports as a copy' : 'nothing to import'}`}
                        {channel.status === 'binned' && (
                          <button type="button" className="bs-btn bs-btn--sm bs-acq-restore" disabled={busy} onClick={() => restoreRow(a, c)} title="Bring the deleted entry back instead of importing a second copy">
                            Restore instead
                          </button>
                        )}
                        {channel.status === 'existing' && !restored[`${a}:${c}`] && (
                          <label className="bs-dup-modal-copy bs-acq-copy" title="A new entry named with (copy) that shares the stored file; the image already in the library is not moved">
                            <input type="checkbox" checked={copies[a]?.[c] === true} disabled={busy} onChange={() => toggleCopy(a, c)} data-import-as-copy={channel.fileName} />
                            {IMPORT_AS_COPY_LABEL}
                          </label>
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )
          })}
        </div>
        {restoreError && <p className="bs-acq-reason">{restoreError}</p>}
        {preview.separateReason && (
          <ul className="bs-acq-channels">
            {preview.areas[0]?.channels.map((channel) => (
              <li key={channel.sha256 + channel.fileName} className="bs-acq-channel">
                <span className="bs-acq-channel-file">{channel.fileName}</span>
                <span className={`bs-acq-status${channel.status === 'existing' ? ' bs-acq-status--existing' : ''}`}>{channel.status === 'new' ? 'new' : channel.status === 'binned' ? 'In the Recycle Bin - imports as new' : `already in library as ${channel.existingName ?? 'an image'} - nothing to import`}</span>
              </li>
            ))}
          </ul>
        )}
        {preview.warnings.length > 0 && (
          <ul className="bs-acq-warnings">
            {preview.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        )}
        <ScanDetails text={detailsText} notes={preview.notes} />
        <div className="bs-dup-modal-actions">
          <button type="button" className="bs-btn bs-dup-modal-btn" disabled={busy} onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="bs-btn bs-btn--primary bs-dup-modal-btn bs-dup-modal-btn--primary" disabled={busy || !anything} onClick={submit} title={anything ? undefined : 'Everything in this scan is already in your library'}>
            Import
          </button>
        </div>
      </div>
    </div>
  )
}

export default AcquisitionPreviewModal
