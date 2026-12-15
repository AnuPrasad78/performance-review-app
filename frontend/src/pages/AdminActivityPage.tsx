import { useEffect, useState } from 'react'
import { Card } from '../components/atoms/Card'
import { Button } from '../components/atoms/Button'
import { TableSkeleton } from '../components/molecules/TableSkeleton'
import { Pager } from '../components/molecules/Pager'
import { DataTable, type DataTableColumn } from '../components/molecules/DataTable'
import { ColumnFilterMenu } from '../components/molecules/ColumnFilterMenu'
import { FilterChipsBar, type AppliedFilterChip } from '../components/molecules/FilterChipsBar'
import { AdminTemplate } from '../components/templates/AdminTemplate'
import { useDelaySkeleton } from '../hooks/useDelaySkeleton'
import { useAdminStore } from '../state/AdminContext'
import { downloadAdminActivityCsv, fetchAdminActivity } from '../lib/api'
import { MONTHS } from '../lib/dates'
import type { AdminActivityEntry } from '../lib/types'

/** The Logs table's window: ten entries per page like the employee tables'
    ten employees per page, read from the server one offset at a time (the
    ledger is the one admin surface that grows fastest, so its paging stays
    server-side). */
const PAGE_SIZE = 10

/** The When filter's windows, back-computed from "now" at fetch time. The
    funnel's '' (the unfiltered word) maps to the ledger's whole history. */
type WhenRange = 'all' | '24h' | '7d' | '30d'

const WHEN_OPTIONS: readonly { value: string; label: string }[] = [
  { value: '', label: 'All time' },
  { value: '24h', label: 'Last 24 hours' },
  { value: '7d', label: 'Last 7 days' },
  { value: '30d', label: 'Last 30 days' },
]

const WHEN_LABELS: Record<WhenRange, string> = {
  all: 'All time',
  '24h': 'Last 24 hours',
  '7d': 'Last 7 days',
  '30d': 'Last 30 days',
}

const RANGE_MILLIS: Record<Exclude<WhenRange, 'all'>, number> = {
  '24h': 24 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000,
  '30d': 30 * 24 * 60 * 60 * 1000,
}

function sinceFor(range: WhenRange): string | null {
  if (range === 'all') return null
  return new Date(Date.now() - RANGE_MILLIS[range]).toISOString()
}

/** The ledger's event vocabulary in the page's own words. An unknown action
    (a future event type this build predates) falls back to its raw word —
    never blank. */
const ACTION_WORDS: Record<string, string> = {
  roster_csv_analyzed: 'Roster CSV analyzed',
  roster_import_applied: 'Roster import applied',
  admin_created: 'Admin created',
  admin_deactivated: 'Admin deactivated',
  admin_reactivated: 'Admin reactivated',
  admin_access_updated: 'Admin access updated',
  admin_scope_updated: 'Business unit scope updated',
  cycle_settings_updated: 'Cycle settings updated',
  nudge_sent: 'Nudge sent',
  reminder_scheduled: 'Reminder scheduled',
  reminder_cancelled: 'Reminder cancelled',
  user_edited: 'User edited',
}

const ACCESS_LEVEL_WORDS: Record<string, string> = {
  view_only: 'View only',
  edit: 'Can edit users',
  full: 'Can edit + upload',
}

/** The roster patch's wire keys in the page's words (the user_edited
    row's field list); unknown keys fall back to their raw spelling. */
/** Any patch field key in the page's words: spaces before capitals,
    first letter capped — employeeId reads Employee Id,
    deliveryHeadEmail reads Delivery Head Email, no map to maintain. */
