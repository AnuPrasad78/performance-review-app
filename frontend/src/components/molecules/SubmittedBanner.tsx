import type { ReactNode } from 'react'
import { Button } from '../atoms/Button'
import checkCircleUrl from '../../assets/check-circle.svg'
import downloadUrl from '../../assets/download.svg'

export interface SubmittedBannerProps {
  /** The announcement line, in the fixed submitted-banner style. */
  heading: string
  /** The note under the heading; the caller owns its copy and any emphasis. */
  note: ReactNode
  onDownload: () => void
}

/** The submitted view's success banner, as the reference mock draws it: the
    check announcement with its note on the left, the download action on the
    same row, one white card above whatever stays editable below it. */
export function SubmittedBanner({ heading, note, onDownload }: SubmittedBannerProps) {
  return (
    <div className="submitted-banner" role="status">
      <img className="submitted-banner__icon" src={checkCircleUrl} alt="" />
      <div className="submitted-banner__text">
        <p className="submitted-banner__title">{heading}</p>
        <p className="submitted-banner__note">{note}</p>
      </div>
      <Button className="submitted-banner__download" onClick={onDownload}>
        <img className="submitted-banner__download-icon" src={downloadUrl} alt="" />
        Download self-evaluation
      </Button>
    </div>
  )
}
