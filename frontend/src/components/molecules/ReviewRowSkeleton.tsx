import { Skeleton } from '../atoms/Skeleton'

export interface ReviewRowSkeletonProps {
  /** The actions cell's button bands — the team row carries three, the
      covered row one. */
  buttons?: number
}

/** A shimmering stand-in for the manager board's employee row: the avatar
    circle, the name over its meta line, and the status tag beside the
    row's action buttons. */
export function ReviewRowSkeleton({ buttons = 3 }: ReviewRowSkeletonProps) {
  return (
    <div className="review-row-skeleton">
      <Skeleton circle width="44px" height="44px" />
      <div className="review-row-skeleton__body">
        <Skeleton height="14px" width="30%" />
        <Skeleton height="9.6px" width="46%" />
      </div>
      <div className="review-row-skeleton__acts">
        <Skeleton width="58px" height="20px" />
        {Array.from({ length: buttons }).map((_, index) => (
          <Skeleton key={index} width="88px" height="27.2px" />
        ))}
      </div>
    </div>
  )
}
