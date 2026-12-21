import { useEffect, useState, type ReactNode } from 'react'
import { NavLink, useLocation } from 'react-router-dom'
import { Icon, type IconName } from '../atoms/Icon'
import { BrandBar } from './BrandBar'
import { useAuth } from '../../state/AuthContext'
import { initialsOf, ROLE_LABELS } from '../../lib/authUsers'

export interface NavSection {
  to: string
  label: string
  icon: IconName
  /** The one-child-surface subsections a section groups (Notify's Nudge and
      Logs); present, the section renders as a small in-drawer dropdown that
      opens onto its first child. */
  children?: readonly NavSubItem[]
  /** A muted, non-navigable row: the section stays visible but the surface
      it opens is locked in the current phase — the title carries the word
      on when it unlocks. */
  disabled?: boolean
  /** The disabled row's tooltip: why the section cannot open yet. */
  title?: string
  /** The header row drops this section (its shortcut lives in the bar's
      right cluster instead); the below-900px drawer keeps it. */
  headerHidden?: boolean
}

export interface NavSubItem {
  to: string
  label: string
}

export interface AppShellProps {
  /** The shared brand bar's label — every shell renders it; the drawer
      opener drops into the leading slot only where the shell has nav. */
  brandLabel?: string
  /** Single-page shells render without the drawer; nav sections opt the shell back in. */
  navSections?: readonly NavSection[]
  /** Where the sections live at desktop widths: 'header' inlines them
      across the brand bar (the manager view's layout), 'sidebar' pins them
      as a permanent left rail beside the page. The drawer stays either way
      as the below-900px fallback. */
  navLayout?: 'header' | 'sidebar'
  /** An extra class on the header nav — the persona layer's own styling
      (the manager theme) rides here rather than on the page wrapper, so it
      holds wherever the shell renders, the /dashboard wrap included. */
  navClassName?: string
  /** A shortcut cluster before the session chip in the bar's right side
      (the manager view's Meeting button); absent elsewhere. */
  trailing?: ReactNode
  children: ReactNode
}

export function AppShell({
  brandLabel,
  navSections,
  navLayout = 'header',
  navClassName,
  trailing,
  children,
}: AppShellProps) {
  const hasDrawer = navSections !== undefined && navSections.length > 0
  const sidebar = navLayout === 'sidebar'
  const [navOpen, setNavOpen] = useState(false)
  const [railOpen, setRailOpen] = useState(false)
  const { session } = useAuth()

  // The admin rail's toggle must know which regime it sits in: wide, it
  // folds the pinned rail away and back; narrow, it opens the drawer
  // (jsdom has no matchMedia — there the drawer always rules, as the tests
  // exercise it).
  const [wide, setWide] = useState(
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(min-width: 900px)').matches
      : false,
  )
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const query = window.matchMedia('(min-width: 900px)')
    const onChange = (event: MediaQueryListEvent) => setWide(event.matches)
    query.addEventListener('change', onChange)
    return () => query.removeEventListener('change', onChange)
  }, [])

  const drawerOpener = hasDrawer ? (
    <button
      className={sidebar ? 'icon-btn admin-nav-toggle' : 'icon-btn'}
      aria-label={sidebar && wide && railOpen ? 'Close navigation' : 'Open navigation'}
      aria-expanded={sidebar && wide ? railOpen : navOpen}
      onClick={() => {
        // The regime reads fresh at click: the listener above keeps the
        // label honest, but the fold must not ride a missed resize event.
        const isWide =
          typeof window.matchMedia === 'function' &&
          window.matchMedia('(min-width: 900px)').matches
        if (sidebar && isWide) {
          setRailOpen((open) => !open)
        } else {
          setNavOpen(true)
        }
      }}
    >
      <Icon name="menu" size={22} />
    </button>
  ) : null

  return (
    <div className="admin-scale">
      <BrandBar
        label={brandLabel ?? 'MyPerformance Hub'}
        leading={drawerOpener}
        nav={hasDrawer && !sidebar ? <HeaderNav sections={navSections} className={navClassName} /> : undefined}
        trailing={trailing}
      />
      {hasDrawer && sidebar ? (
        <div className={railOpen ? 'shell-body' : 'shell-body shell-body--rail-closed'}>
          <aside className="side-nav">
            <DrawerNav sections={navSections} label="Primary" closeDrawer={() => {}} />
          </aside>
          <main className="content">{children}</main>
        </div>
      ) : (
        <main className="content">{children}</main>
      )}
      {hasDrawer && navOpen ? (
        <>
          <div
            className="drawer-backdrop"
            role="presentation"
            aria-hidden="true"
            onClick={() => setNavOpen(false)}
          />
          <div className="drawer">
            <div className="drawer__topbar" aria-hidden="true"></div>
            <div className="drawer__profile">
              <span className="avatar" aria-hidden="true">
                {session !== null ? initialsOf(session.name) : 'AD'}
              </span>
              <div>
                <div className="drawer__name">{session !== null ? session.name : 'Admin'}</div>
                <div className="drawer__role">
                  {session !== null ? ROLE_LABELS[session.role] : 'Review administration'}
                </div>
              </div>
              <button
                className="icon-btn drawer__close"
                aria-label="Close navigation"
                onClick={() => setNavOpen(false)}
              >
                <Icon name="close" size={20} />
              </button>
            </div>
            <DrawerNav sections={navSections} closeDrawer={() => setNavOpen(false)} />
          </div>
        </>
      ) : null}
    </div>
  )
}

/** The drawer's nav body — the section list the drawer shows, and (with the
    sidebar layout) the same list pinned as the permanent left rail: one
    markup, two homes. closeDrawer is a no-op where the nav is pinned — the
    rail never closes — and the real close where the drawer overlays. */
