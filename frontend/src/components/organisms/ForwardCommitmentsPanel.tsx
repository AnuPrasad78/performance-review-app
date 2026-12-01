import { Card } from '../atoms/Card'
import { Icon } from '../atoms/Icon'
import { Textarea } from '../atoms/Textarea'
import type { ForwardCommitment } from '../../lib/types'

/** Three empty slots are the baseline every employee gets; the + button keeps
    appending more, and only rows past the baseline can be removed. The first
    three are permanent, matching the backend's baseline list. */
const BASELINE_ROWS = 3

export interface ForwardCommitmentsPanelProps {
  commitments: readonly ForwardCommitment[]
  readOnly: boolean
  onAdd: () => void
  onRemove: (id: number) => void
  /** Absent on display-only renders. */
  onCommitmentChange?: (id: number, field: 'commitment' | 'support', value: string) => void
  /** The first commitment is required; rendering its error makes that explicit. */
  error?: string | null
}

export function ForwardCommitmentsPanel({
  commitments,
  readOnly,
  error,
  onCommitmentChange,
  onAdd,
  onRemove,
}: ForwardCommitmentsPanelProps) {
  return (
    <Card>
      <div className="commitments">
        <p className="commitments__hint">
          The three rows below are mandatory and start filled with N/A (Not Applicable).
          Overwrite them with your prior commitments, or keep N/A where there is nothing to report.
        </p>
        <div className="commitments__row commitments__header">
          <span className="field__label">
            Commitment<span className="req"> *</span>
          </span>
          <span className="field__label">
            Agreed support / conditions<span className="req"> *</span>
          </span>
        </div>
        {commitments.map((commitment, index) => (
          <div key={commitment.id} className="commitments__item">
            {index + 1 > BASELINE_ROWS && !readOnly ? (
              <div className="commitments__head">
                <button
                  type="button"
                  className="commitments__action"
                  aria-label={`Remove commitment ${index + 1}`}
                  onClick={() => onRemove(commitment.id)}
                >
                  <Icon name="minus" size={14} />
                </button>
              </div>
            ) : null}
            <div className="commitments__row">
              <div className="commitments__cell">
                <Textarea
                  id={`commitment-${commitment.id}`}
                  aria-label={`Commitment ${index + 1}`}
                  value={commitment.commitment}
                  disabled={readOnly}
                  onChange={(event) =>
                    onCommitmentChange?.(commitment.id, 'commitment', event.target.value)
                  }
                />
              </div>
              <Textarea
                id={`commitment-support-${commitment.id}`}
                aria-label="Agreed support / conditions"
                value={commitment.support}
                disabled={readOnly}
                onChange={(event) =>
                  onCommitmentChange?.(commitment.id, 'support', event.target.value)
                }
              />
            </div>
          </div>
        ))}
        {/* The sheet stays one unbroken grid; the verdict sits under its last row. */}
        {error ? (
          <p className="field__error" role="alert">
            {error}
          </p>
        ) : null}
        {!readOnly ? (
          <button
            type="button"
            className="commitments__action commitments__add"
            aria-label="Add commitment"
            onClick={onAdd}
          >
            <Icon name="plus" size={14} />
          </button>
        ) : null}
      </div>
    </Card>
  )
}
