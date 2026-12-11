import { Button } from '../atoms/Button'
import { Icon } from '../atoms/Icon'
import { Textarea } from '../atoms/Textarea'
import type { ForwardCommitment } from '../../lib/types'

/** Three empty slots are the baseline every employee gets; the + button keeps
    appending more, and only rows past the baseline can be removed. The first
    three are permanent, matching the backend's baseline list. */
const BASELINE_ROWS = 3

/** The sheet's ceiling: filled rows beyond it are refused by the backend
    (services/self_evaluation.COMMITMENT_CAP — the authoritative number), so
    the Add affordance disappears once the cap is reached. */
const MAX_COMMITMENTS = 10

const isFilled = (row: ForwardCommitment): boolean =>
  row.commitment.trim() !== '' || row.support.trim() !== ''

export interface ForwardCommitmentsPanelProps {
  commitments: readonly ForwardCommitment[]
  readOnly: boolean
  onAdd: () => void
  onRemove: (id: number) => void
  /** Absent on display-only renders. */
  onCommitmentChange?: (id: number, field: 'commitment' | 'support', value: string) => void
  /** The goal sheet's third column, editable only where the manager view
      asks for it (rule 1: the backend accepts the words only after the
      goal deadline closed the sheet). Defaults off — every existing render
      keeps the disabled placeholder column. */
  managerEditable?: boolean
  onManagerChange?: (id: number, value: string) => void
  /** The inner bold heading, for renders that sit under no card caption;
      the manager view's card already captions the block, so it hides it. */
  heading?: boolean
}

export function ForwardCommitmentsPanel({
  commitments,
  readOnly,
  onCommitmentChange,
  onAdd,
  onRemove,
  managerEditable,
  onManagerChange,
  heading = true,
}: ForwardCommitmentsPanelProps) {
  /* The words column's one lock: manager editability. The employee's wizard
     and submitted view both leave it disabled (managerEditable absent);
     only the manager view asks for it — the readOnly flag deliberately does
     not participate, since the two headers flip it in opposite states. */
  const wordsDisabled = !managerEditable
  return (
    <div className="commitments">
      {heading ? <h3 className="question-panel__title">Forward commitments for 2027</h3> : null}
      <p className="commitments__note">
        Note: This will be documented as part of your goal-setting process
      </p>
      <div className="commitments__row commitments__header">
        <span className="commitments__col-label">
          Commitments<span className="req"> *</span>
        </span>
        <span className="commitments__col-label">
          Support required<span className="req"> *</span>
        </span>
        <span className="commitments__col-label">Manager comments</span>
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
                placeholder="N/A"
                value={commitment.commitment}
                disabled={readOnly}
                onChange={(event) =>
                  onCommitmentChange?.(commitment.id, 'commitment', event.target.value)
                }
              />
            </div>
            <Textarea
              id={`commitment-support-${commitment.id}`}
              aria-label="Support required"
              placeholder="N/A"
              value={commitment.support}
              disabled={readOnly}
              onChange={(event) =>
                onCommitmentChange?.(commitment.id, 'support', event.target.value)
              }
            />
            {/* the manager's own word on the row: read-only to the employee
                (whatever the wire carries in), editable through the manager
                view when the sheet's rows are frozen. */}
            <Textarea
              id={`commitment-manager-${commitment.id}`}
              aria-label={`Manager comment ${index + 1}`}
              value={commitment.managerComment ?? ''}
              disabled={wordsDisabled}
              onChange={(event) => onManagerChange?.(commitment.id, event.target.value)}
            />
          </div>
        </div>
      ))}
      {!readOnly && commitments.filter(isFilled).length < MAX_COMMITMENTS ? (
        <Button
          className="btn--sentence commitments__add"
          aria-label="Add commitment"
          onClick={onAdd}
        >
          Add more
        </Button>
      ) : null}
    </div>
  )
}
