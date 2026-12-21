import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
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
import { MONTHS } from '../lib/dates'
import { REVIEW_BOARD_COLUMNS } from '../components/organisms/ReviewStatusBoard'
import { NOTIFY_STATUS_FILTERS, PENDING_STATUS_FILTER } from '../lib/reviewStatusStore'
import { SelectionScopeBar } from '../components/molecules/SelectionScopeBar'
import { Select } from '../components/atoms/Select'
import { AdminTemplate } from '../components/templates/AdminTemplate'
import { useDelaySkeleton } from '../hooks/useDelaySkeleton'
import {
  cancelScheduledReminder,
  fetchCycleSettings,
  fetchEmployeeFacets,
  fetchNotifiedReminders,
  fetchReminderRecipients,
  fetchReviewBoard,
  fetchScheduledReminders,
  scheduleSelfEvalReminders,
  sendSelfEvalReminders,
} from '../lib/api'
import { useAdminStore } from '../state/AdminContext'
import {
  MAX_REMINDERS_PER_REQUEST,
  scheduleRemindersInBatches,
  sendRemindersInBatches,
} from '../lib/reminderBatches'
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
/** The roster pager's size choices; the backend caps a page at 100
    (schemas/paging.py MAX_PAGE_SIZE) and defaults to 10. */
const DEFAULT_ROWS_PER_PAGE = 10
const ROWS_PER_PAGE_OPTIONS = [10, 25, 50, 100].map((size) => ({
  value: String(size),
  label: String(size),
}))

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
    : `${MONTHS[day.getUTCMonth()]} ${day.getUTCDate()}, ${day.getUTCFullYear()}`
}

/** A scheduled moment reads in the admin's own wall clock — they chose it
    in their local time, so the label says the same words back. */
