import { FormField } from './FormField'
import { Textarea } from '../atoms/Textarea'
import type { AssessmentQuestionId } from '../../lib/types'

export interface ManagerCommentsFieldProps {
  questionId: AssessmentQuestionId
  /** The stored manager comment for this question. */
  value: string
  onChange: (value: string) => void
  /** A submitted review locks its words: the inputs go quiet. */
  disabled?: boolean
}

/** The manager's comment block beside one employee response (the Manager
    View's aside column). Saving lives at the page's end — one action saves
    every unsaved word together. */
export function ManagerCommentsField({
  questionId,
  value,
  onChange,
  disabled = false,
}: ManagerCommentsFieldProps) {
  return (
    <FormField id={`manager-comment-${questionId}`} label="Manager comments">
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
