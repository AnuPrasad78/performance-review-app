import type { AssessmentQuestion, AssessmentQuestionId, ForwardCommitment, RatingScaleEntry } from './types'

/** The 2026 form's question numbers, shared by the wizard and the preview view. */
export const QUESTION_LABELS: Record<AssessmentQuestionId, string> = {
  contribution: 'Q1',
  strengths: 'Q2',
  development: 'Q3',
  support: 'Q4',
}

/** Wizard-step headings that differ from the review document's own titles;
    unspecified questions show their document title. */
export const WIZARD_QUESTION_HEADINGS: Partial<Record<AssessmentQuestionId, string>> = {
  contribution: "Let's start with your performance",
}

/** Static 2026 review form content (the review document this screen implements). The
    backend seam will replace this module's data with API responses; component code
    reads types only. Promotion period: Jan. 1, 2026 to Dec. 31, 2026. */
export const REVIEW_QUESTIONS: readonly AssessmentQuestion[] = [
  {
    id: 'contribution',
    title: 'Key contributions and achievements',
    question:
      'What were your most significant contributions, deliveries, or achievements during 2026, and what impact did they create?',
    employeeResponse: '',
    managerComment: null,
  },
  {
    id: 'strengths',
    title: 'What are some things you do well?',
    question: 'Describe your key strengths and the parts of your role you perform best.',
    employeeResponse: '',
    managerComment: null,
  },
  {
    id: 'development',
    title: 'Where do you want to get better in 2027?',
    question:
      'Identify the capabilities or areas you (or your manager) see as development areas, and how you plan to grow them in the next cycle?',
    employeeResponse: '',
    managerComment: null,
  },
  {
    id: 'support',
    title: 'What support would help you do your best work in 2027?',
    question:
      'What help do you need from Emids — skills, tools, mentoring, exposure, or role clarity — to perform better in the next cycle?',
    employeeResponse: '',
    managerComment: null,
  },
]

/** The form's three permanent commitment rows: both cells of each row are
    mandatory, so an employee with nothing to report types N/A (the rows'
    placeholder — the backend's submission check only counts non-blank cells). */
export const BASELINE_COMMITMENTS: readonly ForwardCommitment[] = [
  { id: 1, commitment: '', support: '' },
  { id: 2, commitment: '', support: '' },
  { id: 3, commitment: '', support: '' },
]

/** The 2026 form's contractual due date, used until the admin publishes cycle settings. */
export const DEFAULT_SUBMISSION_DEADLINE = '2027-01-15'

/** The published rating definition (the review document's scale reference). */
export const RATING_SCALE_REFERENCE: readonly RatingScaleEntry[] = [
  {
    value: 1,
    name: 'Needs Improvement',
    description: 'Did not meet expected targets; needs improvement.',
  },
  {
    value: 2,
    name: 'Partially Meets Expectations',
    description: 'Partially met expected targets; needs improvement.',
  },
  {
    value: 3,
    name: 'Meets Expectations',
    description: 'Meets expected targets; achieved intended results.',
  },
  {
    value: 4,
    name: 'Exceeds Expectations',
    description: 'Delivered and exceeded targets and results.',
  },
  {
    value: 5,
    name: 'Significantly Exceeds Expectations',
    description: 'Significantly exceeded targets; contributed to process improvement.',
  },
]

/** How an employee fetches a prior manager review — one source shared by the
    gate's guidance dialog and the attachments card's hover guide. */
export const PRIOR_MANAGER_REVIEW_STEPS: readonly string[] = [
  'Write to your previous manager — or to every manager you worked under during the review period — and ask them to share a written review of your performance for the time you spent on their team.',
  'If any such manager is no longer with the organization, please reach out to the next reporting authority of the respective project or team, who may provide an equivalent written assessment on the former manager\'s behalf.',
  'Once you receive their response, upload it in the documents section below. Any additional evidence that supports the review, such as client appreciation emails or awards, may be attached there as well.',
  'Keep all attachments within the accepted file types (PDF, DOC, DOCX, JPG, PNG) and the combined size limit of 5 MB.',
]
