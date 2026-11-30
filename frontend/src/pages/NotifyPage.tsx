import { useEffect, useState } from 'react'
import { Card } from '../components/atoms/Card'
import { Button } from '../components/atoms/Button'
import { Input } from '../components/atoms/Input'
import { Pager } from '../components/molecules/Pager'
import { Modal } from '../components/molecules/Modal'
import { ReviewStatusPill } from '../components/molecules/ReviewStatusPill'
import { TableSkeleton } from '../components/molecules/TableSkeleton'
import { DataTable, type DataTableColumn } from '../components/molecules/DataTable'
import { TableQueryControls, type TableFilterSpec } from '../components/molecules/TableQueryControls'
import { SegmentedFilter } from '../components/molecules/SegmentedFilter'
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
import { rosterTotal, submittedTotal } from '../lib/reviewStatusStore'
import { truncateName } from '../lib/employeeTitles'
import { useAdminStore } from '../state/AdminContext'
import type {
  CycleSettings,
  ReviewBoardPage,
  ReviewBoardQuery,
  ReviewStatus,
  ReviewStatusWire,
  RosterFacets,
  RosterSortField,
  ScheduledReminder,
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

/** The tabs the switcher reads: the two board bucket words (server
    resolved) plus Notified — the reminder ledger's own read, no board
    query behind it. */
type NotifyTab = 'open' | 'submitted' | 'notified'

const TAB_WORDS: Record<Exclude<NotifyTab, 'notified'>, 'self_evaluation_open' | 'self_evaluation_completed'> = {
  open: 'self_evaluation_open',
  submitted: 'self_evaluation_completed',
}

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

/** The small live read beside a pending send's moment — tick is only live
    while the component stands (the Notified view); no hidden timers run. */
function ScheduledCountdown({ sendAt }: { sendAt: string }) {
  const [, tick] = useState(0)
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(id)
  }, [])
  const remaining = Math.floor((new Date(sendAt).getTime() - Date.now()) / 1000)
  if (remaining <= 0) return <span className="mono">firing…</span>
  const days = Math.floor(remaining / 86400)
  const hours = Math.floor((remaining % 86400) / 3600)
  const minutes = Math.floor((remaining % 3600) / 60)
  const seconds = remaining % 60
  const span =
    days > 0
      ? `${days}d ${hours}h`
      : hours > 0
        ? `${hours}h ${minutes}m`
        : minutes > 0
          ? `${minutes}m ${seconds}s`
          : `${seconds}s`
  return <span className="notify-countdown mono">in {span}</span>
}

/** Notify — the admin console's one nudging surface: the recipient table
    rides the board read (its rows already carry each employee's fill
    percentage), the checkboxes compose the selection, and one POST to the
    reminder endpoint does the sending — the server skips everyone who
    already submitted and reports the split back. */
