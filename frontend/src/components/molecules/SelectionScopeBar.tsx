import { Button } from '../atoms/Button'

export interface SelectionScopeBarProps {
  /** What the selection covers right now, in the caller's words. */
  message: string
  /** The one widening (or clearing) action the bar offers. */
  actionLabel: string
  onAction: () => void
  /** True while the action's read is in flight. */
  busy?: boolean
}

/** The strip above a paged table that says how far a selection reaches and
    offers the one next step — widen it past the page, or clear it. */
export function SelectionScopeBar({ message, actionLabel, onAction, busy = false }: SelectionScopeBarProps) {
  return (
    <div className="selection-scope-bar" role="status">
      <span>{message}</span>
      <Button variant="ghost" size="sm" disabled={busy} busy={busy} onClick={onAction}>
        {actionLabel}
      </Button>
    </div>
  )
}
