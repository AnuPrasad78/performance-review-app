import type { SelfEvaluationDraft, SelfEvaluationValidation } from './types'

/** Single source of truth for self-evaluation submission rules. The backend's
    service check (_submission_missing_parts) is authoritative at the
    boundary and mirrors the verdicts made here. */
export function validateSelfEvaluation(draft: SelfEvaluationDraft): SelfEvaluationValidation {
  const questionErrors: SelfEvaluationValidation['fieldErrors']['questionErrors'] = {}
  let hasQuestionErrors = false

  for (const question of draft.questions) {
    if (question.employeeResponse.trim() === '') {
      questionErrors[question.id] = 'Mandatory field — write your response before submitting.'
      hasQuestionErrors = true
    }
  }

  const overallRating =
    draft.overallRating === null ? 'Mandatory field — choose your overall self-rating.' : null
  const overallSummary =
    draft.overallSummary.trim() === '' ? 'Mandatory field — write your overall summary comment.' : null
  // The form's three permanent rows are mandatory and both of their cells
  // answer to it: N/A is the admitted no-report and is prefilled, a blank
  // cell is not (the same verdict the backend's submission check renders).
  const commitments =
    draft.commitments.slice(0, 3).some(
      (commitment) => commitment.commitment.trim() === '' || commitment.support.trim() === '',
    )
      ? 'Fill both the commitment and its agreed support — keep N/A (Not Applicable) where there is nothing to report.'
      : null

  return {
    fieldErrors: { questionErrors, overallRating, overallSummary, commitments },
    isValid: !hasQuestionErrors && overallRating === null && overallSummary === null && commitments === null,
  }
}