export function NotifyPage() {
  const { notify } = useAdminStore()
  const [board, setBoard] = useState<ReviewBoardPage | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(true)
  const [query, setQuery] = useState<ReviewBoardQuery>({
    // The page's one job is nudging the not-yet-done: it opens on that
    // bucket, the tabs can always widen back to the roster.
    status: 'self_evaluation_open',
    page: 1,
  })
  const [facets, setFacets] = useState<RosterFacets | null>(null)
  const [settings, setSettings] = useState<CycleSettings | null>(null)
  const [selectedKeys, setSelectedKeys] = useState<ReadonlySet<string>>(new Set())
  const [sending, setSending] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [modalMode, setModalMode] = useState<'confirm' | 'schedule'>('confirm')
  const [scheduledAtInput, setScheduledAtInput] = useState<string>(defaultMomentInput)
  const [scheduling, setScheduling] = useState(false)
  const [schedules, setSchedules] = useState<ScheduledReminder[] | null>(null)
  const [notifiedOnly, setNotifiedOnly] = useState(false)
  const [notifiedEntries, setNotifiedEntries] = useState<NotifiedEntry[] | null>(null)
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

  // The strip and the Notified ledger re-read with every board refresh — a
  // scheduled send, a cancellation, or a dispatch moves both in one tick.
  useEffect(() => {
    let cancelled = false
    void fetchScheduledReminders().then((result) => {
      if (!cancelled && result.ok) setSchedules(result.reminders)
      if (!cancelled && !result.ok) setSchedules([])
    })
    void fetchNotifiedReminders().then((result) => {
      if (!cancelled && result.ok) setNotifiedEntries(result.entries)
      if (!cancelled && !result.ok) setNotifiedEntries([])
    })
    return () => {
      cancelled = true
    }
  }, [refreshTick])

  useEffect(() => {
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
  }, [JSON.stringify(query), refreshTick])

  function updateQuery(patch: Omit<Partial<ReviewBoardQuery>, 'page'>): void {
    setQuery((current) => ({ ...current, ...patch, page: 1 }))
  }

  /** Column headers carry sorting like the board's: first click ascending,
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

  const pageFilters: readonly TableFilterSpec[] = PAGE_FILTER_KEYS.map((spec) => ({
    key: spec.key,
    label: spec.label,
    options: withAny('Any', facets !== null ? facets[spec.facet] : null),
    value: query[spec.key] ?? '',
  }))

  const columns: readonly DataTableColumn<ReviewStatusWire>[] = [
    {
      key: 'name',
      header: 'Name',
      sortKey: 'employeeName',
      cell: (row) => {
        const name = row.employee.name
        return <span title={name}>{truncateName(name)}</span>
      },
    },
    { key: 'email', header: 'Email', sortKey: 'email', cell: (row) => row.employee.email },
    {
      key: 'reportingManager',
      header: 'Reporting manager',
      sortKey: 'reportingManager',
      cell: (row) => row.employee.reportingManager,
    },
    { key: 'org', header: 'Org', sortKey: 'org', cell: (row) => row.employee.org },
    {
      key: 'progress',
      header: 'Self-evaluation',
      cell: (row) => {
        if (typeof row.progressPercent !== 'number') {
          return <ReviewStatusPill status={row.status} />
        }
        // All six slots filled but the form unsubmitted = the sign-off is
        // what is left — a number would undersell the one missing step.
        return row.progressPercent >= 100 ? 'Sign-off pending' : `${row.progressPercent}%`
      },
    },
  ]

  const pageCount = board === null ? 1 : Math.max(1, Math.ceil(board.total / board.pageSize))

  /** The tab the read stands on; nothing chosen shows the whole roster. A
      second click on the lit tab clears it — Notified clears back to the
      not-submitted view the page opens on. */
  const activeTab: NotifyTab | null =
    notifiedOnly
      ? 'notified'
      : query.status === TAB_WORDS.open
        ? ('open' satisfies NotifyTab)
        : query.status === TAB_WORDS.submitted
          ? ('submitted' satisfies NotifyTab)
          : null
  const openCount =
    board === null ? null : rosterTotal(board.statusCounts) - submittedTotal(board.statusCounts)
  const submittedCount = board === null ? null : submittedTotal(board.statusCounts)

  function chooseTab(tab: NotifyTab): void {
    if (tab === 'notified') {
      // Triggered notifications, second click back to the page's default.
      if (activeTab === 'notified') setNotifiedOnly(false)
      else setNotifiedOnly(true)
      return
    }
    setNotifiedOnly(false)
    if (activeTab === tab) {
      setQuery((current) => ({ ...current, status: 'all', page: 1 }))
      return
    }
    setQuery((current) => ({ ...current, status: TAB_WORDS[tab], page: 1 }))
  }

  return (
    <AdminTemplate
      eyebrow="Admin · Users"
      title="Notify"
      lead="Send a completion reminder to the employees whose self-evaluation is still with them. Employees who already submitted are skipped automatically."
      actions={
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
      }
    >
      {schedules !== null && schedules.length > 0 ? (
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
              <SegmentedFilter<NotifyTab>
                ariaLabel="Narrow the employees by submission"
                options={[
                  {
                    value: 'open',
                    label: openCount === null ? 'Not submitted' : `Not submitted · ${openCount}`,
                  },
                  {
                    value: 'submitted',
                    label:
                      submittedCount === null ? 'Submitted' : `Submitted · ${submittedCount}`,
                  },
                  {
                    value: 'notified',
                    label:
                      notifiedEntries === null
                        ? 'Notified'
                        : `Notified · ${notifiedEntries.length}`,
                  },
                ]}
                value={activeTab}
                onChange={chooseTab}
              />
            </div>
            <TableQueryControls
              search={query.search ?? ''}
              onSearchChange={(search) => updateQuery({ search: search || undefined })}
              filters={pageFilters}
              onFilterChange={(key, value) =>
                updateQuery({ [key]: value || undefined })
              }
              onClear={() => setQuery({ status: query.status, page: 1 })}
            />
          </div>
          {notifiedOnly ? (
            notifiedEntries === null ? (
              <TableSkeleton
                columns={[{ weight: 2.4 }, { weight: 2.6 }, { weight: 2.2 }, { weight: 1.6 }, { weight: 2.4 }]}
              />
            ) : (
              <DataTable<NotifiedEntry>
                centered
                mobileScrollHint
                columns={[
                  { key: 'name', header: 'Name', cell: (entry) => (
                    <span title={entry.employee.name}>{truncateName(entry.employee.name)}</span>
                  ) },
                  { key: 'email', header: 'Email', cell: (entry) => entry.employee.email },
                  {
                    key: 'reportingManager',
                    header: 'Reporting manager',
                    cell: (entry) => entry.employee.reportingManager,
                  },
                  { key: 'org', header: 'Org', cell: (entry) => entry.employee.org },
                  {
                    key: 'notification',
                    header: 'Notification',
                    cell: (entry) =>
                      entry.state === 'scheduled' && entry.sendAt !== null ? (
                        <span>
                          {`Scheduled · ${formatMoment(entry.sendAt)}`}{' '}
                          <ScheduledCountdown sendAt={entry.sendAt} />
                        </span>
                      ) : entry.emailedAt !== null ? (
                        <span>{`Notified · ${formatMoment(entry.emailedAt)}`}</span>
                      ) : null,
                  },
                ]}
                rows={notifiedEntries}
                rowKey={(entry) =>
                  `${entry.state}-${entry.employee.employeeId}-${entry.emailedAt ?? entry.sendAt ?? ''}`
                }
                emptyMessage="Nothing has been triggered yet. Send or schedule a reminder and its trail lands here."
              />
            )
          ) : board === null || busy ? (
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
              <DataTable<ReviewStatusWire>
                /* The Submitted view is a finished ledger — a left-ledged
                   read (Name at the edge, left-aligned columns throughout)
                   beats the roster's centered rhythm where no checkboxes
                   break it up. */
                centered={activeTab !== 'submitted'}
                mobileScrollHint
                columns={columns}
                rows={board.reviews}
                rowKey={(row) => row.employee.employeeId}
                sort={{
                  sortBy: query.sortBy ?? 'employeeName',
                  sortOrder: query.sortOrder ?? 'asc',
                  onChange: chooseSort,
                }}
                /* The Submitted tab lays the checkboxes off: every row it
                   shows is already past the send, so the check column would
                   be a field of nothing. */
                selection={
                  activeTab === 'submitted'
                    ? undefined
                    : {
                        selectedKeys,
                        toggleRow,
                        toggleAll,
                        isSelectable: (row) => !PAST_SUBMISSION.includes(row.status),
                        ariaLabel: (row) => `Select ${row.employee.name}`,
                        allLabel: 'Select all listed employees',
                      }
                }
                emptyMessage="No employees match this search or filter. Empty the Search & Filter panel to see the whole roster."
              />
              <Pager
                page={query.page}
                pageCount={pageCount}
                onPage={(page) => setQuery((current) => ({ ...current, page }))}
              />
            </>
          )}
        </Card>
      )}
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
                {selectedKeys.size === 1 ? 'employee' : 'employees'} at a chosen moment — one
                prompt, sent then.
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
    </AdminTemplate>
  )
}
