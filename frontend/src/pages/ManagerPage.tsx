import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  useLocation,
  useNavigate,
  useOutletContext,
  useSearchParams,
} from 'react-router-dom'
import iconInfoDelegation from '../assets/icon-info-delegation.svg'
import plusIcon from '../assets/plus.svg'
import { Icon } from '../components/atoms/Icon'
import { Button } from '../components/atoms/Button'
import { Card } from '../components/atoms/Card'
import { Skeleton } from '../components/atoms/Skeleton'
import { ReviewRowSkeleton } from '../components/molecules/ReviewRowSkeleton'
import { useDelaySkeleton } from '../hooks/useDelaySkeleton'
import { useAuth } from '../state/AuthContext'
import { ReporteesBoard } from '../components/organisms/ReporteesBoard'
import { DelegatedReviewsBoard } from '../components/organisms/DelegatedReviewsBoard'
import { ManagerSubmissionView } from '../components/organisms/ManagerSubmissionView'
import { ManagerOverviewHeader } from '../components/organisms/ManagerOverviewHeader'
import { useDebouncedValue } from '../hooks/useDebounce'
import { AssignCoverageModal, type CoverageDraft } from '../components/molecules/AssignCoverageModal'
import { Modal } from '../components/molecules/Modal'
import { MeetingScheduler } from '../components/organisms/MeetingScheduler'
import { MeetingList } from '../components/organisms/MeetingList'
import { useManagerReportees } from '../hooks/useManagerReportees'
import { fetchCycleSettings } from '../lib/api'
import { formatIsoDate } from '../lib/dates'
import type { ManagerWindowContext } from '../lib/managerWindow'
import type { ManagerBoardFacetKey, ManagerBoardFacets } from '../lib/managerBoardFilters'
import { uniqueValues } from '../lib/managerBoardFilters'
import { saveTableExport, EXPORT_FORMATS, type ExportFormat } from '../lib/tableExport'
import type { AppliedFilter } from '../lib/exportFilters'
import { saveReviewsZip } from '../lib/reviewDownloads'
import {
  assignCoverage,
  cancelManagerMeeting,
  createManagerMeeting,
  downloadReporteeDocument,
  endManagerCoverage,
  fetchDelegatedEvaluation,
  fetchDelegatedReviews,
  fetchManagerMeetings,
  fetchManagerReportees,
  fetchMyCoverage,
  fetchReporteeDocumentSummary,
  fetchStoredReporteeDocumentSummary,
  fetchReporteeDocuments,
  fetchReporteeEvaluation,
  fetchReporteeExportForms,
  fetchReporteeStatusCsv,
  previewReporteeDocument,
  saveDelegatedComments,
  saveManagerComments,
  sendReporteeReminder,
  submitDelegatedReview,
  submitReporteeReview,
} from '../lib/managerApi'
import { summaryErrorCopy } from '../lib/documentSummaries'
import type {
  DelegationPeerWire,
  DelegationWire,
  DelegatedReviewWire,
  EvaluationDocumentSummary,
  ManagerCommentsPartial,
  ManagerMeeting,
  ManagerMeetingCreateResult,
  ManagerMeetingDraft,
  ManagerReminderResult,
  ReviewStatus,
  ReviewStatusWire,
  SelfEvaluationWire,
  SupportingDocument,
  SupportingDocumentPreviewResult,
} from '../lib/types'

