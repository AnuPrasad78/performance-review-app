import { useEffect, useMemo, useState } from 'react'
import { useEmployees } from '../hooks/useEmployees'
import { useDelaySkeleton } from '../hooks/useDelaySkeleton'
import { Card } from '../components/atoms/Card'
import { Skeleton } from '../components/atoms/Skeleton'
import { TableSkeleton } from '../components/molecules/TableSkeleton'
import { UsersTableCard } from '../components/organisms/UsersTableCard'
import { TableQueryControls, type TableFilterSpec } from '../components/molecules/TableQueryControls'
import { AdminTemplate } from '../components/templates/AdminTemplate'
import { useAdminStore } from '../state/AdminContext'
import { useAuth } from '../state/AuthContext'
import {
  fetchEmployeeEvaluation,
  fetchEmployeeFacets,
  fetchEmployeeFormStatus,
  fetchRosterCsvExport,
  patchEmployee,
} from '../lib/api'
import { appliedFilters } from '../lib/exportFilters'
import { FilterChipsBar } from '../components/molecules/FilterChipsBar'
import { saveTableExport, type ExportFormat } from '../lib/tableExport'
import { saveReviewPdf } from '../lib/reviewDownloads'
import { COMPLETION_FILTERS } from '../lib/reviewStatusStore'
import type { ProfileReviewActions } from '../hooks/useProfileReview'
import type {
  Employee,
  EmployeePatch,
  EmployeePatchResult,
  EmployeeStatus,
  RosterFacets,
  RosterQuery,
  RosterSortField,
} from '../lib/types'

type UsersQuery = RosterQuery & { page: number }

const EMPTY_QUERY: UsersQuery = { page: 1 }

/** Any-option + one entry per whole-roster value (once facets arrive). */
const withAny = (label: string, values: string[] | null) => [
  { value: '', label },
  ...(values ?? []).map((value) => ({ value, label: value })),
]

