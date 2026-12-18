import { useEffect, useState } from 'react'
import { Button } from '../atoms/Button'
import { Modal } from '../molecules/Modal'
import type { DelegationPeerWire, DelegationWire, Employee } from '../../lib/types'

export interface CoverageDraft {
  delegateId: string
  employeeIds: string[] | null
  startsOn: string | null
  endsOn: string | null
}

export interface AssignCoverageModalProps {
  open: boolean
  /** The roster's reporting managers, delivery heads and delivery managers,
      minus the caller — the delegate list. */
  peers: readonly DelegationPeerWire[]
  /** The caller's own direct reports — the pick-employees scope. */
  team: readonly Employee[]
  /** Every ACTIVE grant — the Active delegations tab lists them all. */
  delegations: readonly DelegationWire[]
  busy: boolean
  error: string | null
  onAssign: (draft: CoverageDraft) => void
  /** End the active grant — the Active delegations tab's Remove. */
  onEnd: (delegationId: number) => void
  onClose: () => void
}

type SetupTab = 'setup' | 'active'

const STEPS: readonly { n: number; label: string }[] = [
  { n: 1, label: 'Delegate' },
  { n: 2, label: 'Details' },
  { n: 3, label: 'Confirm' },
]

/** The coverage hand-over, the reference's three-step surface: a Delegate
    step (search the directory), a Details step (whole team or named rows,
    with the window), a Confirm step — beside an Active delegations tab that
    lists the live grant with Transfer and Remove. Assigning supersedes the
    previous configuration server-side, so Change and first assign ride the
    same call; the delegate's and the manager's business partner's notices
    send from the assign flow itself. */
