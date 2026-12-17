import { useEffect, useMemo, useState } from 'react'
import { useDelaySkeleton } from '../hooks/useDelaySkeleton'
import { Card } from '../components/atoms/Card'
import { Skeleton } from '../components/atoms/Skeleton'
import { TableSkeleton } from '../components/molecules/TableSkeleton'
import { ReviewStatusBoard } from '../components/organisms/ReviewStatusBoard'
import { TableQueryControls, type TableFilterSpec } from '../components/molecules/TableQueryControls'
import { ReviewDownloadsButton } from '../components/molecules/ReviewDownloadsButton'
import { AdminTemplate } from '../components/templates/AdminTemplate'
import { useCompletedReviews } from '../hooks/useCompletedReviews'
import { type ProfileReviewActions } from '../hooks/useProfileReview'
import {
  fetchEmployeeFacets,
  fetchEmployeeEvaluation,
  fetchReviewBoard,
  fetchReviewStatusCsvExport,
} from '../lib/api'
import { appliedFilters } from '../lib/exportFilters'
import { FilterChipsBar } from '../components/molecules/FilterChipsBar'
import { saveTableExport, type ExportFormat } from '../lib/tableExport'
import { rosterTotal } from '../lib/reviewStatusStore'
import { saveReviewPdf } from '../lib/reviewDownloads'
import { COMPLETION_FILTERS, type CompletionFilter } from '../lib/reviewStatusStore'
import { useAdminStore } from '../state/AdminContext'
import { useAuth } from '../state/AuthContext'
import type {
  RosterFacets,
  RosterQuery,
  RosterSortField,
  ReviewBoardPage,
} from '../lib/types'

/** One Search & Filter, top-right in the page head, narrows everything on
    the page. The board still reads twice against the same endpoint (GET
    /api/evaluations): the tiles and pie read the page's search and dropdown
    words alone — never the status word, since the pie *is* the status
    breakdown — while the table adds its status funnel, sort and page. The
    toolbar's Evaluation status dropdown feeds the same word the column
    funnel writes, so the two controls can never disagree. */
type PageFilterKey = (typeof FILTER_KEYS)[number]['key']
type PieQuery = Pick<RosterQuery, 'search' | PageFilterKey>

interface TableQuery extends RosterQuery {
  status: CompletionFilter
  page: number
}

interface BoardState {
  pieBoard: ReviewBoardPage | null
  tableBoard: ReviewBoardPage | null
  error: string | null
}

/** The table opens on All: no filter word merges the lifecycle stages, so
    the unfiltered read is the honest first view. */
const EMPTY_TABLE_QUERY: TableQuery = { status: 'all', page: 1 }

/** The page toolbar's dropdowns; the values are served whole-roster by the
    facets endpoint once per mount. */
const FILTER_KEYS: readonly {
  key: 'designation' | 'businessUnit' | 'businessPartner' | 'currentAccount' | 'project' | 'deliveryManager' | 'deliveryHead' | 'reportingManager'
  facet: 'designations' | 'businessUnits' | 'businessPartners' | 'currentAccounts' | 'projects' | 'deliveryManagers' | 'deliveryHeads' | 'reportingManagers'
  label: string
}[] = [
  { key: 'designation', facet: 'designations', label: 'Designation' },
  { key: 'businessUnit', facet: 'businessUnits', label: 'Business unit' },
  { key: 'businessPartner', facet: 'businessPartners', label: 'Business partner' },
  { key: 'currentAccount', facet: 'currentAccounts', label: 'Current account' },
  { key: 'project', facet: 'projects', label: 'Project' },
  { key: 'deliveryManager', facet: 'deliveryManagers', label: 'Delivery manager' },
  { key: 'deliveryHead', facet: 'deliveryHeads', label: 'Delivery head' },
  { key: 'reportingManager', facet: 'reportingManagers', label: 'Reporting manager' },
]

const withAny = (label: string, values: string[] | null) => [
  { value: '', label },
  ...(values ?? []).map((value) => ({ value, label: value })),
]

