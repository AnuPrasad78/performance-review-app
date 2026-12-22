import type { ReviewStatus } from './types'

/** docs/manager_view_design.md §6 — the manager-side status dictionary:
    card tag (word + color pair), the action stage the card reads, and the
    filter group the row lands in.

    Stage: 0 = the employee still owns the form, 1 = submitted and awaiting
    the manager, 2 = the manager's review is in progress, 3 = the manager
    evaluation is complete. */
export type ManagerTagTone = 'grey' | 'amber' | 'blue' | 'green'

export interface ManagerStatusDescriptor {
  word: string
  tone: ManagerTagTone
  stage: 0 | 1 | 2 | 3
  /** needs = awaiting or in the manager's own review; waiting = the
      employee still owns the form; done = the manager's review closed. */
  group: 'needs' | 'waiting' | 'done'
}

export const MANAGER_STATUS_DESCRIPTORS: Record<ReviewStatus, ManagerStatusDescriptor> = {
  not_started: { word: 'Self-evaluation not started', tone: 'grey', stage: 0, group: 'waiting' },
  self_evaluation_in_progress: { word: 'Self-evaluation in progress', tone: 'grey', stage: 0, group: 'waiting' },
  self_evaluation_completed: { word: 'Ready for your review', tone: 'green', stage: 1, group: 'needs' },
  in_manager_review: { word: 'Ready for your review', tone: 'green', stage: 1, group: 'needs' },
  manager_evaluation_in_progress: { word: "You're reviewing", tone: 'blue', stage: 2, group: 'needs' },
  manager_evaluation_completed: { word: 'Review done', tone: 'amber', stage: 3, group: 'done' },
}

export function managerStatusDescriptor(status: ReviewStatus): ManagerStatusDescriptor {
  return MANAGER_STATUS_DESCRIPTORS[status]
}