export function AssignCoverageModal({
  open,
  peers,
  team,
  delegations,
  busy,
  error,
  onAssign,
  onEnd,
  onClose,
}: AssignCoverageModalProps) {
  const [tab, setTab] = useState<SetupTab>('setup')
  const [step, setStep] = useState<1 | 2 | 3>(1)
  const [delegateId, setDelegateId] = useState('')
  const [scopeAll, setScopeAll] = useState(true)
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set())
  const [employeeSearch, setEmployeeSearch] = useState('')
  const [delegateSearch, setDelegateSearch] = useState('')
  const [transferring, setTransferring] = useState(false)
  /** The grant a Transfer was pressed on — the wizard seeds from it. */
  const [seed, setSeed] = useState<DelegationWire | null>(null)
  /** The grant whose record list is open — clicking a card toggles it. */
  const [expandedId, setExpandedId] = useState<number | null>(null)

  // Reopening the modal starts the wizard fresh.
  useEffect(() => {
    if (!open) return
    setTab('setup')
    setStep(1)
    setDelegateId('')
    setScopeAll(true)
    setPicked(new Set())
    setEmployeeSearch('')
    setTransferring(false)
    setSeed(null)
    setExpandedId(null)
  }, [open])

  const delegateName =
    peers.find((one) => one.employee.employeeId === delegateId)?.employee.name ?? ''
  const covered = scopeAll ? team.length : picked.size
  const delegateMatches = peers.filter(
    (one) =>
      one.employee.name.toLowerCase().includes(delegateSearch.trim().toLowerCase()) ||
      one.employee.email.toLowerCase().includes(delegateSearch.trim().toLowerCase()),
  )
  const readyStep1 = delegateId !== ''
  const readyStep2 = covered > 0
  const readyStep3 = delegateId !== '' && covered > 0
  const visibleTeam = team.filter((member) =>
    member.name.toLowerCase().includes(employeeSearch.trim().toLowerCase()),
  )
  const currentlyWithByEmployee = new Map<string, string>()
  for (const grant of delegations) {
    const covered = grant.teamWide
      ? team.map((member) => member.employeeId)
      : grant.coveringEmployees.map((one) => one.employeeId)
    for (const one of covered) {
      if (!currentlyWithByEmployee.has(one)) {
        currentlyWithByEmployee.set(one, grant.delegate.name)
      }
    }
  }
  const currentlyCoveredIds = new Set(currentlyWithByEmployee.keys())
  // the transfer's already-covered rows lead the list, the rest follow
  visibleTeam.sort((a, b) => {
    const rank = (one: (typeof team)[number]) =>
      currentlyCoveredIds.has(one.employeeId) ? 0 : 1
    return rank(a) - rank(b)
  })

  const seedTransfer = (grant: DelegationWire): void => {
    setSeed(grant)
    setTransferring(true)
    setDelegateId('')
    setScopeAll(grant.teamWide)
    setPicked(new Set(grant.coveringEmployees.map((one) => one.employeeId)))
    setStep(1)
    setTab('setup')
  }

  return (
    <Modal open={open} label="Assign delegate" onClose={onClose}>
      <div style={{ padding: '19.2px', minHeight: 0, overflow: 'auto' }}>
        <div className="deleg-tabs">
          <button
            type="button"
            className={`deleg-tabs__chip${tab === 'setup' ? ' deleg-tabs__chip--on' : ''}`}
            onClick={() => setTab('setup')}
          >
            Set up delegation
          </button>
          <button
            type="button"
            className={`deleg-tabs__chip${tab === 'active' ? ' deleg-tabs__chip--on' : ''}`}
            onClick={() => setTab('active')}
          >
            Active delegations
          </button>
          <Button variant="ghost" size="sm" onClick={onClose} aria-label="Close">
            ×
          </Button>
        </div>

        {tab === 'setup' ? (
          <>
            <div className="deleg-steps">
              {STEPS.map((entry, index) => (
                <div key={entry.n} className="deleg-steps__item">
                  <span
                    className={`deleg-steps__dot${step >= entry.n ? ' deleg-steps__dot--on' : ''}`}
                  >
                    {step > entry.n ? '✓' : entry.n}
                  </span>
                  <span
                    className={`deleg-steps__label${step >= entry.n ? ' deleg-steps__label--on' : ''}`}
                  >
                    {entry.label}
                  </span>
                  {index < STEPS.length - 1 ? <span className="deleg-steps__line" /> : null}
                </div>
              ))}
            </div>

            {step === 1 ? (
              <>
                <p className="muted deleg-lead">
                  Assign your manager reviews to another manager or leader or a
                  delegate login while you're away.
                </p>
                <div className="field">
                  <span className="field__label">
                    Delegate <span className="req">*</span>
                  </span>
                  <div className="deleg-peer-search">
                    <input
                      type="text"
                      value={delegateSearch}
                      placeholder="Search by name or work email"
                      aria-label="Search delegates"
                      onChange={(event) => setDelegateSearch(event.target.value)}
                    />
                    <button
                      type="button"
                      aria-label="Search delegates"
                      onClick={(event) => {
                        event.currentTarget.blur()
                      }}
                    >
                      <svg
                        width="15"
                        height="15"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth={2.2}
                        strokeLinecap="round"
                        aria-hidden="true"
                      >
                        <circle cx="11" cy="11" r="7" />
                        <path d="m21 21-4.5-4.5" />
                      </svg>
                    </button>
                  </div>
                  <div className="deleg-peer-list">
                    {delegateMatches.map((one) => (
                      <button
                        key={one.employee.employeeId}
                        type="button"
                        className={`deleg-peer${delegateId === one.employee.employeeId ? ' deleg-peer--selected' : ''}`}
                        onClick={() => setDelegateId(one.employee.employeeId)}
                      >
                        <span className="deleg-peer__radio" aria-hidden="true" />
                        <span className="deleg-peer__who">
                          <span className="deleg-peer__name">{one.employee.name}</span>
                          <span className="deleg-peer__email">{one.employee.email}</span>
                        </span>
                        <span className="deleg-peer__roles">{one.roles.join(', ')}</span>
                      </button>
                    ))}
                    {delegateMatches.length === 0 ? (
                      <div className="deleg-peer-empty">No matching delegate found.</div>
                    ) : null}
                  </div>
                  {peers.length === 0 ? (
                    <p className="muted" style={{ fontSize: 12 }}>
                      No delegates are available in the directory yet.
                    </p>
                  ) : null}
                </div>
                {transferring && seed !== null ? (
                  <p className="muted" style={{ fontSize: 12, marginTop: 14 }}>
                    Transfer{' '}
                    {(seed.teamWide ? team.length : seed.coveringEmployees.length)} record
                    {(seed.teamWide ? team.length : seed.coveringEmployees.length) === 1
                      ? ''
                      : 's'}{' '}
                    from {seed.delegate.name} to a new delegate. Assigning supersedes the
                    current configuration.
                  </p>
                ) : null}
                {error !== null ? (
                  <p className="field__error" role="alert">
                    {error}
                  </p>
                ) : null}
                <div className="form-actions" style={{ paddingTop: 12 }}>
                  <Button variant="ghost" onClick={onClose}>
                    Cancel
                  </Button>
                  <Button
                    variant="primary"
                    disabled={!readyStep1}
                    onClick={() => setStep(2)}
                  >
                    Next
                  </Button>
                </div>
              </>
            ) : null}

            {step === 2 ? (
              <>
                {delegateName !== '' ? (
                  <div className="deleg-banner">
                    <span className="deleg-banner__av" aria-hidden="true">
                      {delegateName.charAt(0)}
                    </span>
                    <span className="deleg-banner__who">
                      <span className="deleg-banner__name">
                        Delegating to {delegateName}
                      </span>
                      <span className="deleg-banner__email">
                        {peers.find((one) => one.employee.employeeId === delegateId)?.employee.email}
                      </span>
                    </span>
                  </div>
                ) : null}
                <p className="deleg-lead" style={{ fontWeight: 600 }}>
                  Select employees to delegate
                </p>
                <div className="deleg-emp-search">
                  <input
                    type="text"
                    value={employeeSearch}
                    placeholder="Search employees…"
                    aria-label="Search employees"
                    onChange={(event) => setEmployeeSearch(event.target.value)}
                  />
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={2}
                    strokeLinecap="round"
                    aria-hidden="true"
                    className="deleg-emp-search__magnifier"
                  >
                    <circle cx="11" cy="11" r="7" />
                    <path d="m21 21-4.5-4.5" />
                  </svg>
                </div>
                <div className="deleg-select-row">
                  <button
                    type="button"
                    className="deleg-select-row__link"
                    onClick={() => setPicked(new Set())}
                  >
                    Clear selection
                  </button>
                </div>
                <div className="deleg-rows">
                  {visibleTeam.map((member) => (
                    <label
                      key={member.employeeId}
                      className="deleg-row"
                      style={{ display: 'flex', gap: 8, alignItems: 'center' }}
                    >
                      <input
                        type="checkbox"
                        checked={picked.has(member.employeeId)}
                        onChange={(event) => {
                          const next = new Set(picked)
                          if (event.target.checked) {
                            next.add(member.employeeId)
                          } else {
                            next.delete(member.employeeId)
                          }
                          setPicked(next)
                          setScopeAll(false)
                        }}
                      />
                      <span className="deleg-emp-who">
                        <span className="deleg-emp-name">{member.name}</span>
                        <span className="deleg-emp-meta">
                          {member.employeeId} · {member.designation}
                        </span>
                        {currentlyWithByEmployee.has(member.employeeId) ? (
                          <span className="deleg-emp-meta">
                            Currently delegated to {currentlyWithByEmployee.get(member.employeeId)}
                          </span>
                        ) : null}
                      </span>
                    </label>
                  ))}
                  {visibleTeam.length === 0 ? (
                    <p className="muted" style={{ fontSize: 12 }}>
                      No employees match the search.
                    </p>
                  ) : null}
                </div>
                <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
                  <Button
                    size="sm"
                    variant={scopeAll ? 'primary' : 'ghost'}
                    onClick={() => {
                      setScopeAll(true)
                      setPicked(new Set(team.map((one) => one.employeeId)))
                    }}
                  >
                    Whole team
                  </Button>
                  <Button
                    size="sm"
                    variant={scopeAll ? 'ghost' : 'primary'}
                    onClick={() => setScopeAll(false)}
                  >
                    Pick employees
                  </Button>
                </div>
                {error !== null ? (
                  <p className="field__error" role="alert">
                    {error}
                  </p>
                ) : null}
                <div className="form-actions" style={{ paddingTop: 12 }}>
                  <Button variant="ghost" onClick={() => setStep(1)}>
                    Back
                  </Button>
                  <Button
                    variant="primary"
                    disabled={!readyStep2}
                    onClick={() => setStep(3)}
                  >
                    Continue
                  </Button>
                </div>
              </>
            ) : null}

            {step === 3 ? (
              <>
                <p className="deleg-lead" style={{ fontWeight: 600 }}>
                  Review and confirm
                </p>
                <div className="deleg-summary">
                  <div className="deleg-summary__row">
                    <span>Delegate</span>
                    <strong>{delegateName}</strong>
                  </div>
                  <div className="deleg-summary__row">
                    <span>Employees</span>
                    <strong>{scopeAll ? 'Whole team' : `${picked.size} selected`}</strong>
                  </div>
                </div>
                <div className="deleg-rows">
                  {(scopeAll
                    ? team
                    : visibleTeam.filter((one) => picked.has(one.employeeId))
                  ).map((member) => (
                    <div key={member.employeeId} className="deleg-confirm-row">
                      <span className="deleg-confirm-row__av" aria-hidden="true">
                        {member.name.charAt(0)}
                      </span>
                      <span className="deleg-confirm-row__who">
                        <span className="deleg-confirm-row__name">{member.name}</span>
                        <span className="deleg-confirm-row__meta">{member.designation}</span>
                      </span>
                    </div>
                  ))}
                </div>
                <p className="deleg-note" style={{ fontSize: 12 }}>
                  <svg
                    className="deleg-note__icon"
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={2}
                    strokeLinecap="round"
                    aria-hidden="true"
                  >
                    <circle cx="12" cy="12" r="10" />
                    <path d="M12 16v-4M12 8h.01" />
                  </svg>
                  <span>
                    The selected reviews will be handled by this delegate until
                    you remove or transfer the delegation.
                  </span>
                </p>
                {error !== null ? (
                  <p className="field__error" role="alert">
                    {error}
                  </p>
                ) : null}
                <div className="form-actions" style={{ paddingTop: 12 }}>
                  <Button variant="ghost" onClick={() => setStep(2)}>
                    Back
                  </Button>
                  <Button
                    variant="primary"
                    busy={busy}
                    disabled={!readyStep3}
                    onClick={() =>
                      onAssign({
                        delegateId,
                        employeeIds: scopeAll ? null : [...picked],
                        startsOn: null,
                        endsOn: null,
                      })
                    }
                  >
                    Confirm delegation
                  </Button>
                </div>
              </>
            ) : null}
          </>
        ) : null}

        {tab === 'active' ? (
          <>
            <p className="deleg-lead" style={{ fontWeight: 600 }}>
              Active delegations
            </p>
            {delegations.length === 0 ? (
              <div className="table__empty">No active delegations.</div>
            ) : (
              delegations.map((grant) => {
                const coveredRows = grant.teamWide
                  ? team
                  : grant.coveringEmployees
                const records = coveredRows.length
                return (
                  <div className="deleg-grant-wrap" key={grant.delegationId}>
                    <div className="deleg-grant">
                      <button
                        type="button"
                        className="deleg-grant__body deleg-grant__body--clickable"
                        aria-expanded={expandedId === grant.delegationId}
                        onClick={() =>
                          setExpandedId(
                            expandedId === grant.delegationId
                              ? null
                              : grant.delegationId,
                          )
                        }
                      >
                        <strong>{grant.delegate.name}</strong>
                        <span className="deleg-grant__meta">
                          {grant.delegate.email} · {records} record
                          {records === 1 ? '' : 's'}
                        </span>
                      </button>
                      <div style={{ display: 'flex', gap: 8 }}>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => seedTransfer(grant)}
                        >
                          Transfer
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="btn--warn"
                          onClick={() => onEnd(grant.delegationId)}
                        >
                          Remove
                        </Button>
                      </div>
                    </div>
                    {expandedId === grant.delegationId ? (
                      <div className="deleg-rows">
                        {coveredRows.map((member) => (
                          <div
                            key={member.employeeId}
                            className="deleg-confirm-row"
                          >
                            <span
                              className="deleg-confirm-row__av"
                              aria-hidden="true"
                            >
                              {member.name.charAt(0)}
                            </span>
                            <span className="deleg-confirm-row__who">
                              <span className="deleg-confirm-row__name">
                                {member.name}
                              </span>
                              <span className="deleg-confirm-row__meta">
                                {member.employeeId} · {member.designation}
                              </span>
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </div>
                )
              })
            )}
            {error !== null ? (
              <p className="field__error" role="alert">
                {error}
              </p>
            ) : null}
          </>
        ) : null}
      </div>
    </Modal>
  )
}
