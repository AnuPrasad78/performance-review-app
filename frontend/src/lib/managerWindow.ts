import { todayIsoDate } from './dates'
import type { CycleSettings } from './types'

/** The manager window's single verdict, shared by the route shell's gate and
    the dashboard's manager home redirect: open from the cycle's manager
    start date onward, never re-closing on the end date (HR release follows
    it and the manager's team record stays theirs to read). Both sides are
    ISO day strings, so the compare is timezone-stable; the server's own
    day-based gate on the data endpoints stays the last word. */
export function managerWindowOpen(
  settings: Pick<CycleSettings, 'managerReviewStart'>,
  today: string = todayIsoDate(),
): boolean {
  return today >= settings.managerReviewStart
}

/** What the manager routes' layout hands its pages through the outlet: the
    window's locked verdict and, while locked, the wording every muted
    action repeats. The server's own gate stays the last word either way. */
export interface ManagerWindowContext {
  locked: boolean
  unlockNote: string | null
}
