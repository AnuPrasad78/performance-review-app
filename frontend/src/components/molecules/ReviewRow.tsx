import type { ReactNode } from 'react'
import { initialsOf } from '../../lib/authUsers'

export interface ReviewRowProps {
  name: string
  /** The composed meta line — the caller owns its parts and order. */
  meta: string
  /** The status chip, set beside the name the way the mock places it —
      left, not in the actions cluster. */
  tag?: ReactNode
  /** The actions cell: this row's own buttons. */
  actions: ReactNode
  /** An optional cell before the avatar (the selection mode's checkbox);
      the row grid gains its column only when one is present. */
  leading?: ReactNode
  /** A full-width note under the row grid (the reminder outcome). */
  trailing?: ReactNode
}

/** The manager board's employee row shell — avatar initials, the name over
    its meta line, and the actions cell — shared by the direct-report and
    covered-review cards so the two boards stay one visual row. */
export function ReviewRow({ name, meta, tag, actions, leading, trailing }: ReviewRowProps) {
  // Long names read to the row's 16-character budget; the full name stays on
  // the title tooltip.
  const displayName = name.length > 16 ? `${name.slice(0, 16)}…` : name
  return (
    <article
      className={
        leading === undefined
          ? 'reportees-board__row'
          : 'reportees-board__row reportees-board__row--selectable'
      }
    >
      {leading}
      <div className="reportees-board__av" aria-hidden="true">{initialsOf(name)}</div>
      <div className="reportees-board__body">
        <div className="reportees-board__name">
          <strong title={name}>{displayName}</strong>
          {tag ?? null}
        </div>
        <p className="reportees-board__meta">{meta}</p>
      </div>
      <div className="reportees-board__acts">{actions}</div>
      {trailing ?? null}
    </article>
  )
}
