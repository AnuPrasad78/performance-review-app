import { useEffect, useMemo, useState } from 'react'
import { Card } from '../components/atoms/Card'
import { Button } from '../components/atoms/Button'
import { Input } from '../components/atoms/Input'
import { Pager } from '../components/molecules/Pager'
import { Modal } from '../components/molecules/Modal'
import { TableSkeleton } from '../components/molecules/TableSkeleton'
import { DataTable, type DataTableColumn } from '../components/molecules/DataTable'
import { TableQueryControls, type TableFilterSpec } from '../components/molecules/TableQueryControls'
import { ColumnFilterMenu } from '../components/molecules/ColumnFilterMenu'
import { FilterChipsBar, type AppliedFilterChip } from '../components/molecules/FilterChipsBar'
import { appliedFilters, type AppliedFilter } from '../lib/exportFilters'
import { REVIEW_BOARD_COLUMNS } from '../components/organisms/ReviewStatusBoard'
import { COMPLETION_FILTERS } from '../lib/reviewStatusStore'
import { AdminTemplate } from '../components/templates/AdminTemplate'
import { useDelaySkeleton } from '../hooks/useDelaySkeleton'
import {
  cancelScheduledReminder,
  fetchCycleSettings,
  fetchEmployeeFacets,
  fetchNotifiedReminders,
  fetchReviewBoard,
  fetchScheduledReminders,
  scheduleSelfEvalReminders,
  sendSelfEvalReminders,
} from '../lib/api'
import { useAdminStore } from '../state/AdminContext'
import type {
  CycleSettings,
  ReviewBoardPage,
  ReviewBoardQuery,
  ReviewStatus,
  ReviewStatusWire,
  RosterFacets,
  RosterQuery,
  RosterSortField,
  ScheduledReminder,
  SortOrder,
  NotifiedEntry,
} from '../lib/types'

/** The statuses a reminder never touches — past-submission rows render as
    their pill instead of a meter, and their checkboxes suppress. Mirrors the
    backend's PAST_SUBMISSION_WORDS (lib/reviewStatusStore keeps the wire list). */
const PAST_SUBMISSION: readonly ReviewStatus[] = [
  'self_evaluation_completed',
  'in_manager_review',
  'manager_evaluation_in_progress',
  'manager_evaluation_completed',
]

/** The recipient table's dropdowns — the review status page's roster facets
    verbatim, so one search filter vocabulary covers both admin surfaces;
    the reporting-manager facet and the completion funnel ride along, since
    an admin nudges in exactly those two words. */
const PAGE_FILTER_KEYS: readonly {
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

/** The deadline's date in UTC — the server's deadline math (days left)
    counts UTC days, so any local timezone must not shift the shown day. */
const formatDate = (iso: string): string => {
  const day = new Date(iso)
  return Number.isNaN(day.getTime())
    ? iso
    : day.toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC',
      })
}

/** A scheduled moment reads in the admin's own wall clock — they chose it
    in their local time, so the label says the same words back. */
const formatMoment = (iso: string): string => {
  const moment = new Date(iso)
  return Number.isNaN(moment.getTime())
    ? iso
    : moment.toLocaleString('en-GB', {
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      })
}

/** The picker's default: tomorrow, 09:00 — a nudge placed for the next
    working morning, not a mysterious hundred-year instant. */
const defaultMomentInput = (): string => {
  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000)
  tomorrow.setHours(9, 0, 0, 0)
  const pad = (part: number): string => String(part).padStart(2, '0')
  return `${tomorrow.getFullYear()}-${pad(tomorrow.getMonth() + 1)}-${pad(
    tomorrow.getDate(),
  )}T${pad(tomorrow.getHours())}:${pad(tomorrow.getMinutes())}`
}

/** Notify — the admin console's one nudging surface: the recipient table
    rides the board read (its rows already carry each employee's fill
    percentage), the checkboxes compose the selection, and one POST to the
    reminder endpoint does the sending — the server skips everyone who
    already submitted and reports the split back. */