export function ReviewStatusPage() {
  const [state, setState] = useState<BoardState>({
    pieBoard: null,
    tableBoard: null,
    error: null,
  })
  // Per-scope in-flight flags: each read announces its own loading moment so
  // the pie and the grid can veil the stale numbers while the new ones travel.
  const [pieBusy, setPieBusy] = useState(true)
  const [tableBusy, setTableBusy] = useState(true)
  const [tableQuery, setTableQuery] = useState<TableQuery>(EMPTY_TABLE_QUERY)
  const pieQuery: PieQuery = { search: tableQuery.search }
  for (const { key } of FILTER_KEYS) pieQuery[key] = tableQuery[key]
  /** Placeholder bands wait 180ms before showing — fast answers never flash. */
  const boardSkeletonVisible = useDelaySkeleton(
    (state.pieBoard === null || state.tableBoard === null) && state.error === null,
  )
  const [facets, setFacets] = useState<RosterFacets | null>(null)
  const { notify } = useAdminStore()
  const { session } = useAuth()
  // The review-document download permission (pr_0030): the master admin set
  // it on this admin's row — the backend refuses the exports with the one
  // 403 word, so the page hides the buttons rather than show them to end in
  // an error. Masters and sessions remembered before the permission landed
  // read as allowed (the migration's own default).
  const canDownloadReviews = session?.canDownloadReviews !== false
  const { pieBoard, tableBoard, error } = state
  const completedReviews = useCompletedReviews(tableQuery)

  /** The bulk ZIP of completed review PDFs under the composed table query —
      the page turns the shared hook's failure word into the toast. */
  async function downloadCompletedZips(): Promise<void> {
    const result = await completedReviews.download()
    if (!result.ok) notify('error', result.detail)
  }

  /** The board's export: the server renders every employee row the
      composed query matches — search, filters, and sort riding along, never
      just this page's slice — and the chosen format and the filter-named
      file are built from that CSV. */
  async function exportReviewStatus(format: ExportFormat): Promise<void> {
    const result = await fetchReviewStatusCsvExport(tableQuery)
    if (!result.ok) {
      notify('error', result.detail)
      return
    }
    await saveTableExport(result.blob, format, {
      base: 'review-status',
      title: 'Review status',
      filters: appliedFilters(tableQuery),
    })
  }

  /** One employee's review document: the page reads and saves a single
      profile card's PDF through the shared review downloads seam; the card
      shows the download only when the row's pill reads a past-submission
      stage (self_evaluation_completed on, whatever the manager phase) and
      this admin carries the download permission (pr_0030). */
  const reviewActions = useMemo<ProfileReviewActions>(
    () => ({
      download: async (employee) => {
        if (!canDownloadReviews) {
          notify('error', 'Your admin access does not allow downloading reviews.')
          return
        }
        const result = await fetchEmployeeEvaluation(employee.employeeId)
        if (result.ok) {
          saveReviewPdf(result.data)
          return
        }
        notify('error', result.detail)
      },
    }),
    [notify, canDownloadReviews],
  )

  // The filter dropdowns serve whole-roster values once; they never change
  // with either query, so they fetch only on mount.
  useEffect(() => {
    let cancelled = false
    void fetchEmployeeFacets().then((result) => {
      if (!cancelled && result.ok) setFacets(result.facets)
    })
    return () => {
      cancelled = true
    }
  }, [])

  // Each scope's effect rides its own query's content, not its identity: a
  // select that re-sets the same word must not re-fetch either read.
  useEffect(() => {
    let cancelled = false
    setPieBusy(true)
    void fetchReviewBoard({ ...pieQuery, status: 'all', page: 1 }).then((result) => {
      if (cancelled) return
      setPieBusy(false)
      if (result.ok) {
        setState((current) => ({ ...current, pieBoard: result.board, error: null }))
      } else {
        setState((current) => ({ ...current, error: result.detail }))
      }
    })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps — the fetch keys off
    // the serialized query; a new object with identical content must re-fetch
    // exactly nothing.
  }, [JSON.stringify(pieQuery)])

  useEffect(() => {
    let cancelled = false
    setTableBusy(true)
    void fetchReviewBoard(tableQuery).then((result) => {
      if (cancelled) return
      setTableBusy(false)
      if (result.ok) {
        setState((current) => ({ ...current, tableBoard: result.board, error: null }))
      } else {
        setState((current) => ({ ...current, error: result.detail }))
      }
    })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps — the fetch keys off
    // the serialized query; a new object with identical content must re-fetch
    // exactly nothing.
  }, [JSON.stringify(tableQuery)])

  const pageCount =
    tableBoard === null ? 1 : Math.max(1, Math.ceil(tableBoard.total / tableBoard.pageSize))

  // The table's row set shrank under this page: land on the last page the
  // server still holds instead of showing an empty grid.
  useEffect(() => {
    if (pageCount > 0 && tableQuery.page > pageCount) {
      setTableQuery((current) => ({ ...current, page: pageCount }))
    }
  }, [pageCount, tableQuery.page])

  /** Any non-page word moves the table read back to the first page — the
      server answers a different question now. */
  function updateTableQuery(patch: Omit<Partial<TableQuery>, 'page'>): void {
    setTableQuery((current) => ({ ...current, ...patch, page: 1 }))
  }

  /** Filter keys are this page's own spec authorship (TableFilterSpec.key);
      a blank choice means "any" and drops the word from the query. The
      Evaluation status dropdown rides this same seam — its no-op word is
      "all" (never blank), landing on the same state the column funnel
      writes, so the two controls stay in step. */
  function choosePageFilter(key: string, value: string): void {
    updateTableQuery({ [key]: value || undefined } as Omit<Partial<TableQuery>, 'page'>)
  }

  /** Clear empties every filter word — search, dropdowns, and the
      table's status funnel (back to All) — so the button lives up to its
      name wholesale; sort stays where the admin put it. */
  function clearPageFilters(): void {
    setTableQuery((current) => ({
      status: 'all',
      sortBy: current.sortBy,
      sortOrder: current.sortOrder,
      page: 1,
    }))
  }

  /** The column headers carry sorting: a first click sorts ascending, a
      second reverses; a new column starts over at ascending. It flips on the
      queued state, not the last render's — two quick clicks must still see
      the first's order. */
  function chooseSort(sortKey: string): void {
    setTableQuery((current) => ({
      ...current,
      sortBy: sortKey as RosterSortField,
      sortOrder: current.sortBy === sortKey && current.sortOrder === 'asc' ? 'desc' : 'asc',
      page: 1,
    }))
  }

  /** The page toolbar's dropdowns. The Evaluation status dropdown rides
      first — the same lifecycle word the table column's funnel feeds, so the
      two share one word and can never disagree; the pie deliberately never
      reads it (the pie is the status breakdown). The rest are served
      whole-roster value lists once per mount. */
  const pageFilters: readonly TableFilterSpec[] = [
    {
      key: 'status',
      label: 'Evaluation status',
      options: COMPLETION_FILTERS,
      value: tableQuery.status,
    },
    ...FILTER_KEYS.map((spec) => ({
      key: spec.key,
      label: spec.label,
      options: withAny('Any', facets !== null ? facets[spec.facet] : null),
      value: tableQuery[spec.key] ?? '',
    })),
  ]

  /** The table-top chips: every word the composed table query carries, the
      same vocabulary the export's file name is built from. The X drops
      exactly its word; the bar's Clear all is this page's own reset that
      leaves sort standing. */
  const filterChips = appliedFilters(tableQuery).map(({ key, label, value }) => ({
    key,
    label,
    value,
    onRemove: () => updateTableQuery({ [key]: undefined } as Omit<Partial<TableQuery>, 'page'>),
  }))

  return (
    <AdminTemplate
      eyebrow="Admin · Reviews"
      title="Performance Review Progress"
      lead="Track every employee's review progress for this cycle. Search, filter, and sort employees using Search & Filter."
      actions={
        <TableQueryControls
          search={tableQuery.search ?? ''}
          onSearchChange={(search) => updateTableQuery({ search: search || undefined })}
          filters={pageFilters}
          onFilterChange={choosePageFilter}
          onClear={clearPageFilters}
        />
      }
    >
      {error !== null ? (
        <p style={{ color: 'var(--red-deep)' }}>{error}</p>
      ) : pieBoard === null || tableBoard === null ? (
        <Card captionAccent>
          <div role="status" aria-label="Loading the review board">
            <span className="sr-only">Loading the review board.</span>
            {boardSkeletonVisible ? (
              <>
                <div className="stat-board board-skeleton">
                  <div className="tiles">
                    {Array.from({ length: 4 }).map((_, index) => (
                      <div className="tile board-skeleton__tile" key={index}>
                        <Skeleton height="8px" width="40%" />
                        <Skeleton height="20.8px" width="34%" />
                        <Skeleton height="8.8px" width="72%" />
                      </div>
                    ))}
                  </div>
                  <div className="board-skeleton__pie">
                    <Skeleton circle height="102.4px" width="102.4px" />
                    <div className="board-skeleton__legend">
                      <Skeleton height="8px" width="76.8px" />
                      <Skeleton height="8px" width="64px" />
                      <Skeleton height="8px" width="83.2px" />
                    </div>
                  </div>
                </div>
                <TableSkeleton
                  columns={[
                    { weight: 2.4 },
                    { weight: 2.8 },
                    { weight: 1.4 },
                    { weight: 2.2 },
                    { weight: 2.6 },
                    { weight: 1.8 },
                  ]}
                />
              </>
            ) : null}
          </div>
        </Card>
      ) : (
        <>
        <FilterChipsBar chips={filterChips} onClearAll={clearPageFilters} />
        <ReviewStatusBoard
          pieCounts={pieBoard.statusCounts}
          pieBusy={pieBusy}
          entries={tableBoard.reviews}
          total={tableBoard.total}
          tableRosterTotal={rosterTotal(tableBoard.statusCounts)}
          tableBusy={tableBusy}
          page={tableQuery.page}
          pageCount={pageCount}
          onPageChange={(page) => setTableQuery((current) => ({ ...current, page }))}
          onExport={exportReviewStatus}
          sort={{
            sortBy: tableQuery.sortBy ?? 'employeeName',
            sortOrder: tableQuery.sortOrder ?? 'asc',
            onChange: chooseSort,
          }}
          statusFilter={{
            value: tableQuery.status,
            options: COMPLETION_FILTERS,
            onChange: (status) => updateTableQuery({ status: status as CompletionFilter }),
          }}
          tableActions={
            canDownloadReviews ? (
              <ReviewDownloadsButton
                count={completedReviews.count}
                busy={completedReviews.busy}
                onDownload={() => void downloadCompletedZips()}
              />
            ) : null
          }
          review={reviewActions}
        />
        </>
      )}
    </AdminTemplate>
  )
}