function fieldLabel(field: string): string {
  const spaced = field.replace(/([A-Z])/g, ' $1')
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

/** The event's own facts in one readable line; each action shapes its own
    detail dict, so the summary reads whichever keys it carries. The admin
    events name their target — who was created, deactivated, reactivated,
    or moved along the ladder, and at what word. */
function detailSummary(action: string, detail: Record<string, unknown> | null): string {
  void action
  if (detail === null) return ''
  const parts: string[] = []
  if (typeof detail.email === 'string' && detail.email !== '') parts.push(detail.email)
  if (typeof detail.employeeId === 'string' && detail.employeeId !== '')
    parts.push(detail.employeeId)
  if (typeof detail.displayName === 'string' && detail.displayName !== '')
    parts.push(detail.displayName)
  if (typeof detail.accessLevel === 'string' && detail.accessLevel !== '')
    parts.push(ACCESS_LEVEL_WORDS[detail.accessLevel] ?? detail.accessLevel)
  const scopeWords: string[] = []
  for (const [key, label] of [
    ['businessUnit', 'business unit'],
    ['businessPartner', 'business partner'],
    ['deliveryHead', 'delivery head'],
  ] as const) {
    const word = detail[key]
    if (typeof word === 'string' && word !== '') scopeWords.push(`${label} ${word}`)
  }
  if (scopeWords.length > 0) parts.push(scopeWords.join(' · '))
  else if (['businessUnit', 'businessPartner', 'deliveryHead'].some((key) => key in detail))
    parts.push('all employee data')
  if (detail.changes !== null && typeof detail.changes === 'object') {
    const fields = Object.keys(detail.changes)
    if (fields.length > 0)
      parts.push(fields.map((field) => fieldLabel(field)).join(', '))
  }
  if (typeof detail.filename === 'string' && detail.filename !== '') parts.push(detail.filename)
  if (typeof detail.imported === 'number') parts.push(`${detail.imported} rows parsed`)
  if (typeof detail.inserted === 'number') parts.push(`${detail.inserted} new`)
  if (typeof detail.updated === 'number') parts.push(`${detail.updated} updated`)
  if (typeof detail.reviewYear === 'number') parts.push(`cycle ${detail.reviewYear}`)
  if (typeof detail.sent === 'number') parts.push(`${detail.sent} sent`)
  if (typeof detail.failed === 'number') parts.push(`${detail.failed} failed`)
  if (typeof detail.skipped === 'number') parts.push(`${detail.skipped} skipped`)
  if (typeof detail.count === 'number') parts.push(`${detail.count} employees`)
  if (detail.csvContentOmittedOverCap === true) parts.push('file too large to store')
  return parts.join(' · ')
}

/** A stamp in the master admin's own wall clock — "when did this happen"
    reads in the time of the person asking. */
const formatWhen = (iso: string | null): string => {
  if (iso === null) return '-'
  const moment = new Date(iso)
  if (Number.isNaN(moment.getTime())) return iso
  const pad = (part: number): string => String(part).padStart(2, '0')
  return `${MONTHS[moment.getMonth()]} ${moment.getDate()}, ${pad(moment.getHours())}:${pad(
    moment.getMinutes(),
  )}`
}

/** Logs — the master admin's ledger of console actions: what the admins did
    (uploads, applies, saves, nudges, admin changes), who did it, when
    (the When column's funnel narrows to a recent window, and the applied
    window shows as a chip at the table top), and a download of the exact
    file behind every recorded CSV upload. */
export function AdminActivityPage() {
  const { notify } = useAdminStore()
  const [page, setPage] = useState(1)
  const [when, setWhen] = useState<WhenRange>('all')
  const [entries, setEntries] = useState<readonly AdminActivityEntry[] | null>(null)
  const [total, setTotal] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(true)
  const [refreshTick, setRefreshTick] = useState(0)
  const skeletonVisible = useDelaySkeleton(entries === null && error === null)
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE))

  useEffect(() => {
    let cancelled = false
    setBusy(true)
    void fetchAdminActivity({
      limit: PAGE_SIZE,
      offset: (page - 1) * PAGE_SIZE,
      since: sinceFor(when),
    }).then((result) => {
      if (cancelled) return
      setBusy(false)
      if (result.ok) {
        setEntries(result.entries)
        setTotal(result.total)
        setError(null)
      } else {
        setError(result.detail)
      }
    })
    return () => {
      cancelled = true
    }
  }, [page, when, refreshTick])

  /** The funnel's word arrives as the wire's unfiltered '' or a window key;
      the page's own state keeps 'all' for the no-filter case. A different
      window is a different question: back to page one. */
  function chooseWhen(value: string): void {
    setWhen(value === '' ? 'all' : (value as WhenRange))
    setPage(1)
  }

  async function download(row: AdminActivityEntry): Promise<void> {
    const result = await downloadAdminActivityCsv(row.logId)
    if (!result.ok) {
      notify('error', result.detail)
      return
    }
    const url = URL.createObjectURL(result.blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = row.csvFilename ?? 'upload.csv'
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    URL.revokeObjectURL(url)
  }

  const columns: readonly DataTableColumn<AdminActivityEntry>[] = [
    {
      key: 'when',
      header: 'When',
      cell: (row) => formatWhen(row.createdAt),
    },
    { key: 'who', header: 'Who', cell: (row) => row.actorEmail },
    {
      key: 'role',
      header: 'Role',
      cell: (row) => (row.actorRole === 'master_admin' ? 'Master admin' : 'Admin'),
    },
    {
      key: 'action',
      header: 'Action',
      cell: (row) => ACTION_WORDS[row.action] ?? row.action,
    },
    {
      key: 'details',
      header: 'Details',
      cell: (row) => {
        const summary = detailSummary(row.action, row.detail)
        if (summary === '') return <span className="table__blank">-</span>
        // Long audits cap the visible line — the full text rides the
        // title attribute — so one row can't stretch the whole table.
        return (
          <span title={summary}>
            {summary.length > 48 ? `${summary.slice(0, 45)}…` : summary}
          </span>
        )
      },
    },
    {
      key: 'csv',
      header: 'CSV',
      cell: (row) =>
        row.csvAvailable ? (
          <Button size="sm" variant="ghost" onClick={() => void download(row)}>
            Download
          </Button>
        ) : (
          <span className="table__blank">-</span>
        ),
    },
  ]

  const headerAdornments = {
    when: (
      <ColumnFilterMenu
        label="When"
        control={{
          value: when === 'all' ? '' : when,
          options: WHEN_OPTIONS,
          onChange: chooseWhen,
        }}
      />
    ),
  }

  /** The applied window as the table-top chip: the one word in force, with
      the server-filtered total as its count (the read's own number — this
      table pages on the server, so the chip and the caption agree). */
  const filterChips: readonly AppliedFilterChip[] =
    when === 'all'
      ? []
      : [
          {
            key: 'when',
            label: 'When',
            value: WHEN_LABELS[when],
            count: busy || entries === null ? undefined : total,
            onRemove: () => chooseWhen(''),
          },
        ]

  return (
    <AdminTemplate
      eyebrow="Admin · Administration"
      title="Logs"
      lead="Every action the console's admins performed — roster uploads, cycle saves, nudges, admin changes — and the exact file behind each recorded upload."
      actions={
        <Button variant="ghost" onClick={() => setRefreshTick((tick) => tick + 1)}>
          Refresh
        </Button>
      }
    >
      {error !== null ? (
        <p style={{ color: 'var(--red-deep)' }}>{error}</p>
      ) : (
        <Card>
          <div className="table-head">
            <div className="table-head__lead">
              <h2 className="card__caption card__caption--accent">
                {`Actions · ${entries === null ? 'loading' : total}`}
              </h2>
            </div>
          </div>
          <FilterChipsBar chips={filterChips} onClearAll={() => chooseWhen('')} />
          {entries === null ? (
            skeletonVisible ? (
              <TableSkeleton
                columns={[
                  { weight: 2.2 },
                  { weight: 2.6 },
                  { weight: 1.4 },
                  { weight: 2.2 },
                  { weight: 2.6 },
                  { weight: 1.4 },
                ]}
              />
            ) : null
          ) : (
            <>
              <div className={busy ? 'notify-table-wrap notify-table-wrap--busy' : 'notify-table-wrap'}>
                <DataTable<AdminActivityEntry>
                  centered
                  mobileScrollHint
                  columns={columns}
                  headerAdornments={headerAdornments}
                  rows={entries}
                  rowKey={(row) => String(row.logId)}
                  emptyMessage="No console actions in this window. Widen the When filter to see more."
                />
                {busy ? (
                  <div className="table-busy" role="status" aria-label="Loading the activity ledger">
                    <span className="spinner spinner--teal" />
                  </div>
                ) : null}
              </div>
              <Pager page={page} pageCount={pageCount} onPage={setPage} />
            </>
          )}
        </Card>
      )}
    </AdminTemplate>
  )
}
