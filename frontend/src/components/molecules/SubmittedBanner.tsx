import type { ReactNode } from 'react'
import { Button } from '../atoms/Button'
import { Icon } from '../atoms/Icon'

export interface SubmittedBannerProps {
  /** The note under the heading; the caller owns its copy and any emphasis. */
  note: ReactNode
  onDownload: () => void
}

/** The submitted view's success banner, as the reference mock draws it: the
    check announcement with its note on the left, the download action on the
    same row, one white card above whatever stays editable below it. */
export function SubmittedBanner({ note, onDownload }: SubmittedBannerProps) {
  return (
    <div className="submitted-banner" role="status">
      <Icon className="submitted-banner__icon" name="circle-check" size={34} />
      <div className="submitted-banner__text">
        <p className="submitted-banner__title">Self evaluation submitted successfully.</p>
        <p className="submitted-banner__note">{note}</p>
      </div>
      <Button className="submitted-banner__download" onClick={onDownload}>
        <Icon name="download" size={15} />
        Download self evaluation
      </Button>
    </div>
  )
}
