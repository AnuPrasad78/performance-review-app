import { useCallback, useEffect, useState } from 'react'
import { Card } from '../components/atoms/Card'
import { Button } from '../components/atoms/Button'
import { Input } from '../components/atoms/Input'
import { Modal } from '../components/molecules/Modal'
import { Pager } from '../components/molecules/Pager'
import { TableSkeleton } from '../components/molecules/TableSkeleton'
import { DataTable, type DataTableColumn } from '../components/molecules/DataTable'
import { AdminTemplate } from '../components/templates/AdminTemplate'
import { useDelaySkeleton } from '../hooks/useDelaySkeleton'
import { useAdminStore } from '../state/AdminContext'
import {
  createAdminUser,
  deactivateAdminUser,
  fetchAdminUsers,
  reactivateAdminUser,
  setAdminUserAccess,
} from '../lib/api'
import { MONTHS } from '../lib/dates'
import type { AdminAccessLevel, AdminUserRecord } from '../lib/types'

/** The Admin users table's window: ten employees per page, walked in the browser —
    the merged read already carries every row (config masters can't be
    paged server-side), and the collection stays small by nature. The
    activity Logs table pages server-side at fifty. */
const PAGE_SIZE = 10

/** The ledger stamps are UTC instants; the page reads their UTC day so the
    shown date never shifts with the viewer's wall clock. */
const formatStamp = (iso: string | null): string => {
  if (iso === null) return '-'
  const day = new Date(iso)
  return Number.isNaN(day.getTime())
    ? iso
    : `${MONTHS[day.getUTCMonth()]} ${day.getUTCDate()}, ${day.getUTCFullYear()}`
}

/** The ladder in the page's words; an unknown word (a future level) falls
    back to its raw spelling, never blank. */
const ACCESS_WORDS: Record<AdminAccessLevel, string> = {
  view_only: 'View only',
  edit: 'Can edit users',
  full: 'Can edit + upload',
}

const ACCESS_OPTIONS: readonly { value: AdminAccessLevel; label: string }[] = [
  { value: 'view_only', label: 'View only' },
  { value: 'edit', label: 'Can edit users' },
  { value: 'full', label: 'Can edit + upload' },
]

/** The base column set: pure reads, so it lives at module scope — only the
    Actions column (built in the component) carries handlers. */
const baseColumns: readonly DataTableColumn<AdminUserRecord>[] = [
  {
    key: 'email',
    header: 'Email',
    cell: (row) => (
      <span>
        {row.email}
        {row.displayName !== null ? (
          <span style={{ color: 'var(--ink-3)' }}> · {row.displayName}</span>
        ) : null}
      </span>
    ),
  },
  {
    key: 'source',
    header: 'Source',
    cell: (row) => (row.source === 'config' ? 'Master · configuration' : 'Admin · managed'),
  },
  {
    key: 'access',
    header: 'Access',
    cell: (row) =>
      row.source === 'config' ? 'Master · full' : ACCESS_WORDS[row.accessLevel] ?? row.accessLevel,
  },
  {
    key: 'status',
    header: 'Status',
    cell: (row) => (row.status === 'ACTIVE' ? 'Active' : 'Inactive'),
  },
  {
    key: 'createdBy',
    header: 'Created by',
    cell: (row) => row.createdBy ?? <span className="table__blank">-</span>,
  },
  {
    key: 'createdAt',
    header: 'Created',
    cell: (row) => formatStamp(row.createdAt),
  },
  {
    key: 'deactivated',
    header: 'Deactivated',
    cell: (row) =>
      row.deactivatedBy === null ? (
        <span className="table__blank">-</span>
      ) : (
        `by ${row.deactivatedBy}`
      ),
  },
  {
    key: 'actions',
    header: 'Actions',
    cell: () => '', // replaced in tableColumns with the handler-bound cells
  },
]

/** Admin users — the master admin's management of the console's ordinary
    admins. One merged table: the env master list arrives as read-only
    configuration rows (no id, no actions — configuration is untouchable
    from the app, and their access is full by definition), the
    admin_accounts rows arrive with their status flip and their Users-
    surface access level. */
