import { fetchManagerStatus } from './managerApi'

/** The employee landing rule (sign-ins without an explicit destination and
    the / home redirect): a reporting manager's first view is the team
    submission board — the view is theirs from the cycle's start, its actions
    merely locked until the window — and everyone else, with an unreachable
    API answering the same fail-closed way the route gates do, lands on their
    own dashboard. */
export async function resolveEmployeeHome(): Promise<string> {
  const status = await fetchManagerStatus()
  if (!(status.ok && status.isManager)) return '/dashboard'
  return '/manager/reviews'
}
