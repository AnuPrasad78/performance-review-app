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
  fetchEmployeeFacets,
  reactivateAdminUser,
  setAdminUserAccess,
  setAdminUserScope,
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

/** The review-document download permission's dropdown (pr_0030): whether
    the admin may download employees' evaluation forms — the review status
    page's "Download submitted reviews" bulk ZIP and the profile card's
    per-employee PDF. Same shape as the access ladder's dropdown. */
const DOWNLOAD_OPTIONS: readonly { value: string; label: string }[] = [
  { value: 'yes', label: 'Can download reviews' },
  { value: 'no', label: 'Cannot download reviews' },
]

const DOWNLOAD_WORDS: Record<string, string> = {
  yes: 'Can download reviews',
  no: 'Cannot download reviews',
}

/** The scope dropdowns' no-constraint option (pr_0024): each of the three
    dimensions reads "All …" when left open, and the option lists come from
    the roster's own facets — the vocabulary a scope can narrow to is the
    roster's, discovered at runtime, never a hard-coded one. */
const ALL_BUSINESS_UNITS = 'All business units'
const ALL_BUSINESS_PARTNERS = 'All business partners'
const ALL_DELIVERY_HEADS = 'All delivery heads'

/** One scope column's cell: the assigned word, or All when that dimension
    carries no constraint. */
const scopeCellWord = (word: string | null): string => (word === null ? 'All' : word)

/** The scope in a sentence, for the create/change toasts: the set
    dimensions joined, or the unscoped phrase when none is set. */