export function AdminUsersPage() {
  const { notify } = useAdminStore()
  const [admins, setAdmins] = useState<readonly AdminUserRecord[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(true)
  const [flipBusyId, setFlipBusyId] = useState<number | null>(null)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [emailInput, setEmailInput] = useState('')
  const [createLevel, setCreateLevel] = useState<AdminAccessLevel>('full')
  const [creating, setCreating] = useState(false)
  /** The change-access dialog: the row it serves and the word chosen in it. */
  const [accessForRow, setAccessForRow] = useState<AdminUserRecord | null>(null)
  const [accessChoice, setAccessChoice] = useState<AdminAccessLevel>('full')
  const [accessBusy, setAccessBusy] = useState(false)
  const [page, setPage] = useState(1)
  const skeletonVisible = useDelaySkeleton(admins === null && error === null)

  const load = useCallback(async (): Promise<void> => {
    setBusy(true)
    const result = await fetchAdminUsers()
    setBusy(false)
    if (result.ok) {
      setAdmins(result.admins)
      setError(null)
    } else {
      setError(result.detail)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const pageCount = admins === null ? 1 : Math.max(1, Math.ceil(admins.length / PAGE_SIZE))

  // The collection shrank under this page (a deactivation narrowed it not,
  // but a reload may): land on the last page the rows still fill instead of
  // showing an empty grid.
  useEffect(() => {
    if (page > pageCount) {
      setPage(pageCount)
    }
  }, [page, pageCount])

  const adminsOnPage = admins === null ? [] : admins.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)

  async function flip(row: AdminUserRecord, action: 'deactivate' | 'reactivate'): Promise<void> {
    const adminAccountId = row.adminAccountId
    if (adminAccountId === null) return
    setFlipBusyId(adminAccountId)
    const result =
      action === 'deactivate'
        ? await deactivateAdminUser(adminAccountId)
        : await reactivateAdminUser(adminAccountId)
    setFlipBusyId(null)
    if (!result.ok) {
      notify('error', result.detail)
      return
    }
    notify(
      'success',
      action === 'deactivate'
        ? `${row.email} can no longer use the review console.`
        : `${row.email} has the review console again.`,
    )
    void load()
  }

  async function create(): Promise<void> {
    const email = emailInput.trim()
    if (email === '') {
      notify('error', "Enter the new admin's email address.")
      return
    }
    setCreating(true)
    const result = await createAdminUser(email, createLevel)
    setCreating(false)
    if (!result.ok) {
      notify('error', result.detail)
      return
    }
    setDialogOpen(false)
    setEmailInput('')
    setCreateLevel('full')
    notify('success', `${result.admin.email} can use the review console now.`)
    void load()
  }

  async function changeAccess(): Promise<void> {
    const row = accessForRow
    if (row === null || row.adminAccountId === null) return
    setAccessBusy(true)
    const result = await setAdminUserAccess(row.adminAccountId, accessChoice)
    setAccessBusy(false)
    if (!result.ok) {
      notify('error', result.detail)
      return
    }
    setAccessForRow(null)
    notify(
      'success',
      `${row.email} now reads: ${ACCESS_WORDS[result.admin.accessLevel]}. The change applies at their next action.`,
    )
    void load()
  }

  /** The action column needs the flip + access handlers that own the toasts
      and reloads, so the column list is built inside the component. */
  const tableColumns: readonly DataTableColumn<AdminUserRecord>[] = baseColumns.map((column) =>
    column.key === 'actions'
      ? {
          key: 'actions',
          header: 'Actions',
          cell: (row: AdminUserRecord) => {
            if (row.adminAccountId === null) return <span className="table__blank">-</span>
            const flipButton =
              row.status === 'ACTIVE' ? (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={flipBusyId === row.adminAccountId}
                  busy={flipBusyId === row.adminAccountId}
                  onClick={() => void flip(row, 'deactivate')}
                >
                  Deactivate
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={flipBusyId === row.adminAccountId}
                  busy={flipBusyId === row.adminAccountId}
                  onClick={() => void flip(row, 'reactivate')}
                >
                  Reactivate
                </Button>
              )
            return (
              <span className="table__actions">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setAccessChoice(row.accessLevel)
                    setAccessForRow(row)
                  }}
                >
                  Access
                </Button>
                {flipButton}
              </span>
            )
          },
        }
      : column,
  )

  return (
    <AdminTemplate
      eyebrow="Admin · Administration"
      title="Admin users"
      lead="Create and manage the administrators of the review console, and decide what each may do on the Users surface. Master administrators come from configuration and cannot be changed here."
      actions={
        <Button
          variant="primary"
          onClick={() => {
            setEmailInput('')
            setCreateLevel('full')
            setDialogOpen(true)
          }}
        >
          Add admin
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
                {`Admins · ${admins === null ? 'loading' : admins.length}`}
              </h2>
            </div>
          </div>
          {admins === null ? (
            skeletonVisible ? (
              <TableSkeleton
                columns={[
                  { weight: 2.8 },
                  { weight: 2 },
                  { weight: 1.8 },
                  { weight: 1.4 },
                  { weight: 2.2 },
                  { weight: 1.8 },
                  { weight: 1.4 },
                ]}
              />
            ) : null
          ) : (
            <>
              <div className={busy ? 'notify-table-wrap notify-table-wrap--busy' : 'notify-table-wrap'}>
                <DataTable<AdminUserRecord>
                  centered
                  mobileScrollHint
                  columns={tableColumns}
                  rows={adminsOnPage}
                  rowKey={(row) => `${row.source}-${row.email}`}
                  emptyMessage="No admin accounts yet. Add the first one with Add admin."
                />
                {busy ? (
                  <div className="table-busy" role="status" aria-label="Loading admins">
                    <span className="spinner spinner--teal" />
                  </div>
                ) : null}
              </div>
              <Pager page={page} pageCount={pageCount} onPage={setPage} />
            </>
          )}
        </Card>
      )}
      <Modal open={dialogOpen} label="Add admin" onClose={() => setDialogOpen(false)}>
        <div className="modal__body">
          <p>Give an address the review console. It signs in like any other user; the role comes from this table.</p>
          <div className="notify-schedule-field">
            <label className="notify-schedule-field__label mono" htmlFor="admin-user-email">
              EMAIL ADDRESS
            </label>
            <Input
              id="admin-user-email"
              type="email"
              value={emailInput}
              onChange={(event) => setEmailInput(event.target.value)}
            />
          </div>
          <div className="notify-schedule-field">
            <label className="notify-schedule-field__label mono" htmlFor="admin-user-access">
              USERS ACCESS
            </label>
            <select
              id="admin-user-access"
              value={createLevel}
              onChange={(event) => setCreateLevel(event.target.value as AdminAccessLevel)}
              style={{ width: '100%', padding: '8px', borderRadius: 8 }}
            >
              {ACCESS_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
          <p style={{ color: 'var(--ink-3)', marginBottom: 0 }}>
            View only reads the roster; Can edit adds single-row changes; Can edit + upload also allows
            roster CSV imports.
          </p>
        </div>
        <div className="modal__actions">
          <Button variant="ghost" onClick={() => setDialogOpen(false)}>
            Cancel
          </Button>
          <Button variant="primary" disabled={creating} busy={creating} onClick={() => void create()}>
            Add admin
          </Button>
        </div>
      </Modal>
      <Modal
        open={accessForRow !== null}
        label="Change access"
        onClose={() => setAccessForRow(null)}
      >
        {accessForRow !== null ? (
          <>
            <div className="modal__body">
              <p>
                What may <strong>{accessForRow.email}</strong> do on the Users surface? The change
                applies at their next action — no re-sign-in needed.
              </p>
              <div className="notify-schedule-field">
                <label className="notify-schedule-field__label mono" htmlFor="admin-access-level">
                  USERS ACCESS
                </label>
                <select
                  id="admin-access-level"
                  value={accessChoice}
                  onChange={(event) => setAccessChoice(event.target.value as AdminAccessLevel)}
                  style={{ width: '100%', padding: '8px', borderRadius: 8 }}
                >
                  {ACCESS_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="modal__actions">
              <Button variant="ghost" onClick={() => setAccessForRow(null)}>
                Cancel
              </Button>
              <Button
                variant="primary"
                disabled={accessBusy}
                busy={accessBusy}
                onClick={() => void changeAccess()}
              >
                Update access
              </Button>
            </div>
          </>
        ) : null}
      </Modal>
    </AdminTemplate>
  )
}
