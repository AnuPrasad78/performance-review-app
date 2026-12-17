/** The manager overview's roster facet chips — their picks ride the board's
    server read now (the board is served paged), so this module only owns
    the chips' shape. */
export interface ManagerBoardFacets {
  readonly account: string
  readonly project: string
  readonly businessUnit: string
  readonly location: string
}

export type ManagerBoardFacetKey = keyof ManagerBoardFacets
