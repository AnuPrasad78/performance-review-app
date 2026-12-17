import { FormField } from './FormField'
import { Textarea } from '../atoms/Textarea'
import { SaveStatusChip, type SaveChipState } from './SaveStatusChip'
import type { AssessmentQuestionId } from '../../lib/types'

export interface ManagerCommentsFieldProps {
  questionId: AssessmentQuestionId
  /** The stored manager comment for this question. */
  value: string
  onChange: (value: string) => void
  /** A submitted review locks its words: the inputs go quiet. */
  disabled?: boolean
  /** This box's own save acknowledgement, on the label row — present while
      its patch travels and for the brief moment after it lands. */
  saveState?: SaveChipState | null
}

/** The manager's comment block beside one employee response (the Manager
    View's aside column). Saving lives at the page's end — one action saves
    every unsaved word together. */
export function ManagerCommentsField({
  questionId,
  value,
  onChange,
  disabled = false,
  saveState = null,
}: ManagerCommentsFieldProps) {
  return (
    <FormField
      id={`manager-comment-${questionId}`}
      label="Manager comments"
      hint={saveState !== null ? <SaveStatusChip state={saveState} /> : undefined}
    >
      <Textarea
        id={`manager-comment-${questionId}`}
        value={value}
        placeholder="Write your feedback for this response."
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      />
    </FormField>
  )
}