function DrawerNav({
  sections,
  label,
  closeDrawer,
}: {
  sections: readonly NavSection[]
  label?: string
  closeDrawer: () => void
}): ReactNode {
  return (
    <nav className="drawer__nav" aria-label={label}>
      {sections.map((section) =>
        section.children === undefined || section.children.length === 0 ? (
          section.disabled === true ? (
            <span
              key={section.to}
              className="nav-item is-disabled"
              aria-disabled="true"
              title={section.title}
            >
              <Icon name={section.icon} />
              <span className="nav-item__label">{section.label}</span>
            </span>
          ) : (
            <NavLink
              key={section.to}
              to={section.to}
              className={({ isActive }) => `nav-item${isActive ? ' is-active' : ''}`}
              onClick={closeDrawer}
            >
              <Icon name={section.icon} />
              <span className="nav-item__label">{section.label}</span>
            </NavLink>
          )
        ) : (
          <NavGroup
            key={section.to}
            section={section}
            items={section.children}
            closeDrawer={closeDrawer}
          />
        ),
      )}
    </nav>
  )
}

/** The desktop half of the header layout's navigation: the drawer's sections
    inline across the header, one link per section. A grouped section
    (Notify → Nudge · Logs) renders a toggle that opens onto its children;
    the route change the child link causes closes the menu. Below 900px the
    stylesheet hides this nav and the drawer owns the wayfinding again. The
    sidebar layout ('navLayout="sidebar"') replaces it with the pinned left
    rail instead. */
function HeaderNav({ sections: allSections, className }: { sections: readonly NavSection[]; className?: string }): ReactNode {
  const sections = allSections.filter((section) => section.headerHidden !== true)
  return (
    <nav className={className === undefined ? 'header-nav' : `header-nav ${className}`} aria-label="Primary">
      {sections.map((section) =>
        section.children === undefined || section.children.length === 0 ? (
          section.disabled === true ? (
            <span
              key={section.to}
              className="header-nav__item is-disabled"
              aria-disabled="true"
              title={section.title}
            >
              <Icon name={section.icon} size={16} />
              <span className="nav-item__label">{section.label}</span>
            </span>
          ) : (
            <NavLink
              key={section.to}
              to={section.to}
              className={({ isActive }) => `header-nav__item${isActive ? ' is-active' : ''}`}
            >
              <Icon name={section.icon} size={16} />
              <span className="nav-item__label">{section.label}</span>
            </NavLink>
          )
        ) : (
          <HeaderGroup key={section.to} section={section} items={section.children} />
        ),
      )}
    </nav>
  )
}

function HeaderGroup({
  section,
  items,
}: {
  section: NavSection
  items: readonly NavSubItem[]
}): ReactNode {
  const { pathname } = useLocation()
  const [open, setOpen] = useState(false)
  // The navigation itself closes the menu: whichever child answers the read
  // moves the route, and the route is the one thing a click always changes.
  useEffect(() => {
    setOpen(false)
  }, [pathname])
  const activeChild = items.some((child) => pathname.startsWith(child.to))
  const firstChild = items[0]
  if (firstChild === undefined) return null
  return (
    <div className="header-nav__group">
      <button
        type="button"
        className={`header-nav__item${activeChild ? ' is-active' : ''}`}
        aria-expanded={open}
        onClick={() => setOpen((previous) => !previous)}
      >
        <Icon name={section.icon} size={16} />
        <span className="nav-item__label">{section.label}</span>
        <span className="nav-item__caret" aria-hidden="true">
          <Icon name={open ? 'chevron-up' : 'chevron-down'} size={12} />
        </span>
      </button>
      {open ? (
        <div className="header-nav__menu">
          {items.map((child) => (
            <NavLink
              key={child.to}
              to={child.to}
              end
              className={({ isActive }) => `header-nav__item${isActive ? ' is-active' : ''}`}
              onClick={() => setOpen(false)}
            >
              <span className="nav-item__label">{child.label}</span>
            </NavLink>
          ))}
        </div>
      ) : null}
    </div>
  )
}

/** A nav section that groups subsections: the section itself opens onto its
    first child and spreads its small dropdown beneath it — open whenever a
    child is the page on screen, and pinned open from the moment it is
    clicked, so the two options stay visible for choosing. Only the children
    close the drawer; the group stays open while its surface is in use. */
function NavGroup({
  section,
  items,
  closeDrawer,
}: {
  section: NavSection
  items: readonly NavSubItem[]
  closeDrawer: () => void
}) {
  const { pathname } = useLocation()
  const [visited, setVisited] = useState(false)
  const activeChild = items.some((child) => pathname.startsWith(child.to))
  const expanded = visited || activeChild
  const firstChild = items[0]
  return (
    <div className="drawer__group">
      {firstChild !== undefined ? (
        <NavLink
          to={firstChild.to}
          className={({ isActive }) =>
            `nav-item nav-item--group${isActive ? ' is-active' : ''}`
          }
          onClick={() => setVisited(true)}
        >
          <Icon name={section.icon} />
          <span className="nav-item__label">{section.label}</span>
          <span className="nav-item__caret" aria-hidden="true">
            <Icon name={expanded ? 'chevron-up' : 'chevron-down'} size={12} />
          </span>
        </NavLink>
      ) : null}
      {expanded ? (
        <div className="drawer__submenu">
          {items.map((child) => (
            <NavLink
              key={child.to}
              to={child.to}
              end
              className={({ isActive }) =>
                `nav-item nav-item--sub${isActive ? ' is-active' : ''}`
              }
              onClick={closeDrawer}
            >
              <span className="nav-item__label">{child.label}</span>
            </NavLink>
          ))}
        </div>
      ) : null}
    </div>
  )
}
