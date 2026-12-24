import { useEffect, useState } from 'react'
import { acquisitionRows, channelLine, type AcquisitionInfo } from '../../../../shared/acquisitionInfo'
import { subscribeDataChanged } from '../../state/dataInvalidation'
import ScanDetails from '../import/ScanDetails'
import InspectorSection from './InspectorSection'
import './AcquisitionSection.css'

// §8.2.5.2 / §8.2.5.6 (Prompt 120) - the Inspector's read-only `Acquisition` section for an image (or image-set member) that came from an instrument
// acquisition: instrument, software / firmware, acquired time (local), user, scan comment, scan area, source; then one line per channel with its
// excitation / emission and the verbatim settings text. Collapsed by default. An image with no acquisition renders NOTHING (no empty section).
export function useAcquisitionInfo(imageId: string | null): AcquisitionInfo | null {
  const [info, setInfo] = useState<AcquisitionInfo | null>(null)
  useEffect(() => {
    if (!imageId) {
      setInfo(null)
      return
    }
    let cancelled = false
    const load = (): void => {
      void window.api.acquisition.getInfo(imageId).then(
        (next) => {
          if (!cancelled) setInfo(next)
        },
        () => {
          if (!cancelled) setInfo(null)
        }
      )
    }
    setInfo(null)
    load()
    // a set edit, a removal from the set, undo / redo of an import: re-read
    const unsubscribe = subscribeDataChanged('images', load)
    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [imageId])
  return info
}

export function AcquisitionDetails({ info }: { info: AcquisitionInfo }): JSX.Element {
  const rows = acquisitionRows(info)
  return (
    <div className="bs-acq-details">
      <dl className="bs-acq-details-rows">
        {rows.map((row) => (
          <div key={row.label} className="bs-acq-details-row">
            <dt>{row.label}</dt>
            <dd>{row.value}</dd>
          </div>
        ))}
      </dl>
      {info.channels.length > 0 && (
        <ul className="bs-acq-details-channels" aria-label="Channels">
          {info.channels.map((channel) => (
            <li key={channel.imageId}>
              <div className="bs-acq-details-channel">{channelLine(channel)}</div>
              {channel.settingsText && <div className="bs-acq-details-settings">{channel.settingsText}</div>}
            </li>
          ))}
        </ul>
      )}
      {/* IM-1: the instrument's full text, collapsed by default, with a Copy button inside */}
      <ScanDetails text={info.rawMetadataText} />
    </div>
  )
}

function AcquisitionSection({ imageId }: { imageId: string | null }): JSX.Element | null {
  const info = useAcquisitionInfo(imageId)
  if (!info) return null
  return (
    <InspectorSection title="Acquisition" initialOpen={false}>
      <AcquisitionDetails info={info} />
    </InspectorSection>
  )
}

export default AcquisitionSection
