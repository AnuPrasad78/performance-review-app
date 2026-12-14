import { fetchCycleSettings } from './api'
import { fetchManagerStatus } from './managerApi'
import { managerWindowOpen } from './managerWindow'

/** The employee landing rule (sign-ins without an explicit destination and
    the / home redirect): once the manager window has begun, a reporting
    manager's first view is the team submission board; everyone else — a
    manager before the window included, and an unreachable API answers the
    same fail-closed way the route gates do — lands on their own dashboard. */
export async function resolveEmployeeHome(): Promise<string> {
  const status = await fetchManagerStatus()
  if (!(status.ok && status.isManager)) return '/dashboard'
  const cycle = await fetchCycleSettings()
  return cycle.ok && managerWindowOpen(cycle.settings) ? '/manager/reviews' : '/dashboard'
}