const scopePhrase = (row: AdminUserRecord): string => {
  const words: string[] = []
  if (row.businessUnit !== null) words.push(`business unit ${row.businessUnit}`)
  if (row.businessPartner !== null) words.push(`business partner ${row.businessPartner}`)
  if (row.deliveryHead !== null) words.push(`delivery head ${row.deliveryHead}`)
  return words.length === 0 ? 'All business units' : words.join(' · ')
}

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
    key: 'businessUnit',
    header: 'Business unit',
    cell: (row) => scopeCellWord(row.businessUnit),
  },
  {
    key: 'businessPartner',
    header: 'Business partner',
    cell: (row) => scopeCellWord(row.businessPartner),
  },
  {
    key: 'deliveryHead',
    header: 'Delivery head',
    cell: (row) => scopeCellWord(row.deliveryHead),
  },
  {
    key: 'canDownloadReviews',
    header: 'Review downloads',
    cell: (row) =>
      row.source === 'config' ? 'Allowed' : DOWNLOAD_WORDS[row.canDownloadReviews ? 'yes' : 'no'],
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
    admin_accounts rows arrive with their status flip, their Users-surface
    access level, and their data scope (pr_0023/pr_0024): the business
    unit, business partner and delivery head the admin's console narrows
    to, AND-composed, or All on every dimension they leave open. */
export function AdminUsersPage() {
  const { notify } = useAdminStore()
  const [admins, setAdmins] = useState<readonly AdminUserRecord[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(true)
  const [flipBusyId, setFlipBusyId] = useState<number | null>(null)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [emailInput, setEmailInput] = useState('')
  const [createLevel, setCreateLevel] = useState<AdminAccessLevel>('full')
  /** The create dialog's download-permission choice (pr_0030): 'yes' =
      may download employees' evaluation forms, the create-time default. */
  const [createDownload, setCreateDownload] = useState('yes')
  /** The create dialog's scope choices: '' = no constraint on that
      dimension. The option lists come from the roster's own facets. */
  const [businessUnits, setBusinessUnits] = useState<string[]>([])
  const [businessPartners, setBusinessPartners] = useState<string[]>([])
  const [deliveryHeads, setDeliveryHeads] = useState<string[]>([])
  const [createBusinessUnit, setCreateBusinessUnit] = useState('')
  const [createBusinessPartner, setCreateBusinessPartner] = useState('')
  const [createDeliveryHead, setCreateDeliveryHead] = useState('')
  const [creating, setCreating] = useState(false)
  /** The change-access dialog: the row it serves and the word chosen in it. */
  const [accessForRow, setAccessForRow] = useState<AdminUserRecord | null>(null)
  const [accessChoice, setAccessChoice] = useState<AdminAccessLevel>('full')
  /** The same dialog's download-permission choice (pr_0030): the dialog
      submits both words, one request records both decisions. */
  const [accessDownloadChoice, setAccessDownloadChoice] = useState('yes')
  const [accessBusy, setAccessBusy] = useState(false)
  /** The change-scope dialog: the row it serves and the three words chosen
      in it — the dialog submits the whole scope, the full-replace rule. */
  const [scopeForRow, setScopeForRow] = useState<AdminUserRecord | null>(null)
  const [scopeUnitChoice, setScopeUnitChoice] = useState('')
  const [scopePartnerChoice, setScopePartnerChoice] = useState('')
  const [scopeHeadChoice, setScopeHeadChoice] = useState('')
  const [scopeBusy, setScopeBusy] = useState(false)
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

  // The scope dropdowns' vocabulary: the roster's own values, fetched once
  // on mount (a scoped admin may exist before their first matching roster
  // row arrives — the backend accepts any word, so a missing list never
  // blocks creation).
  useEffect(() => {
    let cancelled = false
    void fetchEmployeeFacets().then((result) => {
      if (!cancelled && result.ok) {
        setBusinessUnits(result.facets.businessUnits)
        setBusinessPartners(result.facets.businessPartners)
        setDeliveryHeads(result.facets.deliveryHeads)
      }
    })
    return () => {
      cancelled = true
    }
  }, [])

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
    const result = await createAdminUser(
      email,
      createLevel,
      createBusinessUnit === '' ? undefined : createBusinessUnit,
      createBusinessPartner === '' ? undefined : createBusinessPartner,
      createDeliveryHead === '' ? undefined : createDeliveryHead,
      createDownload === 'yes',
    )
    setCreating(false)
    if (!result.ok) {
      notify('error', result.detail)
      return
    }
    setDialogOpen(false)
    setEmailInput('')
    setCreateLevel('full')
    setCreateDownload('yes')
    setCreateBusinessUnit('')
    setCreateBusinessPartner('')
    setCreateDeliveryHead('')
    notify(
      'success',
      `${result.admin.email} can use the review console now, on ${scopePhrase(result.admin)}.`,
    )
    void load()
  }

  async function changeAccess(): Promise<void> {
    const row = accessForRow
    if (row === null || row.adminAccountId === null) return
    setAccessBusy(true)
    const result = await setAdminUserAccess(
      row.adminAccountId,
      accessChoice,
      accessDownloadChoice === 'yes',
    )
    setAccessBusy(false)
    if (!result.ok) {
      notify('error', result.detail)
      return
    }
    setAccessForRow(null)
    notify(
      'success',
      `${row.email} now reads: ${ACCESS_WORDS[result.admin.accessLevel]} · ${
        DOWNLOAD_WORDS[result.admin.canDownloadReviews ? 'yes' : 'no']
      }. The change applies at their next action.`,
    )
    void load()
  }

  async function changeScope(): Promise<void> {
    const row = scopeForRow
    if (row === null || row.adminAccountId === null) return
    setScopeBusy(true)
    const result = await setAdminUserScope(row.adminAccountId, {
      businessUnit: scopeUnitChoice === '' ? null : scopeUnitChoice,
      businessPartner: scopePartnerChoice === '' ? null : scopePartnerChoice,
      deliveryHead: scopeHeadChoice === '' ? null : scopeHeadChoice,
    })
    setScopeBusy(false)
    if (!result.ok) {
      notify('error', result.detail)
      return
    }
    setScopeForRow(null)
    notify(
      'success',
      `${row.email} now works on ${scopePhrase(result.admin)}. The change applies at their next action.`,
    )
    void load()
  }

  /** The action column needs the flip + access + scope handlers that own the
      toasts and reloads, so the column list is built inside the component. */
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
                    setAccessDownloadChoice(row.canDownloadReviews ? 'yes' : 'no')
                    setAccessForRow(row)
                  }}
                >
                  Access
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setScopeUnitChoice(row.businessUnit ?? '')
                    setScopePartnerChoice(row.businessPartner ?? '')
                    setScopeHeadChoice(row.deliveryHead ?? '')
                    setScopeForRow(row)
                  }}
                >
                  Scope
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
      lead="Create and manage the administrators of the review console, and decide what each may do on the Users surface — and which business unit, business partner and delivery head's employees they see. Master administrators come from configuration and cannot be changed here."
      actions={
        <Button
          variant="primary"
          onClick={() => {
            setEmailInput('')
            setCreateLevel('full')
            setCreateDownload('yes')
            setCreateBusinessUnit('')
            setCreateBusinessPartner('')
            setCreateDeliveryHead('')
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
                  { weight: 1.4 },
                  { weight: 1.4 },
                  { weight: 1.6 },
                  { weight: 1.6 },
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
          <div className="notify-schedule-field">
            <label className="notify-schedule-field__label mono" htmlFor="admin-user-download">
              REVIEW DOWNLOADS
            </label>
            <select
              id="admin-user-download"
              value={createDownload}
              onChange={(event) => setCreateDownload(event.target.value)}
              style={{ width: '100%', padding: '8px', borderRadius: 8 }}
            >
              {DOWNLOAD_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
          <div className="notify-schedule-field">
            <label className="notify-schedule-field__label mono" htmlFor="admin-user-business-unit">
              BUSINESS UNIT
            </label>
            <select
              id="admin-user-business-unit"
              value={createBusinessUnit}
              onChange={(event) => setCreateBusinessUnit(event.target.value)}
              style={{ width: '100%', padding: '8px', borderRadius: 8 }}
            >
              <option value="">{ALL_BUSINESS_UNITS}</option>
              {businessUnits.map((unit) => (
                <option key={unit} value={unit}>
                  {unit}
                </option>
              ))}
            </select>
          </div>
          <div className="notify-schedule-field">
            <label className="notify-schedule-field__label mono" htmlFor="admin-user-business-partner">
              BUSINESS PARTNER
            </label>
            <select
              id="admin-user-business-partner"
              value={createBusinessPartner}
              onChange={(event) => setCreateBusinessPartner(event.target.value)}
              style={{ width: '100%', padding: '8px', borderRadius: 8 }}
            >
              <option value="">{ALL_BUSINESS_PARTNERS}</option>
              {businessPartners.map((partner) => (
                <option key={partner} value={partner}>
                  {partner}
                </option>
              ))}
            </select>
          </div>
          <div className="notify-schedule-field">
            <label className="notify-schedule-field__label mono" htmlFor="admin-user-delivery-head">
              DELIVERY HEAD
            </label>
            <select
              id="admin-user-delivery-head"
              value={createDeliveryHead}
              onChange={(event) => setCreateDeliveryHead(event.target.value)}
              style={{ width: '100%', padding: '8px', borderRadius: 8 }}
            >
              <option value="">{ALL_DELIVERY_HEADS}</option>
              {deliveryHeads.map((head) => (
                <option key={head} value={head}>
                  {head}
                </option>
              ))}
            </select>
          </div>
          <p style={{ color: 'var(--ink-3)', marginBottom: 0 }}>
            View only reads the roster; Can edit adds single-row changes; Can edit + upload also allows
            roster CSV imports. Can download reviews lets this admin download employees' evaluation
            forms — the review status page's Download submitted reviews and the profile card's PDF.
            Every dimension left on "All" sees that whole axis; each one you pick
            narrows everything this admin sees — and what their uploads may change — to the employees
            matching every picked dimension together.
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
                What may <strong>{accessForRow.email}</strong> do on the Users surface, and may they
                download employees' evaluation forms? The change applies at their next action — no
                re-sign-in needed.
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
              <div className="notify-schedule-field">
                <label className="notify-schedule-field__label mono" htmlFor="admin-access-download">
                  REVIEW DOWNLOADS
                </label>
                <select
                  id="admin-access-download"
                  value={accessDownloadChoice}
                  onChange={(event) => setAccessDownloadChoice(event.target.value)}
                  style={{ width: '100%', padding: '8px', borderRadius: 8 }}
                >
                  {DOWNLOAD_OPTIONS.map((option) => (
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
      <Modal
        open={scopeForRow !== null}
        label="Change scope"
        onClose={() => setScopeForRow(null)}
      >
        {scopeForRow !== null ? (
          <>
            <div className="modal__body">
              <p>
                Which employees can <strong>{scopeForRow.email}</strong> work on? Each dimension left
                on "All" sees that whole axis; every one you pick narrows every employee view — the
                roster, the review board, exports, nudges — to the employees matching every picked
                dimension together. The dialog submits the whole scope, so a dimension you clear here
                is cleared, not left as it was. The change applies at their next action.
              </p>
              <div className="notify-schedule-field">
                <label className="notify-schedule-field__label mono" htmlFor="admin-scope-unit">
                  BUSINESS UNIT
                </label>
                <select
                  id="admin-scope-unit"
                  value={scopeUnitChoice}
                  onChange={(event) => setScopeUnitChoice(event.target.value)}
                  style={{ width: '100%', padding: '8px', borderRadius: 8 }}
                >
                  <option value="">{ALL_BUSINESS_UNITS}</option>
                  {businessUnits.map((unit) => (
                    <option key={unit} value={unit}>
                      {unit}
                    </option>
                  ))}
                </select>
              </div>
              <div className="notify-schedule-field">
                <label className="notify-schedule-field__label mono" htmlFor="admin-scope-partner">
                  BUSINESS PARTNER
                </label>
                <select
                  id="admin-scope-partner"
                  value={scopePartnerChoice}
                  onChange={(event) => setScopePartnerChoice(event.target.value)}
                  style={{ width: '100%', padding: '8px', borderRadius: 8 }}
                >
                  <option value="">{ALL_BUSINESS_PARTNERS}</option>
                  {businessPartners.map((partner) => (
                    <option key={partner} value={partner}>
                      {partner}
                    </option>
                  ))}
                </select>
              </div>
              <div className="notify-schedule-field">
                <label className="notify-schedule-field__label mono" htmlFor="admin-scope-head">
                  DELIVERY HEAD
                </label>
                <select
                  id="admin-scope-head"
                  value={scopeHeadChoice}
                  onChange={(event) => setScopeHeadChoice(event.target.value)}
                  style={{ width: '100%', padding: '8px', borderRadius: 8 }}
                >
                  <option value="">{ALL_DELIVERY_HEADS}</option>
                  {deliveryHeads.map((head) => (
                    <option key={head} value={head}>
                      {head}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="modal__actions">
              <Button variant="ghost" onClick={() => setScopeForRow(null)}>
                Cancel
              </Button>
              <Button
                variant="primary"
                disabled={scopeBusy}
                busy={scopeBusy}
                onClick={() => void changeScope()}
              >
                Update scope
              </Button>
            </div>
          </>
        ) : null}
      </Modal>
    </AdminTemplate>
  )
}
