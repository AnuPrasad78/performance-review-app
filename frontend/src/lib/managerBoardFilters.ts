/** The manager overview's roster facet chips — their picks ride the board's
    server read now (the board is served paged), so this module owns the
    facets' shape and the option lists read off the whole team. */
import type { ReviewStatusWire } from './types'

export interface ManagerBoardFacets {
  readonly account: string
  readonly project: string
  readonly businessUnit: string
  readonly location: string
}

export type ManagerBoardFacetKey = keyof ManagerBoardFacets

export function uniqueValues(
  reportees: readonly ReviewStatusWire[],
  read: (employee: ReviewStatusWire['employee']) => string,
): readonly string[] {
  const values = new Set<string>()
  for (const reportee of reportees) {
    const value = read(reportee.employee).trim()
    if (value !== '') values.add(value)
  }
  return [...values].sort((a, b) => a.localeCompare(b))
}
