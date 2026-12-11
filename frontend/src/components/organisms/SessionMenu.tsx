import { useEffect, useRef, useState } from 'react'
import { Button } from '../atoms/Button'
import { Icon } from '../atoms/Icon'
import { useAuth } from '../../state/AuthContext'
import { initialsOf, sessionProfileFor, ROLE_LABELS } from '../../lib/authUsers'
import type { Employee } from '../../lib/types'
import { formatIsoDate } from '../../lib/dates'
import { firstValue } from '../../lib/employeeTitles'

export interface SessionMenuProps {
  /** The signed-in employee's roster row, when the enclosing page has one
      (e.g. the employee dashboard's API record). Absent elsewhere: the menu
      then falls back to the mock session-profile lookup. */
  profile?: Employee | null
}

export function SessionMenu({ profile: profileProp }: SessionMenuProps) {
  const [open, setOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  const { session, signOut } = useAuth()

  // Outside clicks are caught at the document, not by a full-screen backdrop:
  // the sticky brand bar's backdrop-filter turns a fixed backdrop into a
  // bar-sized one, so clicks on the page below would never reach it.
  useEffect(() => {
    if (!open) return
    const closeOnOutside = (event: PointerEvent): void => {
      if (event.target instanceof Node && menuRef.current?.contains(event.target) !== true) {
        setOpen(false)
      }
    }
    const closeOnEscape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', closeOnOutside)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOnOutside)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [open])

  if (session === null) return null

  const profile = profileProp ?? sessionProfileFor(session.email)
  const employeeId = profile?.employeeId ?? ROLE_LABELS[session.role]
  const popoverFields =
    profile === null
      ? []
      : [
          { key: 'id', label: 'Employee ID', value: profile.employeeId },
          { key: 'role', label: 'Designation', value: profile.designation },
          { key: 'org', label: 'Org', value: profile.org },
          { key: 'dh', label: 'Delivery head', value: firstValue(profile.deliveryHead) },
          { key: 'mgr', label: 'Reporting manager', value: firstValue(profile.reportingManager) },
          { key: 'dm', label: 'DM', value: firstValue(profile.deliveryManager) },
          { key: 'bp', label: 'BP', value: firstValue(profile.businessPartner) },
          { key: 'bu', label: 'BU', value: profile.businessUnit },
          { key: 'doj', label: 'Date of joining', value: profile.joiningDate ? formatIsoDate(profile.joiningDate) : '—' },
        ]

  function handleSignOut(): void {
    setOpen(false)
    signOut()
  }

  return (
    <div ref={menuRef} className="session-menu">
      <button
        type="button"
        className="header__session session-chip"
        aria-label="Session details"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        {/* the atom scales icons 0.8x; 20 lands at the spec's 16px */}
        <span className="avatar avatar--profile-icon" aria-hidden="true">
          <Icon name="user" size={26} />
        </span>
        <span className="session-chip__text">
          <span className="session-chip__name">{initialsOf(session.name)}</span>
          <span className="session-chip__id">{employeeId}</span>
        </span>
        <Icon name="chevron-down" size={20} />
      </button>
      {open ? (
        <div className="session-popover" role="dialog" aria-label="Session details">
          <div className="session-popover__identity">
            <span className="avatar avatar--lg" aria-hidden="true">
              {initialsOf(session.name)}
            </span>
            <div>
              <div className="session-popover__name">{session.name}</div>
              <div className="session-popover__email muted">{session.email}</div>
            </div>
          </div>
          {popoverFields.length > 0 ? (
            <dl className="session-popover__grid">
              {popoverFields.map((field) => (
                <div key={field.key} className="session-popover__cell">
                  <dt className="session-popover__label">{field.label}</dt>
                  <dd className="session-popover__value">{field.value === '' ? '\u2014' : field.value}</dd>
                </div>
              ))}
            </dl>
          ) : null}
          <div className="session-popover__actions">
            <Button variant="ghost" size="sm" className="btn--logout" onClick={handleSignOut}>
              Sign out
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
