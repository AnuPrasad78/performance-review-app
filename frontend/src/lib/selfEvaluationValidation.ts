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
  const priorManagerReview =
    draft.priorManagerReview === null ? 'Mandatory field — choose Yes or No.' : null
  // N/A is the commitments sheet's admitted no-report: a blank cell reads the
  // placeholder, the preview and the PDF render N/A for it, and the backend's
  // submission check treats unset or blank rows the same — so the rows never
  // block submission.

  return {
    fieldErrors: { questionErrors, overallRating, overallSummary, priorManagerReview },
    isValid:
      !hasQuestionErrors &&
      overallRating === null &&
      overallSummary === null &&
      priorManagerReview === null,
  }
}