/** The board's column set plus the one column the nudging surface reads:
    the self-evaluation's fill percentage, standing right after the status
    pill. All six slots filled but the form unsubmitted is not a number —
    the sign-off is all that is left — while submitted rows have no fill
    left to show and stand blank. */
const PROGRESS_COLUMN: DataTableColumn<ReviewStatusWire> = {
  key: 'progress',
  header: 'Progress',
  cell: (row) => {
    if (typeof row.progressPercent !== 'number') {
      return <span className="table__blank">-</span>
    }
    return row.progressPercent >= 100 ? 'Sign-off pending' : `${row.progressPercent}%`
  },
}

const NOTIFY_COLUMNS: readonly DataTableColumn<ReviewStatusWire>[] = (() => {
  const withProgress = [...REVIEW_BOARD_COLUMNS]
  withProgress.splice(
    withProgress.findIndex((column) => column.key === 'status') + 1,
    0,
    PROGRESS_COLUMN,
  )
  return withProgress
})()

/** Every query word the chips can carry — exactly the words any one chip's
    prefix read must drop so the count reads the section the chips up to it
    produce. */
const CHIP_KEYS: readonly (keyof RosterQuery)[] = [
  'status',
  'search',
  ...PAGE_FILTER_KEYS.map((spec) => spec.key),
]

/** The Logs table walks notification events, ten per page. One of its reads
    — the roster join source — pulls the filtered roster whole in one call at
    the backend's paging cap, so no event is dropped below the fold. */
const LOGS_PAGE_SIZE = 10
const LOGS_ROSTER_READ_SIZE = 100

/** One Logs row: the roster's stored wire row for the event's employee (the
    shared board columns run on it untouched) plus the event's own kind and
    moment — sent mail wearing its emailed second, a pending promise its
    scheduled instant. */
type LogEventRow = ReviewStatusWire & {
  notificationMoment: string | null
  notificationState: 'sent' | 'scheduled'
}

/** The wire value a Logs sort key reads — the roster field behind each
    column header word, null where the row carries nothing. */
function logSortValue(row: LogEventRow, key: string): string | null {
  if (key === 'notification') return row.notificationMoment
  if (key === 'employeeName') return row.employee.name
  if (key === 'email') return row.employee.email
  if (key === 'employeeId') return row.employee.employeeId
  if (key === 'employmentStatus') return row.employee.status
  if (key === 'joiningDate') return row.employee.joiningDate
  if (key === 'submittedAt') return row.submittedAt
  const value = (row.employee as unknown as Record<string, unknown>)[key]
  return typeof value === 'string' ? value : null
}

/** Which half of the Notify surface the route serves: the Nudge page sends
    and schedules reminders, the Logs page reads the ledger of what went out
    — same roster, same filters, a Notification column instead of the send
    toolbar. */
export type NotifyVariant = 'nudge' | 'logs'

