export type SaveChipState = 'saving' | 'saved'

export interface SaveStatusChipProps {
  state: SaveChipState
}

/** The save's acknowledgement chip: pulsing dots while the patch travels,
    then a checked "Saved" that pops in and fades out on its own — so the
    manager can see the save happen where they are looking, instead of
    trusting a footer line at the page's end. */
export function SaveStatusChip({ state }: SaveStatusChipProps) {
  if (state === 'saving') {
    return (
      <span className="save-chip save-chip--saving" role="status">
        <span className="save-chip__dots" aria-hidden="true">
          <span />
          <span />
          <span />
        </span>
        Saving…
      </span>
    )
  }
  return (
    <span className="save-chip save-chip--saved" role="status">
      <svg className="save-chip__check" viewBox="0 0 12 12" width="10" height="10" aria-hidden="true">
        <path
          d="M2.5 6.5 5 9l4.5-6"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      Saved
    </span>
  )
}