export function UsersPage() {
  const { notify } = useAdminStore()
  /** The signed-in persona's data scope (pr_0023/pr_0024): a scoped
      admin's whole console already reads narrowed server-side — the banner
      names the active dimensions, so a short table reads as "scoped",
      never as "missing data". */
  const session = useAuth().session
  const scopeWords: string[] =
    session?.role === 'admin'
      ? [
          session.businessUnit ? `business unit: ${session.businessUnit}` : null,
          session.businessPartner ? `business partner: ${session.businessPartner}` : null,
          session.deliveryHead ? `delivery head: ${session.deliveryHead}` : null,
        ].filter((word): word is string => word !== null)
      : []
  const [query, setQuery] = useState<UsersQuery>(EMPTY_QUERY)
  const [facets, setFacets] = useState<RosterFacets | null>(null)
  const roster = useEmployees(query)
  /** Placeholder bands wait 180ms before showing — fast answers never flash. */
  const rosterSkeletonVisible = useDelaySkeleton(!roster.loaded && roster.loading)
  const [saveBusy, setSaveBusy] = useState(false)
  const pageCount = Math.max(1, Math.ceil(roster.total / roster.pageSize))

  /** The server exports every employee the composed query matches (not just
      this page's slice) as the roster CSV; the chosen format and the
      filter-named file are built from it. Failures surface as a toast. */
  async function exportRoster(format: ExportFormat): Promise<void> {
    const result = await fetchRosterCsvExport(query)
    if (!result.ok) {
      notify('error', result.detail)
      return
    }
    await saveTableExport(result.blob, format, {
      base: 'employee-master-data',
      title: 'Employee master data',
      filters: appliedFilters(query),
    })
  }

  /** One employee's review document: the card's status probe asks the form
      status endpoint (a pending review answers 200, never a 409), while the
      page reads and saves the card's PDF through the shared review downloads
      seam — only reachable once the card knows the review is completed. */
  const reviewActions = useMemo<ProfileReviewActions>(
    () => ({
      load: async (employee) => {
        const result = await fetchEmployeeFormStatus(employee.employeeId)
        return result.ok ? result.formStatus : null
      },
      download: async (employee) => {
        const result = await fetchEmployeeEvaluation(employee.employeeId)
        if (result.ok) {
          saveReviewPdf(result.data)
          return
        }
        notify('error', result.detail)
      },
    }),
    [notify],
  )

  /** One employee's roster write (the Status column's flip and the edit
      form share it): the patch goes out; on success the roster re-reads its
      page so the table and the open card show the new words, and a failure
      says so through the toast. The result answers the card's seams — the
      save keeps the edit open on it, so the never-unwritten failure must
      read as one. */
  async function writeEmployee(
    employee: Employee,
    patch: EmployeePatch,
  ): Promise<EmployeePatchResult> {
    setSaveBusy(true)
    try {
      const result = await patchEmployee(employee.employeeId, patch)
      if (!result.ok) {
        notify('error', result.detail)
        return result
      }
      roster.refresh()
      return result
    } finally {
      setSaveBusy(false)
    }
  }

  /** The Status column's flip is the one-member patch; the edit form sends
      the fields it changed. Same endpoint, same seam. */
  function setStatus(employee: Employee, status: EmployeeStatus): Promise<void> {
    return writeEmployee(employee, { status }).then(() => undefined)
  }

  const saveEmployee = (
    employee: Employee,
    patch: EmployeePatch,
  ): Promise<EmployeePatchResult> => writeEmployee(employee, patch)

  // The filter dropdowns serve whole-roster values once; they never change
  // with the query, so they fetch only on mount. (Server-side, a scoped
  // admin's facet pools already narrow to their slice.)
  useEffect(() => {
    let cancelled = false
    void fetchEmployeeFacets().then((result) => {
      if (!cancelled && result.ok) setFacets(result.facets)
    })
    return () => {
      cancelled = true
    }
  }, [])

  // The roster shrank under this page (an import removed rows): land on the
  // last page the server still holds instead of showing an empty grid.
  useEffect(() => {
    if (roster.total > 0 && query.page > pageCount) {
      setQuery((current) => ({ ...current, page: pageCount }))
    }
  }, [pageCount, roster.total, query.page])

  /** Any non-page word moves the read back to the first page — the server
      answers a different question now. */
  function updateQuery(patch: Partial<RosterQuery>): void {
    setQuery((current) => ({ ...current, ...patch, page: 1 }))
  }

  /** Filter keys are this page's own spec authorship (TableFilterSpec.key);
      a blank choice means "any" and drops the word from the query. */
  function chooseFilter(key: string, value: string): void {
    updateQuery({ [key]: value || undefined } as Partial<RosterQuery>)
  }

  /** The column headers carry sorting: a first click sorts ascending, a
      second reverses; a new column starts over at ascending. It flips on the
      queued state, not the last render's — two quick clicks must still see
      the first's order. */
  function chooseSort(sortKey: string): void {
    setQuery((current) => ({
      ...current,
      sortBy: sortKey as RosterSortField,
      sortOrder: current.sortBy === sortKey && current.sortOrder === 'asc' ? 'desc' : 'asc',
      page: 1,
    }))
  }

  /** The columns that exist in the roster table narrow at their own headers:
      the key is the column's key, the value the query word it feeds. Org and
      form-status, location have no column, so they stay in the toolbar pop-up. */
  const columnFilters = {
    designation: {
      value: query.designation ?? '',
      options: withAny('Any', facets?.designations ?? null),
      onChange: (designation: string) => updateQuery({ designation: designation || undefined }),
    },
    businessUnit: {
      value: query.businessUnit ?? '',
      options: withAny('Any', facets?.businessUnits ?? null),
      onChange: (businessUnit: string) => updateQuery({ businessUnit: businessUnit || undefined }),
    },
    reportingManager: {
      value: query.reportingManager ?? '',
      options: withAny('Any', facets?.reportingManagers ?? null),
      onChange: (reportingManager: string) => updateQuery({ reportingManager: reportingManager || undefined }),
    },
    status: {
      value: query.employmentStatus ?? '',
      options: withAny('Any', facets?.employmentStatuses ?? null),
      onChange: (employmentStatus: string) => updateQuery({ employmentStatus: employmentStatus || undefined }),
    },
  }

  const filters: readonly TableFilterSpec[] = [
    {
      key: 'status',
      label: 'Form status',
      options: COMPLETION_FILTERS,
      value: query.status ?? 'all',
    },
    {
      key: 'org',
      label: 'Org',
      options: withAny('Any', facets?.orgs ?? null),
      value: query.org ?? '',
    },
    {
      key: 'location',
      label: 'Location',
      options: withAny('Any', facets?.locations ?? null),
      value: query.location ?? '',
    },
  ]

  /** The table-top chips: the query's own words with the shared vocabulary;
      the X drops its word, the bar's Clear all resets the whole query (the
      page's existing Clear semantics). */
  const filterChips = appliedFilters(query).map(({ key, label, value }) => ({
    key,
    label,
    value,
    onRemove: () => updateQuery({ [key]: undefined } as Partial<RosterQuery>),
  }))

  return (
    <AdminTemplate
      eyebrow="Admin"
      title="Users"
      lead="View and manage employee records for this review cycle. New employees added through CSV uploads will appear here."
    >
      {scopeWords.length > 0 ? (
        <p style={{ color: 'var(--ink-2)', marginTop: 0 }}>
          Showing only employees of <strong>{scopeWords.join(' · ')}</strong> — your admin access is
          scoped, and CSV uploads apply only the matching rows.
        </p>
      ) : null}
      {roster.error !== null ? (
        <p style={{ color: 'var(--red-deep)' }}>{roster.error}</p>
      ) : !roster.loaded && roster.loading ? (
        <Card captionAccent>
          <div role="status" aria-label="Loading the roster">
            <span className="sr-only">Loading the roster.</span>
            {rosterSkeletonVisible ? (
              <>
                <div className="skeleton-row" style={{ justifyContent: 'flex-end' }}>
                  <Skeleton height="27.2px" width="96px" />
                  <Skeleton height="27.2px" width="112px" />
                </div>
                <TableSkeleton
                  columns={[
                    { weight: 2.4 },
                    { weight: 1.6 },
                    { weight: 2.6 },
                    { weight: 2.2 },
                    { weight: 1.6 },
                    { weight: 2.4 },
                    { weight: 1.4 },
                  ]}
                />
                <div className="skeleton-row" style={{ justifyContent: 'center' }}>
                  <Skeleton height="9.6px" width="70.4px" />
                </div>
              </>
            ) : null}
          </div>
        </Card>
      ) : (
        <>
        <FilterChipsBar chips={filterChips} onClearAll={() => setQuery(EMPTY_QUERY)} />
        <UsersTableCard
          employees={roster.employees}
          page={query.page}
          pageCount={pageCount}
          onPage={(page) => setQuery((current) => ({ ...current, page }))}
          emptyMessage={
            activeQueryCount(query) > 0
              ? 'No employees match this search or filter. Loosen it in Search & filter.'
              : 'No employees loaded. Upload a roster CSV to get started.'
          }
          onExport={exportRoster}
          review={reviewActions}
          onSetStatus={setStatus}
          onSaveEmployee={saveEmployee}
          saveBusy={saveBusy}
          sort={{
            sortBy: query.sortBy ?? 'employeeName',
            sortOrder: query.sortOrder ?? 'asc',
            onChange: chooseSort,
          }}
          columnFilters={columnFilters}
          tableControls={
            <TableQueryControls
              search={query.search ?? ''}
              onSearchChange={(search) => updateQuery({ search: search || undefined })}
              filters={filters}
              onFilterChange={chooseFilter}
              onClear={() => setQuery(EMPTY_QUERY)}
            />
          }
        />
        </>
      )}
    </AdminTemplate>
  )
}

/** Search + every non-blank dropdown — the trigger badge's count. The
    form-status word only counts when it narrows (All is the no-filter noun). */
function activeQueryCount(query: RosterQuery): number {
  return [
    query.search,
    query.designation,
    query.location,
    query.org,
    query.businessUnit,
    query.reportingManager,
    query.employmentStatus,
  ].filter((word) => word !== undefined && word !== '').length + (
    query.status !== undefined && query.status !== 'all' ? 1 : 0
  )
}