export function ManagerPage() {
  const { pathname } = useLocation()
  const section = pathname.endsWith('/meetings') ? 'meetings' : 'reviews'
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const { locked, unlockNote } = useOutletContext<ManagerWindowContext>()
  const { reportees, loaded, error, reload: reloadBoard } = useManagerReportees()

  return (
    <div className="manager-page">
      <div className="hero-page">
        <div className="hero-card brand-frame">
          <div className="hero-card__body">
            {error !== null ? (
              <p className="muted" role="alert">
                {error}
              </p>
            ) : null}
            {section === 'reviews' ? (
              <ReviewsSection
                reportees={reportees}
                loaded={loaded}
                reloadBoard={reloadBoard}
                initialOpenId={searchParams.get('employeeId')}
                onSchedule={(employeeId) =>
                  navigate(`/manager/meetings?employeeId=${encodeURIComponent(employeeId)}`)
                }
                onSendReminder={sendReporteeReminder}
                locked={locked}
                unlockNote={unlockNote}
              />
            ) : (
              <MeetingsSection
                reportees={reportees}
                prefillEmployeeId={searchParams.get('employeeId')}
                locked={locked}
                unlockNote={unlockNote}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

// Reviews tabs ----------------------------------------------------------------

const OPEN_MISSING = {
  detail: 'Open a review from the team list first.',
  code: 'review_not_open',
}

type DocumentResult =
  | { ok: true; data: SelfEvaluationWire }
  | { ok: false; detail: string; code: string }

const NO_DOCS = {
  documents: [] as readonly SupportingDocument[],
  docsLoading: false,
  docsBusy: false,
  docsError: null as string | null,
  onDownload: () => undefined,
}

const NO_SUMMARY = {
  summary: null as EvaluationDocumentSummary | null,
  summaryLoading: false,
  summaryError: null as string | null,
  consolidated: null as string | null,
  consolidatedError: null as string | null,
}

function ReviewsSection({
  reportees,
  loaded,
  reloadBoard,
  initialOpenId,
  onSchedule,
  onSendReminder,
  locked,
  unlockNote,
}: {
  reportees: ReturnType<typeof useManagerReportees>['reportees']
  loaded: boolean
  reloadBoard: () => void
  /** The review the page deep-links to (?employeeId=) — scheduling from an
      open review lands here on Back with that same review still open. */
  initialOpenId: string | null
  onSchedule: (employeeId: string) => void
  onSendReminder: (employeeId: string) => Promise<ManagerReminderResult>
  /** The manager window's locked verdict: before it begins the board reads,
      while every review action mutes under the unlock note. */
  locked: boolean
  unlockNote: string | null
}): ReactNode {
  const [tab, setTab] = useState<'team' | 'delegated'>('team')
  const { session } = useAuth()

  // The status board's "Due" line: the manager-review window's end — the
  // cycle's published calendar (the read is roster-open; only the save is
  // admin-only).
  const [dueDate, setDueDate] = useState<string | null>(null)
  useEffect(() => {
    void fetchCycleSettings().then((result) => {
      if (result.ok) setDueDate(result.settings.managerReviewEnd)
    })
  }, [])

  // The board's status filter, driven by the panel's tiles: null is the
  // whole team. The search word and the page ride the same server read —
  // the board is served paged, so every narrowing happens server-side; the
  // header's counts still read the whole team from the unpaginated hook read.
  const [statusFilter, setStatusFilter] = useState<readonly ReviewStatus[] | null>(null)
  const [query, setQuery] = useState('')
  const [facets, setFacets] = useState<ManagerBoardFacets>({ account: '', project: '', businessUnit: '', location: '' })
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(10)
  const debouncedQuery = useDebouncedValue(query, 300)
  const [boardPage, setBoardPage] = useState<{ reportees: readonly ReviewStatusWire[]; total: number }>({
    reportees: [],
    total: 0,
  })
  const [boardBusy, setBoardBusy] = useState(false)
  const [boardError, setBoardError] = useState<string | null>(null)
  /** Placeholder bands wait 180ms before showing — fast answers never flash;
      the board's own first read counts too (a filter narrowing to an empty
      first page travels the same road). */
  const boardSkeletonVisible = useDelaySkeleton(!loaded || (boardBusy && boardPage.reportees.length === 0))
  /** The team card as it loads: the caption, the search band and the row
      shells — the exact shape the real board renders once it answers. */
  const teamBoardSkeleton = (
    <Card caption="Your direct reports" captionAccent role="status">
      <span className="sr-only">Loading your team.</span>
      {boardSkeletonVisible ? (
        <>
          <Skeleton height="38.4px" />
          <div>
            {Array.from({ length: 6 }).map((_, index) => (
              <ReviewRowSkeleton key={index} />
            ))}
          </div>
        </>
      ) : null}
    </Card>
  )

  // The board read keys off the query's content, not its identity: a facet
  // select that re-sets the same word must re-fetch exactly nothing.
  useEffect(() => {
    let cancelled = false
    setBoardBusy(true)
    void fetchManagerReportees({
      statuses: statusFilter ?? undefined,
      page,
      pageSize,
      search: debouncedQuery,
      account: facets.account,
      project: facets.project,
      businessUnit: facets.businessUnit,
      location: facets.location,
    }).then((result) => {
      if (cancelled) return
      setBoardBusy(false)
      if (result.ok) {
        setBoardPage({ reportees: result.reportees, total: result.total })
        setBoardError(null)
      } else {
        setBoardError(result.detail)
      }
    })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps — the fetch keys off
    // the serialized facets; a new object with identical content re-fetches
    // exactly nothing.
  }, [statusFilter, debouncedQuery, JSON.stringify(facets), page, pageSize])

  // The page slice shrank under this page: land on the last page the server
  // still holds instead of showing an empty grid.
  const pageCount = Math.max(1, Math.ceil(boardPage.total / pageSize))
  useEffect(() => {
    if (page > pageCount) setPage(pageCount)
  }, [page, pageCount])

  // Any non-page word moves the board read back to the first page — the
  // server answers a different question now.
  function chooseStatuses(statuses: readonly ReviewStatus[] | null): void {
    setStatusFilter(statuses)
    setPage(1)
  }
  function chooseQuery(next: string): void {
    setQuery(next)
    setPage(1)
  }
  function chooseFacet(facet: ManagerBoardFacetKey, value: string): void {
    setFacets((previous) => ({ ...previous, [facet]: value }))
    setPage(1)
  }

  // The filter row's option lists read the whole team from the
  // unpaginated hook read, not the board's current page slice.
  const facetOptions = useMemo(
    () => ({
      account: uniqueValues(reportees, (employee) => employee.currentAccount),
      project: uniqueValues(reportees, (employee) => employee.project),
      businessUnit: uniqueValues(reportees, (employee) => employee.businessUnit),
      location: uniqueValues(reportees, (employee) => employee.location),
    }),
    [reportees],
  )

  // Bulk download: the selection mode and its picks, plus the two export
  // reads' shared busy/notice state. Both downloads answer the board's own
  // narrowing — the tile statuses and the search word — and, when
  // the manager has ticked rows, only those; with none ticked the whole
  // filtered set is the answer. Select All is the all-matched mode, not a
  // page of ticks: the picks are every row the composed query matches (all
  // pages), downloads ride the server's no-picks whole-set answer, and only
  // the rows ticked off are kept as explicit exclusions.
  const [selecting, setSelecting] = useState(false)
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(new Set())
  const [allSelected, setAllSelected] = useState(false)
  const [deselectedIds, setDeselectedIds] = useState<ReadonlySet<string>>(new Set())
  const [exportBusy, setExportBusy] = useState(false)
  /** Only the forms ZIP's own download — the bar's other button spins for it
      alone, while exportBusy keeps both inert during any export. */
  const [formsBusy, setFormsBusy] = useState(false)
  const [exportNotice, setExportNotice] = useState<string | null>(null)

  const exportFilters = {
    statuses: statusFilter ?? undefined,
    search: debouncedQuery,
    account: facets.account,
    project: facets.project,
    businessUnit: facets.businessUnit,
    location: facets.location,
  }

  const selectedCount = allSelected
    ? Math.max(0, boardPage.total - deselectedIds.size)
    : selectedIds.size
  const isSelected = (employeeId: string): boolean =>
    allSelected ? !deselectedIds.has(employeeId) : selectedIds.has(employeeId)

  /** The picked ids a download rides: undefined = every row the composed
      narrowing matches. In the all-matched mode the ticked-off rows are
      subtracted first — the one case that costs a whole-list read, so the
      download still answers the exact list on screen. */
  async function downloadIds(): Promise<string[] | undefined | null> {
    if (!allSelected) return selectedIds.size > 0 ? [...selectedIds] : undefined
    if (deselectedIds.size === 0) return undefined
    const result = await fetchManagerReportees({
      statuses: statusFilter ?? undefined,
      search: debouncedQuery,
      account: facets.account,
      project: facets.project,
      businessUnit: facets.businessUnit,
      location: facets.location,
    })
    if (!result.ok) {
      setExportNotice('Could not read the full selection — try again.')
      return null
    }
    return result.reportees
      .map((row) => row.employee.employeeId)
      .filter((id) => !deselectedIds.has(id))
  }

  function toggleSelect(employeeId: string): void {
    function toggled(previous: ReadonlySet<string>): ReadonlySet<string> {
      const next = new Set(previous)
      if (next.has(employeeId)) next.delete(employeeId)
      else next.add(employeeId)
      return next
    }
    if (allSelected) setDeselectedIds(toggled)
    else setSelectedIds(toggled)
  }
  function toggleAllSelect(): void {
    const everythingSelected =
      allSelected || (boardPage.total > 0 && selectedIds.size === boardPage.total)
    setAllSelected(!everythingSelected)
    setSelectedIds(new Set())
    setDeselectedIds(new Set())
  }
  function resetPicks(): void {
    setSelectedIds(new Set())
    setAllSelected(false)
    setDeselectedIds(new Set())
  }
  function exitSelection(): void {
    setSelecting(false)
    resetPicks()
    setExportNotice(null)
  }

  /** The promise settles when the ZIP is saved, so the button's own spinner
      runs for the whole download; exportBusy only holds the other button
      inert while any export runs. */
  async function downloadForms(): Promise<void> {
    setExportBusy(true)
    setFormsBusy(true)
    setExportNotice(null)
    try {
      const picked = await downloadIds()
      if (picked === null) return
      const result = await fetchReporteeExportForms({ ...exportFilters, employeeIds: picked })
      if (!result.ok) {
        setExportNotice(result.detail)
        return
      }
      if (result.reviews.length === 0) {
        setExportNotice('Only submitted forms can be downloaded.')
        return
      }
      const count = await saveReviewsZip(result.reviews, 'team-submitted-reviews.zip')
      setExportNotice(`Downloaded ${count} submitted form(s) as a ZIP.`)
    } finally {
      setExportBusy(false)
      setFormsBusy(false)
    }
  }

  /** The promise settles when the file is saved, so the export menu's own
      spinner runs for the whole download; the shared exportBusy flag only
      holds the bar's buttons inert while either export runs. */
  async function downloadEmployeeData(format: ExportFormat): Promise<void> {
    setExportBusy(true)
    setExportNotice(null)
    try {
      const picked = await downloadIds()
      if (picked === null) return
      const result = await fetchReporteeStatusCsv({ ...exportFilters, employeeIds: picked })
      if (!result.ok) {
        setExportNotice(result.detail)
        return
      }
      const filters: AppliedFilter[] = []
      const search = debouncedQuery.trim()
      if (search !== '') filters.push({ key: 'search', label: 'Search', value: search })
      if (facets.account !== '') filters.push({ key: 'currentAccount', label: 'Current account', value: facets.account })
      if (facets.project !== '') filters.push({ key: 'project', label: 'Project', value: facets.project })
      if (facets.businessUnit !== '') filters.push({ key: 'businessUnit', label: 'Business unit', value: facets.businessUnit })
      if (facets.location !== '') filters.push({ key: 'location', label: 'Location', value: facets.location })
      if (statusFilter !== null) filters.push({ key: 'status', label: 'Form status', value: statusFilter.join(', ') })
      // The key is unread on this path — only the file name and PDF heading consume it.
      if (picked !== undefined) filters.push({ key: 'status', label: 'Selected employees', value: `${picked.length}` })
      const formatWord =
        EXPORT_FORMATS.find((entry) => entry.format === format)?.shortLabel ?? format
      await saveTableExport(result.blob, format, {
        base: 'team-review-status',
        title: 'Team review status',
        filters,
      })
      setExportNotice(`Downloaded the team data as ${formatWord}.`)
    } finally {
      setExportBusy(false)
    }
  }

  // Own team: one review open at a time, plus its documents.
  const [openId, setOpenId] = useState<string | null>(initialOpenId)
  const [document, setDocument] = useState<SelfEvaluationWire | null>(null)
  const [docError, setDocError] = useState<string | null>(null)
  /** The open review's placeholder: the submission view's own shape — the
      back action, then the question cards with their response and comments
      bands — while the document read travels. */
  const reviewSkeletonVisible = useDelaySkeleton(openId !== null && document === null && docError === null)
  const openingReviewSkeleton = (
    <div className="page-stack" role="status">
      <span className="sr-only">Opening the review.</span>
      {reviewSkeletonVisible ? (
        <>
          <div className="skeleton-row">
            <Skeleton height="32px" width="104px" />
          </div>
          {Array.from({ length: 3 }).map((_, index) => (
            <div className="card card--padded" key={index}>
              <Skeleton height="11.2px" width="34%" />
              <div className="dashboard-skeleton__question">
                <Skeleton height="9.6px" width="62%" />
                <Skeleton height="96px" />
              </div>
            </div>
          ))}
        </>
      ) : null}
    </div>
  )
  const [busy, setBusy] = useState(false)
  const [documents, setDocuments] = useState<readonly SupportingDocument[]>([])
  const [docsLoading, setDocsLoading] = useState(false)
  const [docsBusy, setDocsBusy] = useState(false)
  const [docsError, setDocsError] = useState<string | null>(null)
  // The open review's on-demand AI summaries — fetched when the review
  // opens, never persisted; a different review resets them.
  const [summary, setSummary] = useState<EvaluationDocumentSummary | null>(null)
  const [summaryLoading, setSummaryLoading] = useState(false)
  const [summaryError, setSummaryError] = useState<string | null>(null)
  // The consolidated summary waits for its button — the manager asks for it,
  // one click one reduce; a different review resets it like the rest.
  const [consolidated, setConsolidated] = useState<string | null>(null)
  const [consolidatedError, setConsolidatedError] = useState<string | null>(null)

  // Coverage: this manager's grants, the peer list, the covering flows.
  const [coverage, setCoverage] = useState<readonly DelegationWire[]>([])
  const [peers, setPeers] = useState<readonly DelegationPeerWire[]>([])
  const [coverageLoaded, setCoverageLoaded] = useState(false)
  const [coverageError, setCoverageError] = useState<string | null>(null)
  const [coverageModalOpen, setCoverageModalOpen] = useState(false)
  const [coverageBusy, setCoverageBusy] = useState(false)
  const [endConfirmOpen, setEndConfirmOpen] = useState(false)
  const activeCoverage = coverage[0] ?? null

  // The covered team: reviews delegated to me + the open one of those.
  const [delegated, setDelegated] = useState<readonly DelegatedReviewWire[]>([])
  const [delegatedLoaded, setDelegatedLoaded] = useState(false)
  const [delegatedError, setDelegatedError] = useState<string | null>(null)
  const [delegatedOpenId, setDelegatedOpenId] = useState<string | null>(null)
  const [delegatedDocument, setDelegatedDocument] = useState<SelfEvaluationWire | null>(null)
  /** Placeholder bands for the covered board's first read — the same row
      shells, minus the search band and with the covered row's lone verb. */
  const delegatedSkeletonVisible = useDelaySkeleton(!delegatedLoaded)
  const delegatedBoardSkeleton = (
    <Card caption="Delegated to me" captionAccent role="status">
      <span className="sr-only">Loading covered reviews.</span>
      {delegatedSkeletonVisible ? (
        <>
          <Skeleton height="9.6px" width="55%" />
          <div>
            {Array.from({ length: 5 }).map((_, index) => (
              <ReviewRowSkeleton key={index} buttons={1} />
            ))}
          </div>
        </>
      ) : null}
    </Card>
  )

  useEffect(() => {
    void fetchMyCoverage().then((result) => {
      if (result.ok) {
        setCoverage(result.delegations)
        setPeers(result.peers)
        setCoverageError(null)
      } else {
        setCoverageError(result.detail)
      }
      setCoverageLoaded(true)
    })
  }, [])

  const loadDelegatedList = useCallback(() => {
    void fetchDelegatedReviews().then((result) => {
      if (result.ok) {
        setDelegated(result.reviews)
        setDelegatedError(null)
      } else {
        setDelegatedError(result.detail)
      }
      setDelegatedLoaded(true)
    })
  }, [])

  useEffect(() => {
    loadDelegatedList()
  }, [loadDelegatedList])

  // The covered board is served paged like the team board: the page slice
  // and its server total ride their own read, while the unpaginated list
  // above keeps the overview header's delegated counts whole.
  const [delegatedPage, setDelegatedPage] = useState(1)
  const [delegatedPageSize, setDelegatedPageSize] = useState(10)
  const [delegatedBoard, setDelegatedBoard] = useState<{
    reviews: readonly DelegatedReviewWire[]
    total: number
  }>({ reviews: [], total: 0 })
  const [delegatedBoardBusy, setDelegatedBoardBusy] = useState(false)

  const loadDelegatedBoard = useCallback(() => {
    let cancelled = false
    setDelegatedBoardBusy(true)
    void fetchDelegatedReviews({ page: delegatedPage, pageSize: delegatedPageSize }).then((result) => {
      if (cancelled) return
      setDelegatedBoardBusy(false)
      if (result.ok) {
        setDelegatedBoard({ reviews: result.reviews, total: result.total })
        setDelegatedError(null)
      } else {
        setDelegatedError(result.detail)
      }
    })
    return () => {
      cancelled = true
    }
  }, [delegatedPage, delegatedPageSize])

  useEffect(() => loadDelegatedBoard(), [loadDelegatedBoard])

  // The page slice shrank under this page: land on the last page the
  // server still holds instead of showing an empty grid.
  const delegatedPageCount = Math.max(1, Math.ceil(delegatedBoard.total / delegatedPageSize))
  useEffect(() => {
    if (delegatedPage > delegatedPageCount) setDelegatedPage(delegatedPageCount)
  }, [delegatedPage, delegatedPageCount])

  // The stored summaries probe: the card reads the stored row
  // (fingerprint-fresh) without a new generation.
  useEffect(() => {
    if (openId === null) return undefined
    let cancelled = false
    void fetchStoredReporteeDocumentSummary(openId).then((result) => {
      if (cancelled) return
      if (result.ok && result.data.documents.length > 0) {
        setSummary(result.data)
        setConsolidated(result.data.consolidatedSummary ?? null)
        setSummaryError(null)
      }
    })
    return () => {
      cancelled = true
    }
  }, [openId])

  useEffect(() => {
    if (openId === null) return undefined
    let cancelled = false
    setBusy(true)
    void fetchReporteeEvaluation(openId).then((result: DocumentResult) => {
      if (cancelled) return
      setBusy(false)
      setDocument(result.ok ? result.data : null)
      setDocError(result.ok ? null : result.detail)
    })
    return () => {
      cancelled = true
    }
  }, [openId])

  useEffect(() => {
    if (openId === null) return undefined
    let cancelled = false
    setDocsLoading(true)
    setDocsError(null)
    // The previous review's summaries never carry over — the new read starts clean.
    setSummary(null)
    setSummaryError(null)
    setConsolidated(null)
    setConsolidatedError(null)
    void fetchReporteeDocuments(openId).then((result) => {
      if (cancelled) return
      setDocsLoading(false)
      if (result.ok) {
        setDocuments(result.documents)
        setDocsError(null)
      } else {
        setDocuments([])
        setDocsError(result.detail)
      }
    })
    return () => {
      cancelled = true
    }
  }, [openId])

  useEffect(() => {
    if (delegatedOpenId === null) return undefined
    let cancelled = false
    setBusy(true)
    void fetchDelegatedEvaluation(delegatedOpenId).then((result) => {
      if (cancelled) return
      setBusy(false)
      setDelegatedDocument(result.ok ? result.data : null)
      setDocError(result.ok ? null : result.detail)
    })
    return () => {
      cancelled = true
    }
  }, [delegatedOpenId])

  const downloadDocument = useCallback(
    (doc: SupportingDocument): void => {
      if (openId === null) return
      void (async () => {
        setDocsBusy(true)
        setDocsError(null)
        const result = await downloadReporteeDocument(openId, doc.documentId)
        if (result.ok) {
          const url = URL.createObjectURL(result.blob)
          const anchor = window.document.createElement('a')
          anchor.href = url
          anchor.download = doc.fileName
          anchor.click()
          URL.revokeObjectURL(url)
        } else {
          setDocsError(result.detail)
        }
        setDocsBusy(false)
      })()
    },
    [openId],
  )

  /** The preview read: the panel owns its own busy state and reader, the
      page only answers with the reportee-gated bytes (or the failure). The
      email family previews as parsed fields; everything else rides the
      blob the browser renders itself. */
  const previewDocument = useCallback(
    async (doc: SupportingDocument): Promise<SupportingDocumentPreviewResult> => {
      if (openId === null) return { ok: false, detail: 'No review is open.', code: 'no_open_review' }
      const lower = doc.fileName.toLowerCase()
      if (lower.endsWith('.eml') || lower.endsWith('.msg')) {
        return previewReporteeDocument(openId, doc.documentId)
      }
      return downloadReporteeDocument(openId, doc.documentId)
    },
    [openId],
  )

  /** The summaries card opens with the review: once its attachments have
      loaded, one fetch produces the verdict (the stored probe above may
      already have answered — then this reuses it). A failure stays on the
      card as its mapped error instead of retrying; a different review
      resets everything. Two or more produced summaries reduce into the
      consolidated lead right here — the panel shows it first. */
  const summaryAutoFetchId = useRef<string | null>(null)
  useEffect(() => {
    if (openId === null) {
      summaryAutoFetchId.current = null
      return
    }
    if (docsLoading || documents.length === 0) return
    if (summaryAutoFetchId.current === openId) return
    summaryAutoFetchId.current = openId
    if (summary !== null || summaryLoading) return
    setSummaryLoading(true)
    setSummaryError(null)
    void fetchReporteeDocumentSummary(openId).then((result) => {
      if (result.ok) {
        setSummary(result.data)
        setSummaryError(null)
        // the stored/generating GET answers with the consolidated lead when
        // two or more documents produced summaries
        setConsolidated(result.data.consolidatedSummary ?? null)
      } else {
        setSummary(null)
        setSummaryError(summaryErrorCopy(result.detail, result.code))
      }
      setSummaryLoading(false)
    })
  }, [openId, docsLoading, documents, summary, summaryLoading])

  const refreshCoverage = useCallback((): void => {
    void fetchMyCoverage().then((result) => {
      if (result.ok) {
        setCoverage(result.delegations)
        setPeers(result.peers)
        setCoverageError(null)
      }
    })
  }, [])

  const assign = useCallback(
    (draft: CoverageDraft): void => {
      setCoverageBusy(true)
      setCoverageError(null)
      void assignCoverage(draft).then((result) => {
        setCoverageBusy(false)
        if (result.ok) {
          setCoverageModalOpen(false)
          refreshCoverage()
        } else {
          setCoverageError(result.detail)
        }
      })
    },
    [refreshCoverage],
  )

  const endCoverage = useCallback(
    (delegationId: number): void => {
      setCoverageBusy(true)
      setCoverageError(null)
      void endManagerCoverage(delegationId).then((result) => {
        setCoverageBusy(false)
        if (result.ok) {
          refreshCoverage()
        } else {
          setCoverageError(result.detail)
        }
      })
    },
    [refreshCoverage],
  )

  const save = async (patch: ManagerCommentsPartial): Promise<{ ok: true } | { ok: false; detail: string }> => {
    if (openId === null) return { ok: false, detail: OPEN_MISSING.detail }
    setBusy(true)
    const result = await saveManagerComments(openId, patch)
    setBusy(false)
    if (result.ok) {
      setDocument(result.data)
      return { ok: true }
    }
    return { ok: false, detail: result.detail }
  }

  const saveCovered = async (patch: ManagerCommentsPartial): Promise<{ ok: true } | { ok: false; detail: string }> => {
    if (delegatedOpenId === null) return { ok: false, detail: OPEN_MISSING.detail }
    setBusy(true)
    const result = await saveDelegatedComments(delegatedOpenId, patch)
    setBusy(false)
    if (result.ok) {
      setDelegatedDocument(result.data)
      return { ok: true }
    }
    return { ok: false, detail: result.detail }
  }

  const submitReview = async (): Promise<{ ok: true } | { ok: false; detail: string }> => {
    if (openId === null) return { ok: false, detail: OPEN_MISSING.detail }
    setBusy(true)
    const result = await submitReporteeReview(openId)
    setBusy(false)
    if (result.ok) {
      // A successful submit closes the review and returns the manager to the
      // team board, where the row's status word reads the completion.
      setDocument(null)
      setOpenId(null)
      reloadBoard()
      return { ok: true }
    }
    return { ok: false, detail: result.detail }
  }

  const submitCovered = async (): Promise<{ ok: true } | { ok: false; detail: string }> => {
    if (delegatedOpenId === null) return { ok: false, detail: OPEN_MISSING.detail }
    setBusy(true)
    const result = await submitDelegatedReview(delegatedOpenId)
    setBusy(false)
    if (result.ok) {
      // The covered submit closes the review and returns the delegate to the
      // covered board, where the row's status word reads the completion.
      setDelegatedDocument(null)
      setDelegatedOpenId(null)
      loadDelegatedList()
      loadDelegatedBoard()
      return { ok: true }
    }
    return { ok: false, detail: result.detail }
  }

  const coverageStrip =
    activeCoverage !== null ? (
      <div className="coverage-strip" role="status">
        <img className="coverage-strip__icon" src={iconInfoDelegation} alt="" width={36} height={36} />
        <div className="coverage-strip__body">
          <strong>You set up Delegation for your team members.</strong>
          <span>
            <strong>{activeCoverage.delegate.name}</strong> will review{' '}
            {activeCoverage.teamWide
              ? 'your whole team'
              : `${activeCoverage.coveringEmployees.length} member(s)`}{' '}
            {activeCoverage.startsOn !== null ? (
              <>
                from <strong>{formatIsoDate(activeCoverage.startsOn)}</strong>{' '}
              </>
            ) : null}
            {activeCoverage.endsOn !== null ? (
              <>
                until <strong>{formatIsoDate(activeCoverage.endsOn)}</strong>
              </>
            ) : null}
            .
          </span>
        </div>
        <div className="coverage-strip__actions">
          <Button
            size="sm"
            variant="ghost"
            disabled={locked}
            title={locked ? (unlockNote ?? undefined) : undefined}
            onClick={() => setCoverageModalOpen(true)}
          >
            Change
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="coverage-strip__end"
            busy={coverageBusy}
            disabled={locked}
            title={locked ? (unlockNote ?? undefined) : undefined}
            onClick={() => setEndConfirmOpen(true)}
          >
            End delegation
          </Button>
        </div>
      </div>
    ) : null

  const tabsRow = (
    <div className="mgr-overview__tabs">
      <div className="mgr-overview__tabs-group">
        <Button
          variant={tab === 'team' ? 'primary' : 'ghost'}
          onClick={() => setTab('team')}
        >
          <Icon name="team" size={20} />
          Team submissions
        </Button>
        <Button
          variant={tab === 'delegated' ? 'primary' : 'ghost'}
          disabled={locked}
          title={locked ? (unlockNote ?? undefined) : undefined}
          onClick={() => setTab('delegated')}
        >
          <Icon name="swap" size={20} />
          Delegated to me{delegated.length > 0 ? ` (${delegated.length})` : ''}
        </Button>
      </div>
      <Button
        variant="primary"
        disabled={locked}
        title={locked ? (unlockNote ?? undefined) : undefined}
        onClick={() => setCoverageModalOpen(true)}
      >
        <img aria-hidden="true" src={plusIcon} width={24} height={24} alt="" />
        {activeCoverage !== null && activeCoverage.coveringEmployees.length > 0
          ? `Set up delegate (${activeCoverage.coveringEmployees.length})`
          : 'Set up delegate'}
      </Button>
    </div>
  )

  /** The locked window's one visible word above the board — the same sentence
      every muted action carries as its tooltip. */
  const lockNote =
    locked && unlockNote !== null ? (
      <p className="muted" role="status">
        {unlockNote}
      </p>
    ) : null

  const tabsHeaderProps = {
    managerName: session?.name ?? null,
    reportees,
    toolbar: tabsRow,
    notice: coverageStrip ?? undefined,
    delegated,
    dueDate,
    filtersShown: tab === 'team',
    activeStatuses: statusFilter,
    onSelectStatuses: chooseStatuses,
  }

  if (tab === 'delegated') {
    if (delegatedOpenId !== null && delegatedDocument !== null) {
      // Same full-page read as the team review: the board chrome stays
      // behind with the list.
      return (
        <ManagerSubmissionView
          data={delegatedDocument}
          busy={busy}
          onBack={() => setDelegatedOpenId(null)}
          onSchedule={onSchedule}
          onSave={saveCovered}
          onSubmit={submitCovered}
          {...NO_DOCS}
          {...NO_SUMMARY}
        />
      )
    }
    return (
      <div className="page-stack">
        <ManagerOverviewHeader {...tabsHeaderProps}>
          {!delegatedLoaded ? (
            delegatedBoardSkeleton
          ) : (
            <DelegatedReviewsBoard
              reviews={delegatedBoard.reviews}
              total={delegatedBoard.total}
              page={delegatedPage}
              pageSize={delegatedPageSize}
              busy={delegatedBoardBusy}
              onPageChange={setDelegatedPage}
              onPageSizeChange={setDelegatedPageSize}
              onOpen={(employeeId, submitted) => {
                if (!submitted) return
                setDelegatedOpenId(employeeId)
              }}
            />
          )}
        </ManagerOverviewHeader>
        {delegatedOpenId !== null && delegatedDocument === null && delegatedError !== null ? (
          <p className="muted" role="alert">
            {delegatedError}
          </p>
        ) : null}
      </div>
    )
  }

  if (openId !== null && document !== null) {
    // The open review reads full-page: the status board and tabs belong to
    // the team list, and "Back to team" is the way back.
    return (
      <ManagerSubmissionView
        data={document}
        busy={busy}
        onBack={() => setOpenId(null)}
        onSchedule={onSchedule}
        onSave={save}
        onSubmit={submitReview}
        documents={documents}
        docsLoading={docsLoading}
        docsBusy={docsBusy}
        docsError={docsError}
        onDownload={downloadDocument}
        onPreview={previewDocument}
        summary={summary}
        summaryLoading={summaryLoading}
        summaryError={summaryError}
        consolidated={consolidated}
        consolidatedError={consolidatedError}
      />
    )
  }
  // The review was asked for but its document is still in flight — hold the
  // board back so a Back-navigation never flashes the team list first.
  if (openId !== null && document === null && docError === null) {
    return openingReviewSkeleton
  }
  if (!loaded) {
    return teamBoardSkeleton
  }
  return (
    <div className="page-stack">
      <ManagerOverviewHeader {...tabsHeaderProps}>
        {lockNote}
        {coverageError !== null && coverageLoaded ? (
          <p className="muted" role="status">
            {coverageError}
          </p>
        ) : null}
        {boardError !== null ? (
          <p className="muted" role="alert">
            {boardError}
          </p>
        ) : null}
        {boardBusy && boardPage.reportees.length === 0 ? (
          teamBoardSkeleton
        ) : reportees.length === 0 ? (
          <Card caption="Your direct reports" captionAccent>
            <div className="table__empty">
              No direct reports are listed under you in the employee roster. Talk to HR if
              your team is missing.
            </div>
          </Card>
        ) : (
          <ReporteesBoard
          reportees={boardPage.reportees}
          total={boardPage.total}
          page={page}
          pageSize={pageSize}
          busy={boardBusy}
          locked={locked}
          unlockNote={unlockNote}
          coverage={activeCoverage}
          search={query}
          onSearchChange={chooseQuery}
          facets={facets}
          facetOptions={facetOptions}
          onFacetChange={chooseFacet}
          onClearFacets={() => {
            chooseFacet('account', '')
            chooseFacet('project', '')
            chooseFacet('businessUnit', '')
            chooseFacet('location', '')
          }}
          onOpen={(employeeId) => setOpenId(employeeId)}
          onSchedule={onSchedule}
          onSendReminder={onSendReminder}
          onEnterSelect={
            locked
              ? undefined
              : () => {
                  setSelecting(true)
                  resetPicks()
                  setExportNotice(null)
                }
          }
          selection={
            selecting
              ? {
                  selectedCount,
                  isSelected,
                  total: boardPage.total,
                  busy: exportBusy,
                  formsBusy,
                  notice: exportNotice,
                  onToggle: toggleSelect,
                  onToggleAll: toggleAllSelect,
                  onDownloadForms: downloadForms,
                  onDownloadData: downloadEmployeeData,
                  onExit: exitSelection,
                }
              : undefined
          }
          onPageChange={setPage}
          onPageSizeChange={(size) => {
            setPageSize(size)
            setPage(1)
          }}
        />
        )}
      </ManagerOverviewHeader>
      <AssignCoverageModal
        open={coverageModalOpen}
        peers={peers}
        team={reportees.map((row) => row.employee)}
        delegations={coverage}
        busy={coverageBusy}
        error={coverageError}
        onAssign={assign}
        onEnd={endCoverage}
        onClose={() => setCoverageModalOpen(false)}
      />
      <Modal open={endConfirmOpen} label="End delegation" onClose={() => setEndConfirmOpen(false)}>
        <div className="modal__body">
          <p>Are you sure you want to end delegation?</p>
        </div>
        <div className="modal__actions modal__actions--split modal__actions--end">
          <Button variant="ghost" disabled={coverageBusy} onClick={() => setEndConfirmOpen(false)}>
            No, Cancel
          </Button>
          <Button
            variant="danger"
            busy={coverageBusy}
            onClick={() => {
              setEndConfirmOpen(false)
              if (activeCoverage !== null) endCoverage(activeCoverage.delegationId)
            }}
          >
            Yes, End delegation
          </Button>
        </div>
      </Modal>
      {openId !== null && docError !== null ? (
        <p className="muted" role="alert">
          {docError}
        </p>
      ) : null}
    </div>
  )
}

// Meetings tab ---------------------------------------------------------------

type MeetingsLoad =
  | { ok: true; meetings: readonly ManagerMeeting[] }
  | { ok: false; detail: string; code: string }

function MeetingsSection({
  reportees,
  prefillEmployeeId,
  locked,
  unlockNote,
}: {
  reportees: ReturnType<typeof useManagerReportees>['reportees']
  prefillEmployeeId: string | null
  /** The manager window's locked verdict: the Meeting surface stays closed
      until it begins — a deep link reads the note instead of the scheduler. */
  locked: boolean
  unlockNote: string | null
}): ReactNode {
  const navigate = useNavigate()
  const [meetings, setMeetings] = useState<readonly ManagerMeeting[]>([])
  const [loaded, setLoaded] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)
  // One spinner per concern: the scheduler's button and the cancel rows
  // used to share a single flag, so a create lit every Cancel at once.
  const [scheduling, setScheduling] = useState(false)
  const [cancellingId, setCancellingId] = useState<number | null>(null)

  const loadSchedule = useCallback((): void => {
    void fetchManagerMeetings().then((result: MeetingsLoad) => {
      setLoaded(true)
      if (result.ok) setMeetings(result.meetings)
    })
  }, [])

  useEffect(() => {
    loadSchedule()
  }, [loadSchedule])

  /** The create rides through to the scheduler, so the 409's conflict
      payload reaches the warning modal there; the retry with the override
      flag re-enters here and reloads the schedule on success. */
  const create = (draft: ManagerMeetingDraft): Promise<ManagerMeetingCreateResult> => {
    setScheduling(true)
    setCreateError(null)
    return createManagerMeeting(draft).then((result) => {
      setScheduling(false)
      if (result.ok) {
        loadSchedule()
      } else {
        setCreateError(result.detail)
      }
      return result
    })
  }

  const cancel = (meetingId: number): void => {
    // The clicked row spins; the rest only go quiet while a request runs.
    setCancellingId(meetingId)
    void cancelManagerMeeting(meetingId)
      .then((result) => {
        if (result.ok) loadSchedule()
        else setCreateError(result.detail)
      })
      .finally(() => setCancellingId(null))
  }

  return (
    <div className="page-stack">
      <header className="meeting-hero">
        {/* the header's Meeting shortcut opens the view on its own — the way
            back only exists for the deep link from a row's schedule action */}
        {prefillEmployeeId !== null ? (
          <Button
            variant="ghost"
            className="btn--back"
            onClick={() =>
              navigate(`/manager/reviews?employeeId=${encodeURIComponent(prefillEmployeeId)}`)
            }
          >
            ← Back
          </Button>
        ) : null}
        <h1>Meeting</h1>
      </header>
      {locked && unlockNote !== null ? (
        <div className="table__empty" role="status">
          {unlockNote}
        </div>
      ) : (
        <>
          <MeetingScheduler
            reportees={reportees}
            prefillEmployeeId={prefillEmployeeId}
            busy={scheduling}
            error={createError}
            onCreate={create}
          />
          <MeetingList
            meetings={meetings}
            loaded={loaded}
            scheduling={scheduling}
            cancellingId={cancellingId}
            onCancel={cancel}
          />
        </>
      )}
    </div>
  )
}