const formatMoment = (iso: string): string => {
  const moment = new Date(iso)
  if (Number.isNaN(moment.getTime())) return iso
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${MONTHS[moment.getMonth()]} ${moment.getDate()}, ${pad(moment.getHours())}:${pad(moment.getMinutes())}`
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

/** The Logs table walks notification events. The ledger read is self-
    sufficient — every event carries its employee and evaluation columns —
    so no second roster read joins against it and no roster paging cap can
    drop an event; the table's rows-per-page select offers 10/25/50/100. */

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
  /** The counts the prefix reads brought back — carried together with the
      words (the tag) they were computed for, so a chip can never wear a
      number the previous filter combination produced: the words move, the
      counts stand down until the new reads land. */
  const [chipCounts, setChipCounts] = useState<{
    tag: string
    counts: Partial<Record<string, number>>
  } | null>(null)
  const [facets, setFacets] = useState<RosterFacets | null>(null)
  const [settings, setSettings] = useState<CycleSettings | null>(null)
  const [selectedKeys, setSelectedKeys] = useState<ReadonlySet<string>>(new Set())
  /** The last "select all matching" answer: the filter words it was read
      under (the page slice left out) and the ids it returned. */
  const [matching, setMatching] = useState<{ key: string; ids: ReadonlySet<string> } | null>(null)
  const [matchingBusy, setMatchingBusy] = useState(false)
  const [sending, setSending] = useState(false)
  /** Recipients handed to the server so far in a split send (null = idle). */
  const [sendProgress, setSendProgress] = useState<{ done: number; total: number } | null>(null)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [modalMode, setModalMode] = useState<'confirm' | 'schedule'>('confirm')
  const [scheduledAtInput, setScheduledAtInput] = useState<string>(defaultMomentInput)
  const [scheduling, setScheduling] = useState(false)
  const [schedules, setSchedules] = useState<ScheduledReminder[] | null>(null)
  /** The Logs variant's ledger: one entry per triggered reminder, joined to
      the roster rows by employee id. */
  const [ledger, setLedger] = useState<readonly NotifiedEntry[] | null>(null)
  const [refreshTick, setRefreshTick] = useState(0)
  const dataReady = isLogs ? ledger !== null : board !== null
  /** The table's own source, typed per variant: the ledger needs no board,
      so the roster page's board never loads on Logs. */
  const readyBoard = isLogs ? null : board
  const skeletonVisible = useDelaySkeleton(!dataReady && error === null)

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
    // The Logs table walks the ledger, which is self-sufficient — no board
    // read joins against it, so no filter move costs a roster round trip,
    // and the wrap never spins there.
    if (isLogs) {
      setBusy(false)
      return
    }
    let cancelled = false
    setBusy(true)
    void fetchReviewBoard(query).then((result) => {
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

  /** The column headers carry sorting like the board's: first click ascending,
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

  /** Widens the selection from the page to every employee the current
      filters match who would get mail — the server answers the ids, so the
      count the admin confirms is the count a send would reach. */
  async function selectAllMatching(): Promise<void> {
    setMatchingBusy(true)
    const result = await fetchReminderRecipients(query)
    setMatchingBusy(false)
    if (!result.ok) {
      notify('error', result.detail)
      return
    }
    if (result.employeeIds.length === 0) {
      notify('error', 'No pending employees match these filters.')
      return
    }
    const ids = new Set(result.employeeIds)
    setSelectedKeys(ids)
    setMatching({ key: filterKey, ids })
  }

  function clearSelection(): void {
    setSelectedKeys(new Set())
    setMatching(null)
  }

  /** The send reads the selection in the click's turn, so paging or
      filtering after the modal opened can never slip past a stale set. A
      selection over the server's per-request ceiling goes out in batches,
      one after another; a batch that fails stops the run and leaves exactly
      the unsent recipients selected. */
  async function sendReminders(): Promise<void> {
    setConfirmOpen(false)
    const employeeIds = [...selectedKeys]
    if (employeeIds.length === 0) return
    setSending(true)
    const result = await sendRemindersInBatches(employeeIds, sendSelfEvalReminders, (done, total) =>
      setSendProgress({ done, total }),
    )
    setSending(false)
    setSendProgress(null)
    if (!result.ok) {
      if (result.sent !== null) {
        // One message, since a later toast replaces an earlier one: what went
        // out, why it stopped, and who is still waiting.
        setSelectedKeys(new Set(result.unsentIds))
        setRefreshTick((tick) => tick + 1)
        notify(
          'error',
          `Sent ${result.sent.sentCount} ${result.sent.sentCount === 1 ? 'reminder' : 'reminders'}, then the send stopped: ` +
            `${result.detail} ${result.unsentIds.length} ${result.unsentIds.length === 1 ? 'employee was' : 'employees were'} not sent to and stay selected.`,
        )
        return
      }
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
    const result = await scheduleRemindersInBatches(
      employeeIds,
      moment.toISOString(),
      scheduleSelfEvalReminders,
    )
    setScheduling(false)
    if (!result.ok) {
      if (result.reminders.length > 0) {
        setConfirmOpen(false)
        setSelectedKeys(new Set(result.unsentIds))
        setRefreshTick((tick) => tick + 1)
        notify(
          'error',
          `${result.detail} ${result.unsentIds.length} ${result.unsentIds.length === 1 ? 'employee was' : 'employees were'} not scheduled and stay selected.`,
        )
        return
      }
      notify('error', result.detail)
      return
    }
    setConfirmOpen(false)
    const [first] = result.reminders
    notify(
      'success',
      first === undefined ? 'Reminder scheduled.' : `Reminder scheduled for ${formatMoment(first.scheduledAt)}.`,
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
      options: NOTIFY_STATUS_FILTERS,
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
    options: NOTIFY_STATUS_FILTERS,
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

  /** The Logs table sorts in its own state — the header arrows walk the
      row order without a new read, so the sort never touches the query. */
  const [logSort, setLogSort] = useState<{ key: string; order: SortOrder }>({
    key: 'notification',
    order: 'desc',
  })

  /** The event rows the Logs table walks: the ledger's events — newest moment
      first — filtered by the exact Search & Filter vocabulary on their
      employee, each carrying its own evaluation columns off the event. An
      employee with several notifications owns a row per event; the table's
      default sort is the event moment, newest at the top. Built against
      whatever query the caller hands it — the table passes the full query,
      the chips pass their own prefix queries, because on Logs the ledger
      *is* the table and every count walks it in the browser. */
  const buildLogRows = useCallback(
    (source: ReviewBoardQuery): LogEventRow[] => {
      if (!isLogs || ledger === null) return []
      const term = (source.search ?? '').trim().toLowerCase()
      const rows: LogEventRow[] = []
      for (const event of ledger) {
        let matched = true
        if (term !== '') {
          const name = event.employee.name.toLowerCase()
          const designation = event.employee.designation.toLowerCase()
          if (!name.includes(term) && !designation.includes(term)) matched = false
        }
        if (matched) {
          for (const { key } of PAGE_FILTER_KEYS) {
            const word = source[key]
            if (word !== undefined && word !== '' && event.employee[key] !== word) {
              matched = false
              break
            }
          }
        }
        if (!matched) continue
        rows.push({
          employee: event.employee,
          // The lifecycle word and submission stamp ride the event itself —
          // the ledger read answers them per entry, so no event is ever
          // stranded by a roster paging cap.
          status: event.evaluationStatus,
          submittedAt: event.submittedAt,
          notificationMoment: event.state === 'sent' ? event.emailedAt : event.sendAt,
          notificationState: event.state,
          // The progress the row shows is the send's own frozen snapshot —
          // what the email quoted at that moment, never the roster's current
          // number. A pre-snapshot receipt (or a pending promise) shows bare.
          progressPercent: event.progressPercent ?? null,
        })
      }
      return rows
    },
    [isLogs, ledger],
  )

  const logRows = useMemo(() => buildLogRows(query), [buildLogRows, query])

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

  /** The Logs table's own page size — the rows-per-page select's word, the
      same 10/25/50/100 ladder the roster table offers. */
  const logPageSize = query.pageSize ?? DEFAULT_ROWS_PER_PAGE
  const logRowsOnPage = sortedLogRows.slice(
    (query.page - 1) * logPageSize,
    query.page * logPageSize,
  )

  /** The filter words alone — "select all matching" answers for these, not
      for a page or a page size. */
  const filterKey = JSON.stringify({ ...query, page: undefined, pageSize: undefined })
  const selectableOnPage =
    board === null ? [] : board.reviews.filter((row) => !PAST_SUBMISSION.includes(row.status))
  const pageFullySelected =
    selectableOnPage.length > 0 &&
    selectableOnPage.every((row) => selectedKeys.has(row.employee.employeeId))
  const allMatchingSelected =
    matching !== null &&
    matching.key === filterKey &&
    [...matching.ids].every((id) => selectedKeys.has(id))
  const pendingOnly = query.status === PENDING_STATUS_FILTER.value

  const pageCount = isLogs
    ? Math.max(1, Math.ceil(sortedLogRows.length / logPageSize))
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

  /** The tag the chip counts answer to: the filter words themselves plus the
      chips' arrival order — deliberately skipping page and sort, which the
      counts do not depend on, so paging or reordering never blanks the bar.
      Any word move changes the tag, and with it every standing count's
      claim on the chips. */
  const chipTag = JSON.stringify([
    query.status,
    query.search ?? null,
    ...PAGE_FILTER_KEYS.map((spec) => query[spec.key] ?? null),
    chipOrder,
  ])
  /** The tag the standing counts were computed for. The reads' answers only
      merge into the state while their tag is still the live one, so a word
      chosen mid-flight can never adopt another combination's number. */
  const previousChipTagRef = useRef<string | null>(null)

  /** The applied-filter chips under the Search & Filter trigger: one chip per
      word in force, reading left to right in the order the words were
      chosen. Each chip wears the cumulative count the section through it
      holds — the first chip counts the section its own filter produces, the
      second counts the first two together — so the counts walk the filtering
      as it happens. The last chip's count is the table read's own total on
      the Nudge page and the matching event rows' number on Logs. A count
      never outlives the words it answered to: while the new read is in
      flight the chips stand bare rather than wearing the old combination's
      numbers. The lifecycle word drops back to "all" (never undefined — the
      board's status word always travels). */
  const filterChips: readonly AppliedFilterChip[] = (() => {
    const liveCounts =
      chipCounts !== null && chipCounts.tag === chipTag ? chipCounts.counts : null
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
        isLogs
          ? // The ledger is the table here: every chip — the last one
            // included — counts the event rows its own prefix query
            // produces, straight off the rows the table walks.
            ledger === null
              ? undefined
              : buildLogRows(queryThrough(index)).length
          : index === ordered.length - 1
            ? // The table read's own total — held back while that read
              // loads, so no page wears the previous query's number.
              busy || board === null
                ? undefined
                : board.total
            : liveCounts?.[key],
      onRemove: () =>
        key === 'status'
          ? updateQuery({ status: 'all' })
          : updateQuery({ [key]: undefined }),
    }))
  })()

  // The prefix reads behind the earlier chips' cumulative counts — one small
  // GET per chip before the last, whose own count the table read already
  // carries. Every count stands tagged to the words it was computed for: a
  // filter move retires all standing numbers at once (the chips go bare),
  // then each read feeds its count back under the live tag — a late answer
  // to an outdated tag is refused. A board refresh under unchanged words
  // keeps its counts standing, the same tag still answering for them; that
  // also means a send's refresh blink never blanks the bar. The Logs
  // variant never runs this — its counts walk the ledger in the browser.
  useEffect(() => {
    const tag = chipTag
    const unchanged = previousChipTagRef.current === tag
    previousChipTagRef.current = tag
    if (isLogs) return
    if (board === null || filterChips.length <= 1) {
      setChipCounts(null)
      previousChipTagRef.current = tag
      return
    }
    // StrictMode's double invoke re-enters on the same tag: the first pass's
    // reads were cancelled, so only the reset is skipped — the reads re-issue.
    if (!unchanged) setChipCounts({ tag, counts: {} })
    let cancelled = false
    filterChips.slice(0, -1).forEach((chip, index) => {
      const chipKey = chip.key
      void fetchReviewBoard(queryThrough(index)).then((result) => {
        if (cancelled || !result.ok) return
        setChipCounts((current) =>
          current !== null && current.tag === tag
            ? { tag, counts: { ...current.counts, [chipKey]: result.board.total } }
            : current,
        )
      })
    })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps — the tag carries
    // the serialized query and the words' arrival order; a word's change
    // must retire every count and re-read from it on.
  }, [chipTag, board])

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
              {sending
                ? sendProgress !== null && sendProgress.total > MAX_REMINDERS_PER_REQUEST
                  ? `Sending… ${sendProgress.done} of ${sendProgress.total}`
                  : 'Sending…'
                : 'Send reminders'}
            </Button>
            {selectedKeys.size > 0 ? (
              <Button variant="ghost" onClick={clearSelection}>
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
              {/* Logs counts what its table holds — the event rows — so the
                  heading answers the same question the chips do; a roster
                  heading there would say 9 over a table showing 2. */}
              <h2 className="card__caption card__caption--accent">
                {isLogs
                  ? `Notifications · ${ledger === null ? 'loading' : logRows.length}`
                  : `Employees · ${board === null ? 'loading' : board.total}`}
              </h2>
            </div>
            {!isLogs ? (
              <Button
                variant="ghost"
                size="sm"
                aria-pressed={pendingOnly}
                onClick={() =>
                  updateQuery({ status: pendingOnly ? 'all' : PENDING_STATUS_FILTER.value })
                }
              >
                {pendingOnly ? 'Show everyone' : 'Pending only'}
              </Button>
            ) : null}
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
          {!isLogs && allMatchingSelected && matching !== null ? (
            <SelectionScopeBar
              message={`All ${matching.ids.size} pending ${matching.ids.size === 1 ? 'employee' : 'employees'} ${
                filterChips.length === 0 ? 'in the roster' : 'matching these filters'
              } are selected.`}
              actionLabel="Clear selection"
              onAction={clearSelection}
            />
          ) : !isLogs && pageFullySelected && board !== null && board.total > board.reviews.length ? (
            <SelectionScopeBar
              message={`All ${selectableOnPage.length} pending ${selectableOnPage.length === 1 ? 'employee' : 'employees'} on this page are selected.`}
              actionLabel={
                filterChips.length === 0
                  ? 'Select all pending employees in the roster'
                  : 'Select all pending employees matching these filters'
              }
              onAction={() => void selectAllMatching()}
              busy={matchingBusy}
            />
          ) : null}
          {(isLogs ? ledger === null : board === null) ? (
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
              {/* The tables' two loading states: a still-blank table stands
                  in as skeleton bands, while a fresh read over standing rows
                  keeps those rows on screen and answers with a live spinner
                  over the top — refetches never blank the board. */}
              <div
                className={
                  busy ? 'notify-table-wrap notify-table-wrap--busy' : 'notify-table-wrap'
                }
              >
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
                ) : readyBoard !== null ? (
                  <DataTable<ReviewStatusWire>
                    centered
                    mobileScrollHint
                    columns={rosterColumns}
                    headerAdornments={headerAdornments}
                    rows={readyBoard.reviews}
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
                ) : null}
                {busy ? (
                  <div
                    className="table-busy"
                    role="status"
                    aria-label={isLogs ? 'Loading notifications' : 'Loading employees'}
                  >
                    <span className="spinner spinner--teal" />
                  </div>
                ) : null}
              </div>
              <div className="notify-table-foot">
                <label className="notify-table-foot__size mono">
                  Rows per page
                  <Select
                    className="notify-table-foot__select"
                    ariaLabel="Rows per page"
                    value={String(query.pageSize ?? DEFAULT_ROWS_PER_PAGE)}
                    options={ROWS_PER_PAGE_OPTIONS}
                    onChange={(value) =>
                      setQuery((current) => ({ ...current, pageSize: Number(value), page: 1 }))
                    }
                  />
                </label>
                <Pager
                  page={query.page}
                  pageCount={pageCount}
                  onPage={(page) => setQuery((current) => ({ ...current, page }))}
                />
              </div>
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
              {allMatchingSelected && matching !== null && selectedKeys.size === matching.ids.size ? (
                <p>
                  {filterChips.length === 0
                    ? 'Everyone in the roster whose self-evaluation is still pending.'
                    : `Everyone pending who matches ${filterChips
                        .map((chip) => `${chip.label}: ${chip.value}`)
                        .join(' · ')}.`}
                </p>
              ) : null}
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
