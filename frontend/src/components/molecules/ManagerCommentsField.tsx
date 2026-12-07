import { Button } from '../atoms/Button'
import { FormField } from './FormField'
import { Textarea } from '../atoms/Textarea'
import type { AssessmentQuestionId } from '../../lib/types'

export interface ManagerCommentsFieldProps {
  questionId: AssessmentQuestionId
  /** The stored manager comment for this question. */
  value: string
  busy: boolean
  /** The textarea carries unsaved edits — the only state the Save button
      reads it for; the backend merges the whole comment map on save. */
  dirty: boolean
  error: string | null
  onChange: (value: string) => void
  onSave: () => void
}

/** The manager's comment block beside one employee response (the Manager
    View's aside column) — label, textarea, explicit save. */
export function ManagerCommentsField({
  questionId,
  value,
  busy,
  dirty,
  error,
  onChange,
  onSave,
}: ManagerCommentsFieldProps) {
  return (
    <FormField
      id={`manager-comment-${questionId}`}
      label="Manager comments"
      error={error}
    >
      <Textarea
        id={`manager-comment-${questionId}`}
        value={value}
        placeholder="Write your feedback for this response."
        onChange={(event) => onChange(event.target.value)}
      />
      <div className="manager-comments__actions">
        <Button size="sm" variant="ghost" busy={busy} disabled={!dirty} onClick={onSave}>
          Save comment
        </Button>
      </div>
    </FormField>
  )
}
