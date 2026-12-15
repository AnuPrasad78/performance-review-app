import { useState } from 'react'
import { Button } from '../atoms/Button'
import { Modal } from '../molecules/Modal'
import type { DelegationWire, Employee } from '../../lib/types'

export interface CoverageDraft {
  delegateId: string
  employeeIds: string[] | null
  startsOn: string | null
  endsOn: string | null
}

export interface AssignCoverageModalProps {
  open: boolean
  /** The roster's reporting managers, minus the caller — the delegate list. */
  peers: readonly Employee[]
  /** The caller's own direct reports — the pick-employees scope. */
  team: readonly Employee[]
  /** The active grant, present when this is the Change flow. */
  active: DelegationWire | null
  busy: boolean
  error: string | null
  onAssign: (draft: CoverageDraft) => void
  onClose: () => void
}

function emptyDate(value: string): string | null {
  return value === '' ? null : value
}

/** The coverage hand-over, option B's one surface: pick a delegate from the
    roster's managers, cover the whole team or named rows, and set the
    window — with a live preview of exactly who will be covered. Assigning
    supersedes the previous configuration server-side, so Change and first
    assign ride the same call. */
export function AssignCoverageModal({
  open,
  peers,
  team,
  active,
  busy,
  error,
  onAssign,
  onClose,
}: AssignCoverageModalProps) {
  const [delegateId, setDelegateId] = useState(active?.delegate.employeeId ?? '')
  const [scopeAll, setScopeAll] = useState(active?.teamWide ?? true)
  const [picked, setPicked] = useState<ReadonlySet<string>>(
    () => new Set(active?.coveringEmployees.map((one) => one.employeeId) ?? []),
  )
  const [startsOn, setStartsOn] = useState(active?.startsOn ?? '')
  const [endsOn, setEndsOn] = useState(active?.endsOn ?? '')

  const covered = scopeAll ? team.length : picked.size
  const ready = delegateId !== '' && covered > 0
  const delegateName = peers.find((one) => one.employeeId === delegateId)?.name ?? ''

  return (
    <Modal open={open} label="Assign delegate" onClose={onClose}>
      <div style={{ padding: '19.2px', minHeight: 0, overflow: 'auto' }}>
        <h2 style={{ marginBottom: '4.8px' }}>Set up delegation</h2>
        <p style={{ margin: '0 0 4.8px', fontWeight: 600, fontSize: 14 }}>Hand your reviews to someone while you're away</p>
        <p className="muted" style={{ fontSize: 12 }}>
          Coverage can be assigned by the manager themselves, the HR VP, or an admin.
          While covered, the delegate gets the same review actions you have; you keep
          read-only access, and coverage ends automatically on the end date.
        </p>
        <div style={{ display: 'grid', gap: 12, marginTop: 12 }}>
          <div className="field">
            <span className="field__label">
              Delegate <span className="req">*</span>
            </span>
            <select
              className="select"
              aria-label="Delegate"
              value={delegateId}
              onChange={(event) => setDelegateId(event.target.value)}
            >
              <option value="">Pick a manager…</option>
              {peers.map((peer) => (
                <option key={peer.employeeId} value={peer.employeeId}>
                  {peer.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <span className="field__label">
              Scope <span className="req">*</span>
            </span>
            <div style={{ display: 'flex', gap: 8 }}>
              <Button
                size="sm"
                variant={scopeAll ? 'primary' : 'ghost'}
                onClick={() => setScopeAll(true)}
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
          </div>
          {!scopeAll ? (
            <div className="field">
              <span className="field__label">Employees</span>
              <div style={{ maxHeight: 168, overflow: 'auto' }}>
                {team.map((member) => (
                  <label
                    key={member.employeeId}
                    style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '4px 0' }}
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
                      }}
                    />
                    <span>{member.name}</span>
                  </label>
                ))}
              </div>
            </div>
          ) : null}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <div className="field">
              <span className="field__label">Starts</span>
              <input
                className="input"
                type="date"
                aria-label="Coverage starts"
                value={startsOn}
                onChange={(event) => setStartsOn(event.target.value)}
              />
            </div>
            <div className="field">
              <span className="field__label">Until</span>
              <input
                className="input"
                type="date"
                aria-label="Coverage until"
                value={endsOn}
                onChange={(event) => setEndsOn(event.target.value)}
              />
            </div>
          </div>
          <p className="muted" style={{ fontSize: 11 }}>
            {delegateName !== '' && covered > 0
              ? `${covered} review${covered === 1 ? '' : 's'} will appear for ${delegateName}`
                + `${startsOn !== '' ? ` from ${startsOn}` : ''}${endsOn !== '' ? ` until ${endsOn}` : ''}.`
              : 'Pick a delegate and at least one employee.'}
          </p>
          {error !== null ? (
            <p className="field__error" role="alert">
              {error}
            </p>
          ) : null}
        </div>
        <div className="form-actions" style={{ paddingTop: 12 }}>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            busy={busy}
            disabled={!ready}
            onClick={() =>
              onAssign({
                delegateId,
                employeeIds: scopeAll ? null : [...picked],
                startsOn: emptyDate(startsOn),
                endsOn: emptyDate(endsOn),
              })
            }
          >
            Assign coverage
          </Button>
        </div>
      </div>
    </Modal>
  )
}