export function NotifyPage({ variant = 'nudge' }: { variant?: NotifyVariant } = {}) {
  const isLogs = variant === 'logs'
  const { notify } = useAdminStore()
  const [board, setBoard] = useState<ReviewBoardPage | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(true)
  const [query, setQuery] = useState<ReviewBoardQuery>({
    // The page opens on the whole roster; past-submission rows keep their
    // checkboxes suppressed, and the server still skips them on send.
    status: 'all',
    page: 1,
  })
  /** The applied words in the order they were chosen: the chips read left
      to right by arrival, and the cumulative counts walk that order. */
  const [chipOrder, setChipOrder] = useState<string[]>([])
  /** The counts the prefix reads brought back, by chip key — every chip but
      the last carries one. */
  const [chipCounts, setChipCounts] = useState<Partial<Record<string, number>> | null>(null)
  const [facets, setFacets] = useState<RosterFacets | null>(null)
  const [settings, setSettings] = useState<CycleSettings | null>(null)
  const [selectedKeys, setSelectedKeys] = useState<ReadonlySet<string>>(new Set())
  const [sending, setSending] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [modalMode, setModalMode] = useState<'confirm' | 'schedule'>('confirm')
  const [scheduledAtInput, setScheduledAtInput] = useState<string>(defaultMomentInput)
  const [scheduling, setScheduling] = useState(false)
  const [schedules, setSchedules] = useState<ScheduledReminder[] | null>(null)
  /** The Logs variant's ledger: one entry per triggered reminder, joined to
      the roster rows by employee id. */
  const [ledger, setLedger] = useState<readonly NotifiedEntry[] | null>(null)
  const [refreshTick, setRefreshTick] = useState(0)
  const skeletonVisible = useDelaySkeleton(board === null && error === null)

  useEffect(() => {
    let cancelled = false
    void fetchEmployeeFacets().then((result) => {
      if (!cancelled && result.ok) setFacets(result.facets)
    })
    void fetchCycleSettings().then((result) => {
      if (!cancelled && result.ok) setSettings(result.settings)
    })
    return () => {
      cancelled = true
    }
  }, [])

  // The scheduled-send strip re-reads with every board refresh — a new
  // schedule, a cancellation, or a dispatch moves it in one tick.
  useEffect(() => {
    if (isLogs) return
    let cancelled = false
    void fetchScheduledReminders().then((result) => {
      if (!cancelled && result.ok) setSchedules(result.reminders)
      if (!cancelled && !result.ok) setSchedules([])
    })
    return () => {
      cancelled = true
    }
  }, [refreshTick, isLogs])

  // The Logs variant reads the notification ledger — whom a mail went to
  // and when — and keeps it live: a quiet poll every fifteen seconds (a
  // send from the Nudge page or a fired schedule lands within one beat,
  // no reload), plus an immediate read the moment the tab returns to the
  // screen. The ledger read is small; the board and its prefix reads are
  // not polled.
  useEffect(() => {
    if (!isLogs) return
    let cancelled = false
    const pull = (): void => {
      void fetchNotifiedReminders().then((result) => {
        if (cancelled) return
        setLedger(result.ok ? result.entries : [])
      })
    }
    pull()
    const poll = window.setInterval(pull, 15_000)
    const onVisible = (): void => {
      if (document.visibilityState === 'visible') pull()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      cancelled = true
      window.clearInterval(poll)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [isLogs, refreshTick])

  useEffect(() => {
    let cancelled = false
    setBusy(true)
    // Logs reads the whole filtered roster in one board call (the backend's
    // own paging cap) — its rows are the join source for the ledger, not a
    // page slice; the roster rows the pager walks stay server paged.
    const read = isLogs
      ? { ...query, page: 1, pageSize: LOGS_ROSTER_READ_SIZE }
      : query
    void fetchReviewBoard(read).then((result) => {
      if (cancelled) return
      setBusy(false)
      if (result.ok) {
        setBoard(result.board)
        setError(null)
      } else {
        setError(result.detail)
      }
    })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps — the fetch keys
    // off the serialized query plus the refresh tick; a re-send must re-read.
  }, [JSON.stringify(query), refreshTick, isLogs])

  function updateQuery(patch: Omit<Partial<ReviewBoardQuery>, 'page'>): void {
    setQuery((current) => ({ ...current, ...patch, page: 1 }))
    // The order the words ride rides on their arrivals and departures: a
    // word joining the query queues last, one clearing drops out — and
    // "all" is the status word's clear, not an arrival.
    setChipOrder((current) => {
      let next = [...current]
      for (const [key, value] of Object.entries(patch)) {
        const active =
          value !== undefined && !(key === 'status' && (value as string) === 'all')
        if (active) {
          if (!next.includes(key)) next.push(key)
        } else {
          next = next.filter((word) => word !== key)
        }
      }
      return next
    })
  }

  /** The query the section through chip `index` answers — only the words up
      to and including that chip applied, every later word back to its
      no-filter form ("all" for the lifecycle word, blank elsewhere). */
  function queryThrough(index: number): ReviewBoardQuery {
    const kept = new Set(chipOrder.slice(0, index + 1))
    const dropped: Record<string, string | undefined> = {}
    for (const key of CHIP_KEYS) {
      if (!kept.has(key)) dropped[key] = key === 'status' ? 'all' : undefined
    }
    return { ...query, ...dropped, page: 1 }
  }

  /** Column headers carry sorting like the board's: first click ascending,
      re-click reverses, a new column starts over. */
  /** Clear empties every filter word — search, dropdowns, and the column
      funnel (back to All) — so the button lives up to its name wholesale;
      sort stays where the admin put it. */
  function clearAllFilters(): void {
    setQuery((current) => ({
      status: 'all',
      sortBy: current.sortBy,
      sortOrder: current.sortOrder,
      page: 1,
    }))
    setChipOrder([])
  }

  /** The column headers carry sorting like the board's: first click ascending,
      re-click reverses, a new column starts over. */
  function chooseSort(sortKey: string): void {
    setQuery((current) => ({
      ...current,
      sortBy: sortKey as RosterSortField,
      sortOrder: current.sortBy === sortKey && current.sortOrder === 'asc' ? 'desc' : 'asc',
      page: 1,
    }))
  }

  function toggleRow(review: ReviewStatusWire): void {
    const employeeId = review.employee.employeeId
    setSelectedKeys((current) => {
      const next = new Set(current)
      if (next.has(employeeId)) next.delete(employeeId)
      else next.add(employeeId)
      return next
    })
  }

  /** Select-all covers exactly the rows on the page slice; clearing culls
      those keys, keeping selections gathered on other pages. */
  function toggleAll(rows: readonly ReviewStatusWire[]): void {
    setSelectedKeys((current) => {
      const next = new Set(current)
      const claimed = rows.filter((row) => next.has(row.employee.employeeId))
      if (claimed.length === rows.length) {
        for (const row of rows) next.delete(row.employee.employeeId)
      } else {
        for (const row of rows) next.add(row.employee.employeeId)
      }
      return next
    })
  }

  /** The send reads the selection in the click's turn, so paging or
      filtering after the modal opened can never slip past a stale set. */
  async function sendReminders(): Promise<void> {
    setConfirmOpen(false)
    const employeeIds = [...selectedKeys]
    if (employeeIds.length === 0) return
    setSending(true)
    const result = await sendSelfEvalReminders({ employeeIds })
    setSending(false)
    if (!result.ok) {
      notify('error', result.detail)
      return
    }
    const summary = result.summary
    const skippedSubmissions = summary.skipped.filter(
      (skip) => skip.reason === 'already_submitted',
    ).length
    notify(
      'success',
      `Sent ${summary.sentCount} ${summary.sentCount === 1 ? 'reminder' : 'reminders'}.` +
        (skippedSubmissions > 0 ? ` ${skippedSubmissions} skipped (already submitted).` : ''),
    )
    if (summary.failedCount > 0) {
      notify(
        'error',
        `${summary.failedCount} ${summary.failedCount === 1 ? 'recipient' : 'recipients'} could not be emailed — the transport failed, the recipients stay selected.`,
      )
      setRefreshTick((tick) => tick + 1)
      return
    }
    setSelectedKeys(new Set())
    setRefreshTick((tick) => tick + 1)
  }

  /** The one-shot promise: the chosen wall-clock instant goes on the wire as
      an ISO moment; the cron's dispatch sends through the immediate path. */
  async function scheduleReminders(): Promise<void> {
    const employeeIds = [...selectedKeys]
    if (employeeIds.length === 0) return
    const moment = new Date(scheduledAtInput)
    if (Number.isNaN(moment.getTime())) {
      notify('error', 'Pick a date and time for the reminder.')
      return
    }
    if (moment.getTime() <= Date.now()) {
      notify('error', 'Pick a moment in the future.')
      return
    }
    setScheduling(true)
    const result = await scheduleSelfEvalReminders({
      employeeIds,
      scheduledAt: moment.toISOString(),
    })
    setScheduling(false)
    if (!result.ok) {
      notify('error', result.detail)
      return
    }
    setConfirmOpen(false)
    notify(
      'success',
      `Reminder scheduled for ${formatMoment(result.reminder.scheduledAt)}.`,
    )
    setSelectedKeys(new Set())
    setRefreshTick((tick) => tick + 1)
  }

  async function cancelSchedule(reminderId: number): Promise<void> {
    const result = await cancelScheduledReminder(reminderId)
    if (!result.ok) {
      notify('error', result.detail)
      return
    }
    notify('success', 'The scheduled reminder was cancelled.')
    setRefreshTick((tick) => tick + 1)
  }

  /** The Search & Filter panel mirrors the review status page's own — the
      lifecycle word first, then the roster facets — so both admin surfaces
      speak one filter vocabulary. `status` never ships blank: "All" is its
      no-filter word. */
  const pageFilters: readonly TableFilterSpec[] = [
    {
      key: 'status',
      label: 'Evaluation status',
      options: COMPLETION_FILTERS,
      value: query.status,
    },
    ...PAGE_FILTER_KEYS.map((spec) => ({
      key: spec.key,
      label: spec.label,
      options: withAny('Any', facets !== null ? facets[spec.facet] : null),
      value: query[spec.key] ?? '',
    })),
  ]

  /** The status column's header funnel writes the same lifecycle word the
      panel's dropdown does — two controls, one query word, never a
      disagreement. */
  const statusFilter = {
    value: query.status,
    options: COMPLETION_FILTERS,
    onChange: (status: string) => updateQuery({ status: status as ReviewBoardQuery['status'] }),
  }

  const rosterColumns: readonly DataTableColumn<ReviewStatusWire>[] = NOTIFY_COLUMNS

  const columns: readonly DataTableColumn<LogEventRow>[] = useMemo(() => {
    // The board columns' cells only read the roster wire's own fields, which
    // LogEventRow carries — the cast welds the two row shapes at the seams.
    const withLedger = [...NOTIFY_COLUMNS] as unknown as DataTableColumn<LogEventRow>[]
    // The Notification column: the event's own kind and moment — scanned
    // mail reads Emailed with the second it left, a pending promise reads
    // Scheduled with the moment it will leave — and its header opens a
    // small order menu (newest first, oldest first) instead of toggling.
    withLedger.splice(withLedger.findIndex((column) => column.key === 'progress') + 1, 0, {
      key: 'notification',
      header: 'Notification',
      sortKey: 'notification',
      sortMenu: [
        { label: 'Newest first', order: 'desc' },
        { label: 'Oldest first', order: 'asc' },
      ],
      cell: (row) => {
        if (row.notificationMoment === null) return <span className="table__blank">-</span>
        return (
          <span>
            {row.notificationState === 'sent' ? 'Emailed' : 'Scheduled'} ·{' '}
            {formatMoment(row.notificationMoment)}
          </span>
        )
      },
    })
    return withLedger
  }, [])

  const headerAdornments = {
    status: <ColumnFilterMenu label="Evaluation status" control={statusFilter} />,
  }

  // The roster join source: the Logs' single whole-roster board read keyed by
  // employee id, so each event row borrows its employee's stored status,
  // fill percentage and submission stamp.
  const statusByEmployee = useMemo(() => {
    const map = new Map<string, ReviewStatusWire>()
    if (isLogs && board !== null) {
      for (const row of board.reviews) map.set(row.employee.employeeId, row)
    }
    return map
  }, [isLogs, board])

  /** The event rows the Logs table walks: the ledger's events — newest moment
      first — filtered by the exact Search & Filter vocabulary on their
      employee, each paired with its employee's roster row. An employee with
      several notifications owns a row per event; the table's default sort is
      the event moment, newest at the top. */
  const [logSort, setLogSort] = useState<{ key: string; order: SortOrder }>({
    key: 'notification',
    order: 'desc',
  })

  const logRows = useMemo(() => {
    if (!isLogs || board === null) return []
    const term = (query.search ?? '').trim().toLowerCase()
    const rows: LogEventRow[] = []
    for (const event of ledger ?? []) {
      const known = statusByEmployee.get(event.employee.employeeId)
      if (known === undefined) continue
      let matched = true
      if (term !== '') {
        const name = event.employee.name.toLowerCase()
        const designation = event.employee.designation.toLowerCase()
        if (!name.includes(term) && !designation.includes(term)) matched = false
      }
      if (matched) {
        for (const { key } of PAGE_FILTER_KEYS) {
          const word = query[key]
          if (word !== undefined && word !== '' && event.employee[key] !== word) {
            matched = false
            break
          }
        }
      }
      if (!matched) continue
      rows.push({
        ...known,
        notificationMoment: event.state === 'sent' ? event.emailedAt : event.sendAt,
        notificationState: event.state,
        // The progress the row shows is the send's own frozen snapshot —
        // what the email quoted at that moment, never the roster's current
        // number. A pre-snapshot receipt (or a pending promise) shows bare.
        progressPercent: event.progressPercent ?? null,
      })
    }
    return rows
    // eslint-disable-next-line react-hooks/exhaustive-deps — keys off the
    // serialized query, the ledger and the roster read, so a filter change
    // recomposes the rows it matches.
  }, [isLogs, ledger, statusByEmployee, board, JSON.stringify(query)])

  const sortedLogRows = useMemo(() => {
    const dir = logSort.order === 'asc' ? 1 : -1
    return [...logRows].sort((left, right) => {
      const leftValue = logSortValue(left, logSort.key)
      const rightValue = logSortValue(right, logSort.key)
      // Rows carrying no moment sit under every sorted row, both directions.
      if (leftValue === null && rightValue === null) return 0
      if (leftValue === null) return 1
      if (rightValue === null) return -1
      if (leftValue < rightValue) return -dir
      if (leftValue > rightValue) return dir
      return 0
    })
  }, [logRows, logSort])

  function chooseLogSort(key: string): void {
    setLogSort((current) =>
      current.key === key
        ? { key, order: current.order === 'asc' ? 'desc' : 'asc' }
        : { key, order: 'asc' },
    )
  }

  const logRowsOnPage = sortedLogRows.slice(
    (query.page - 1) * LOGS_PAGE_SIZE,
    query.page * LOGS_PAGE_SIZE,
  )

  const pageCount = isLogs
    ? Math.max(1, Math.ceil(sortedLogRows.length / LOGS_PAGE_SIZE))
    : board === null
      ? 1
      : Math.max(1, Math.ceil(board.total / board.pageSize))

  // The Logs rows shrink under the page: land on the last page the rows
  // still fill instead of showing an empty grid.
  useEffect(() => {
    if (isLogs && query.page > pageCount) {
      setQuery((current) => ({ ...current, page: pageCount }))
    }
  }, [isLogs, query.page, pageCount])

  /** The applied-filter chips under the Search & Filter trigger: one chip per
      word in force, reading left to right in the order the words were
      chosen. Each chip wears the cumulative count of employees the section
      through it holds — the first chip counts the section its own filter
      alone produces, the second counts the first two together — so the
      counts walk the filtering as it happens. The last chip's count is the
      table read's own total; the earlier ones ride small extra reads (the
      effect below). The lifecycle word drops back to "all" (never undefined
      — the board's status word always travels). */
  const filterChips: readonly AppliedFilterChip[] = (() => {
    const applied = appliedFilters(query)
    const byKey = new Map<string, AppliedFilter>(applied.map((chip) => [chip.key, chip]))
    const orderedKeySet = new Set(chipOrder)
    const ordered = [
      ...chipOrder.flatMap((key) => {
        const chip = byKey.get(key)
        return chip === undefined ? [] : [chip]
      }),
      ...applied.filter((chip) => !orderedKeySet.has(chip.key)),
    ]
    return ordered.map(({ key, label, value }, index) => ({
      key,
      label,
      value,
      count:
        index === ordered.length - 1
          ? board === null
            ? undefined
            : board.total
          : chipCounts?.[key],
      onRemove: () =>
        key === 'status'
          ? updateQuery({ status: 'all' })
          : updateQuery({ [key]: undefined }),
    }))
  })()

  // The prefix reads behind the earlier chips' cumulative counts — one small
  // GET per chip before the last, whose own count the table read already
  // carries. A chip landing late reveals its count when its read returns.
  useEffect(() => {
    if (board === null || filterChips.length <= 1) {
      setChipCounts(null)
      return
    }
    let cancelled = false
    filterChips.slice(0, -1).forEach((chip, index) => {
      const chipKey = chip.key
      void fetchReviewBoard(queryThrough(index)).then((result) => {
        if (cancelled || !result.ok) return
        setChipCounts((current) => ({ ...(current ?? {}), [chipKey]: result.board.total }))
      })
    })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps — keys off the
    // serialized query, the words' arrival order and the table read; a
    // word's change must re-read every count from it on.
  }, [JSON.stringify(query), JSON.stringify(chipOrder), board])

  return (
    <AdminTemplate
      eyebrow="Admin · Users"
      title={isLogs ? 'Notify · Logs' : 'Notify'}
      lead={
        isLogs
          ? 'Every reminder the portal triggered — to whom, and at what moment it left.'
          : 'Send a completion reminder to the employees whose self-evaluation is still with them. Employees who already submitted are skipped automatically.'
      }
      actions={
        isLogs ? undefined : (
          <div className="table-toolbar">
            <span className="chip" aria-live="polite">
              {selectedKeys.size} selected
            </span>
            <Button
              variant="primary"
              disabled={selectedKeys.size === 0 || sending}
              onClick={() => setConfirmOpen(true)}
            >
              {sending ? 'Sending…' : 'Send reminders'}
            </Button>
            {selectedKeys.size > 0 ? (
              <Button variant="ghost" onClick={() => setSelectedKeys(new Set())}>
                Clear selection
              </Button>
            ) : null}
          </div>
        )
      }
    >
      {!isLogs && schedules !== null && schedules.length > 0 ? (
        <Card>
          <div className="notify-schedules" aria-label="Scheduled reminders">
            {schedules.map((schedule) => (
              <div className="notify-schedules__row" key={schedule.id}>
                <span>
                  Reminder for {schedule.employeeCount}{' '}
                  {schedule.employeeCount === 1 ? 'employee' : 'employees'} — fires{' '}
                  {formatMoment(schedule.scheduledAt)}
                </span>
                <Button size="sm" variant="ghost" onClick={() => void cancelSchedule(schedule.id)}>
                  Cancel
                </Button>
              </div>
            ))}
          </div>
        </Card>
      ) : null}
      {error !== null ? (
        <p style={{ color: 'var(--red-deep)' }}>{error}</p>
      ) : (
        <Card>
          <div className="table-head">
            <div className="table-head__lead">
              <h2 className="card__caption card__caption--accent">
                Employees · {board === null ? 'loading' : board.total}
              </h2>
            </div>
            <TableQueryControls
              search={query.search ?? ''}
              onSearchChange={(search) => updateQuery({ search: search || undefined })}
              filters={pageFilters}
              onFilterChange={(key, value) =>
                updateQuery({ [key]: value || undefined })
              }
              onClear={clearAllFilters}
            />
          </div>
          <FilterChipsBar chips={filterChips} onClearAll={clearAllFilters} />
          {board === null || busy ? (
            skeletonVisible ? (
              <TableSkeleton
                columns={[
                  { weight: 2.4 },
                  { weight: 2.6 },
                  { weight: 2.2 },
                  { weight: 1.6 },
                  { weight: 2.4 },
                ]}
              />
            ) : null
          ) : (
            <>
              {isLogs ? (
                <DataTable<LogEventRow>
                  centered
                  mobileScrollHint
                  columns={columns}
                  headerAdornments={headerAdornments}
                  rows={logRowsOnPage}
                  rowKey={(row) =>
                    `${row.notificationState}-${row.employee.employeeId}-${row.notificationMoment ?? ''}`
                  }
                  sort={{
                    sortBy: logSort.key,
                    sortOrder: logSort.order,
                    onChange: chooseLogSort,
                    onOrderChoose: (key, order) => setLogSort({ key, order }),
                  }}
                  emptyMessage={
                    sortedLogRows.length === 0
                      ? 'No notification events match this search or filter.'
                      : 'No notification events on this page.'
                  }
                />
              ) : (
                <DataTable<ReviewStatusWire>
                  centered
                  mobileScrollHint
                  columns={rosterColumns}
                  headerAdornments={headerAdornments}
                  rows={board.reviews}
                  rowKey={(row) => row.employee.employeeId}
                  sort={{
                    sortBy: query.sortBy ?? 'employeeName',
                    sortOrder: query.sortOrder ?? 'asc',
                    onChange: chooseSort,
                  }}
                  selection={{
                    selectedKeys,
                    toggleRow,
                    toggleAll,
                    isSelectable: (row) => !PAST_SUBMISSION.includes(row.status),
                    ariaLabel: (row) => `Select ${row.employee.name}`,
                    allLabel: 'Select all listed employees',
                  }}
                  emptyMessage="No employees match this search or filter. Empty the Search & Filter panel to see the whole roster."
                />
              )}
              <Pager
                page={query.page}
                pageCount={pageCount}
                onPage={(page) => setQuery((current) => ({ ...current, page }))}
              />
            </>
          )}
        </Card>
      )}
      {!isLogs ? (
      <Modal
        open={confirmOpen}
        label={modalMode === 'schedule' ? 'Schedule reminder' : 'Send reminders'}
        onClose={() => setConfirmOpen(false)}
      >
        {modalMode === 'confirm' ? (
          <>
            <div className="modal__body">
              <p>
                Send a completion reminder to {selectedKeys.size}{' '}
                {selectedKeys.size === 1 ? 'employee' : 'employees'}.
              </p>
              <p style={{ color: 'var(--ink-3)', marginBottom: 0 }}>
                Employees who already submitted are skipped automatically, and each email states
                the recipient's own progress and the deadline
                {settings !== null ? ` (${formatDate(settings.submissionDeadline)})` : ''}.
              </p>
            </div>
            <div className="modal__actions">
              <Button variant="ghost" onClick={() => setConfirmOpen(false)}>
                Cancel
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  setScheduledAtInput(defaultMomentInput)
                  setModalMode('schedule')
                }}
              >
                Schedule reminder
              </Button>
              <Button
                variant="primary"
                disabled={sending}
                busy={sending}
                onClick={() => void sendReminders()}
              >
                Send right away
              </Button>
            </div>
          </>
        ) : (
          <>
            <div className="modal__body">
              <p>
                Remind {selectedKeys.size}{' '}
                {selectedKeys.size === 1 ? 'employee' : 'employees'} at a chosen moment.
              </p>
              <div className="notify-schedule-field">
                <label className="notify-schedule-field__label mono" htmlFor="notify-schedule-at">
                  SEND AT
                </label>
                <Input
                  id="notify-schedule-at"
                  type="datetime-local"
                  value={scheduledAtInput}
                  onChange={(event) => setScheduledAtInput(event.target.value)}
                />
              </div>
              <p style={{ color: 'var(--ink-3)', marginBottom: 0 }}>
                Each email states the recipient's own progress as it stands at the send moment,
                and employees who submitted by then are skipped automatically.
              </p>
            </div>
            <div className="modal__actions">
              <Button variant="ghost" onClick={() => setModalMode('confirm')}>
                Back
              </Button>
              <Button
                variant="primary"
                disabled={scheduling}
                busy={scheduling}
                onClick={() => void scheduleReminders()}
              >
                Schedule reminder
              </Button>
            </div>
          </>
        )}
      </Modal>
      ) : null}
    </AdminTemplate>
  )
}
