import { BrowserRouter, Navigate, NavLink, Outlet, Route, Routes, useLocation } from 'react-router-dom'
import { useEffect, useState, type ReactNode } from 'react'
import { Spinner } from './components/atoms/Spinner'
import { Icon } from './components/atoms/Icon'
import { AppShell, type NavSection } from './components/organisms/AppShell'
import { BrandBar } from './components/organisms/BrandBar'
import { AdminStoreProvider } from './state/AdminContext'
import { AuthProvider, useAuth } from './state/AuthContext'
import { SessionProfileProvider, useSessionProfile } from './state/SessionProfileContext'
import { fetchCycleSettings, fetchSelfEvaluation } from './lib/api'
import { formatIsoDate } from './lib/dates'
import { managerWindowOpen, type ManagerWindowContext } from './lib/managerWindow'
import { LandingRedirect, LoginPage, ROLE_HOME } from './pages/LoginPage'
import { NotifyPage } from './pages/NotifyPage'
import { UsersPage } from './pages/UsersPage'
import { UploadPage } from './pages/UploadPage'
import { ReviewStatusPage } from './pages/ReviewStatusPage'
import { CycleSettingsPage } from './pages/CycleSettingsPage'
import { EmployeeDashboardPage } from './pages/EmployeeDashboardPage'
import { ManagerPage } from './pages/ManagerPage'
import { ManagerProgressPage } from './pages/ManagerProgressPage'
import { useManagerStatus } from './hooks/useManagerStatus'
import { AdminUsersPage } from './pages/AdminUsersPage'
import { AdminActivityPage } from './pages/AdminActivityPage'
import type { AuthRole } from './lib/authUsers'
import { ToastJanitor } from './state/AdminContext'  

const ADMIN_NAV_SECTIONS: readonly NavSection[] = [
  { to: '/review-status', label: 'Review status', icon: 'chart' },
  {
    to: '/notify',
    label: 'Notify',
    icon: 'mail',
    children: [
      { to: '/notify', label: 'Nudge' },
      { to: '/notify/logs', label: 'Logs' },
    ],
  },
  { to: '/upload', label: 'Employee data upload', icon: 'upload' },
  { to: '/users', label: 'Users', icon: 'users' },
  { to: '/cycle-settings', label: 'Cycle settings', icon: 'calendar' },
]

const MANAGER_NAV_SECTIONS: readonly NavSection[] = [
  { to: '/dashboard', label: 'My Evaluation', icon: 'user-star' },
  { to: '/manager/reviews', label: 'My Team', icon: 'team' },
  // Meeting lives in the bar's right cluster (Frame 5); the drawer keeps the
  // row for the below-900px regime.
  { to: '/manager/meetings', label: 'Meeting', icon: 'calendar', headerHidden: true },
]

/** The Meeting surface joins the locked regime before the manager window:
    the row stays visible but inert, the tooltip naming its unlock day. */
function managerNavSections(
  locked: boolean,
  unlockNote: string | null,
): readonly NavSection[] {
  if (!locked) return MANAGER_NAV_SECTIONS
  return MANAGER_NAV_SECTIONS.map((section) =>
    section.to === '/manager/meetings'
      ? { ...section, disabled: true, title: unlockNote ?? undefined }
      : section,
  )
}

/** The masters' extra section: managing admin accounts and reading the
    ledger of what the admins did — every console persona runs the base
    sections, and only the master_admin persona also sees this one, both in
    the drawer and behind the routes. */
const MASTER_NAV_SECTION: readonly NavSection[] = [
  {
    to: '/admin-users',
    label: 'Administration',
    icon: 'lock',
    children: [
      { to: '/admin-users', label: 'Admin users' },
      { to: '/admin-activity', label: 'Logs' },
    ],
  },
]

/** The drawer follows the persona AND its access level (module D): an admin
    on the ladder's bottom step cannot upload the roster, so the upload
    section is withheld rather than shown to end in a 403. A session from
    before the level existed (accessLevel absent) reads as full — the
    migration gave every real row that default. */
function adminNavSections(
  role: AuthRole,
  accessLevel?: 'view_only' | 'edit' | 'full',
): readonly NavSection[] {
  const canUpload = accessLevel !== 'view_only'
  const base = canUpload
    ? ADMIN_NAV_SECTIONS
    : ADMIN_NAV_SECTIONS.filter((section) => section.to !== '/upload')
  return role === 'master_admin'
    ? [...base, ...MASTER_NAV_SECTION]
    : base
}

function AdminLayout() {
  const { session } = useAuth()
  return (
    <AppShell
      brandLabel="MyPerformance Hub"
      navSections={adminNavSections(session?.role ?? 'admin', session?.accessLevel)}
      navLayout="sidebar"
    >
      <Outlet />
    </AppShell>
  )
}

/** The sticky brand bar sits above the employee page; the page publishes
    the loaded roster row so the bar's session chip shows the real person. */
function EmployeeShell({ children }: { children: ReactNode }): ReactNode {
  return (
    <SessionProfileProvider>
      <BrandBar label="MyPerformance Hub" />
      {children}
    </SessionProfileProvider>
  )
}

/** The manager view's chrome: the same sidebar shell the admin console uses,
    held behind the roster's manager verdict. The gate read answers before
    anything renders — a non-manager is sent back to the dashboard instead
    of being shown the shell. */
/** The manager brand bar's chip shows the signing person's real roster row:
    the same session-profile bridge the employee dashboard runs, fed by the
    own-evaluation read (a manager is an employee too). The provider tears
    down with this layout, so no explicit reset is needed. */
function ManagerProfileBridge(): ReactNode {
  const { setProfile } = useSessionProfile()
  useEffect(() => {
    let cancelled = false
    void fetchSelfEvaluation().then((result) => {
      if (!cancelled && result.ok) setProfile(result.data.employee)
    })
    return () => {
      cancelled = true
    }
  }, [setProfile])
  return null
}

/** The manager chrome itself — the session profile bridge and the manager
    sidebar — reusable both as the manager routes' shell and as the wrapper
    that holds the employee dashboard at /dashboard while the window is open.
    The manager theme is the manager routes' own layer (applied by
    ManagerLayout): the dashboard keeps the employee look it was built for. */
function ManagerShell({
  children,
  locked = false,
  unlockNote = null,
}: {
  children: ReactNode
  locked?: boolean
  unlockNote?: string | null
}): ReactNode {
  // The Manager progress section is the manager-of-managers' extra: the
  // roster's flag (the same /manager/status probe the layout gate reads)
  // decides whether the sidebar carries it, so a plain manager's sidebar
  // stays exactly today's three sections. The window's locked regime rides
  // the base sections first: before the window the Meeting row mutes, and
  // the progress section opens regardless — it reads roll-ups, not window
  // data.
  const { managesManagers } = useManagerStatus()
  const baseSections = managerNavSections(locked, unlockNote)
  const navSections: readonly NavSection[] =
    managesManagers === true
      ? [
          ...baseSections,
          { to: '/manager/progress', label: 'Manager Overview', icon: 'network' },
        ]
      : baseSections
  // The Meeting shortcut rides the bar's right cluster; the locked window's
  // verdict mutes it with the same tooltip the drawer row carries.
  const meetingShortcut = locked ? (
    <span
      className="header-meeting is-locked"
      aria-disabled="true"
      title={unlockNote ?? undefined}
    >
      <Icon name="plus" size={25} />
      Meeting
    </span>
  ) : (
    <NavLink to="/manager/meetings" className="header-meeting">
      <Icon name="plus" size={25} />
      Meeting
    </NavLink>
  )
  return (
    <SessionProfileProvider>
      <ManagerProfileBridge />
      <AppShell
        brandLabel="MyPerformance Hub"
        navSections={navSections}
        navClassName="header-nav--manager"
        trailing={meetingShortcut}
      >
        {children}
      </AppShell>
    </SessionProfileProvider>
  )
}

function ManagerLayout() {
  const { isManager, loaded } = useManagerStatus()
  /** The cycle window's verdict, read once the roster says "manager": null
      while the cycle read answers, true once the window has begun, false
      with the "opens on" wording when it has not (or the cycle is not
      configured — the server's own gate would refuse the data anyway). */
  const [windowGate, setWindowGate] = useState<{ open: boolean | null; notice: string | null }>({
    open: null,
    notice: null,
  })
  useEffect(() => {
    if (isManager !== true) return
    let cancelled = false
    void fetchCycleSettings().then((result) => {
      if (cancelled) return
      if (result.ok && managerWindowOpen(result.settings)) {
        setWindowGate({ open: true, notice: null })
      } else if (result.ok) {
        setWindowGate({
          open: false,
          notice: `Manager review opens on ${formatIsoDate(result.settings.managerReviewStart)}.`,
        })
      } else {
        setWindowGate({ open: false, notice: 'The manager review window is not open yet.' })
      }
    })
    return () => {
      cancelled = true
    }
  }, [isManager])
  if (!loaded || (isManager === true && windowGate.open === null)) {
    return (
      <div className="app-boot" role="status" aria-label="Checking the manager view">
        <Spinner tone="teal" size={24} />
      </div>
    )
  }
  if (isManager !== true) {
    return <Navigate to="/dashboard" replace />
  }
  // The view is visible from the cycle's start: before the window the shell
  // still renders, carrying the locked verdict so the pages mute their
  // actions instead of the manager being walked back to the dashboard.
  const locked = windowGate.open === false
  const unlockNote = locked ? windowGate.notice : null
  return (
    <div className="theme-manager">
      <ManagerShell locked={locked} unlockNote={unlockNote}>
        <Outlet context={{ locked, unlockNote } satisfies ManagerWindowContext} />
      </ManagerShell>
    </div>
  )
}

/** The dashboard route's gate (home redirects and sign-ins land here): while
    the manager window has begun, a manager sees their own dashboard under
    the manager sidebar at the same URL — /dashboard — instead of being sent
    to a separate page, in the employee look the page was built for.
    Non-managers and the not-yet-open window get the plain employee
    dashboard, where the manager routes' gate redirect posts its "opens on"
    notice. */
function DashboardRoute(): ReactNode {
  const { isManager, loaded } = useManagerStatus()
  const [windowOpen, setWindowOpen] = useState<boolean | null>(null)
  useEffect(() => {
    if (isManager !== true) return
    let cancelled = false
    void fetchCycleSettings().then((result) => {
      if (cancelled) return
      // A cycle read that cannot answer reads as not open — the same
      // fail-closed shape the route shell's gate runs.
      setWindowOpen(result.ok && managerWindowOpen(result.settings))
    })
    return () => {
      cancelled = true
    }
  }, [isManager])
  if (!loaded || (isManager === true && windowOpen === null)) {
    return (
      <div className="app-boot" role="status" aria-label="Restoring your session">
        <Spinner tone="teal" size={24} />
      </div>
    )
  }
  if (isManager === true && windowOpen === true) {
    return (
      <ManagerShell>
        <EmployeeDashboardPage />
      </ManagerShell>
    )
  }
  return (
    <EmployeeShell>
      <EmployeeDashboardPage />
    </EmployeeShell>
  )
}

/** The still moment between a redirect back from SSO and the cookie identity
    check settling: a splash instead of a login-page flicker, on the canvas. */
function BootSplash(): ReactNode {
  return (
    <div className="app-boot" role="status" aria-label="Restoring your session">
      <Spinner tone="teal" size={24} />
    </div>
  )
}

/** Only sessions with one of the accepted roles get through; everyone else is
    routed back to their own home, keeping the attempted route for the
    post-login return. The admin console admits both console personas; the
    master-only routes name just the one. */
function RequireRole({ roles }: { roles: readonly AuthRole[] }) {
  const { session, booting } = useAuth()
  const location = useLocation()
  if (session === null) {
    return booting ? <BootSplash /> : <Navigate to="/login" replace state={{ from: location }} />
  }
  if (!roles.includes(session.role)) {
    return <Navigate to={ROLE_HOME[session.role]} replace />
  }
  return <Outlet />
}

function HomeRedirect() {
  const { session, booting } = useAuth()
  if (session === null) {
    return booting ? <BootSplash /> : <Navigate to="/login" replace />
  }
  if (session.role === 'employee') {
    return <LandingRedirect role="employee" from={null} />
  }
  return <Navigate to={ROLE_HOME[session.role]} replace />
}

/** Every route change lands at the top of the page — react-router only swaps
    the view and keeps the scroll, so a long team list followed by a meeting
    tab would open mid-scroll. The window is the app's scroll container. */
function ScrollToTop(): ReactNode {
  const { pathname } = useLocation()
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [pathname])
  return null
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route element={<RequireRole roles={['admin', 'master_admin']} />}>
        <Route element={<AdminLayout />}>
          <Route path="/users" element={<UsersPage />} />
          <Route path="/review-status" element={<ReviewStatusPage />} />
          <Route path="/notify" element={<NotifyPage />} />
          <Route path="/notify/logs" element={<NotifyPage variant="logs" />} />
          <Route path="/upload" element={<UploadPage />} />
          <Route path="/cycle-settings" element={<CycleSettingsPage />} />
          {/* The masters' surface rides inside the console shell, behind its
              own stricter gate — a plain admin deep-linking here is walked
              back to the console home, not to sign-in. */}
          <Route element={<RequireRole roles={['master_admin']} />}>
            <Route path="/admin-users" element={<AdminUsersPage />} />
            <Route path="/admin-activity" element={<AdminActivityPage />} />
          </Route>
        </Route>
      </Route>
      <Route element={<RequireRole roles={['employee']} />}>
        <Route path="/dashboard" element={<DashboardRoute />} />
        <Route element={<ManagerLayout />}>
          <Route path="/manager" element={<Navigate to="/manager/reviews" replace />} />
          <Route path="/manager/reviews" element={<ManagerPage />} />
          <Route path="/manager/meetings" element={<ManagerPage />} />
          <Route path="/manager/progress" element={<ManagerProgressPage />} />
          {/* The old manager-side dashboard URL: the manager chrome now wraps
              the dashboard at /dashboard itself, so this path only hands on. */}
          <Route path="/manager/self-evaluation" element={<Navigate to="/dashboard" replace />} />
        </Route>
      </Route>
      <Route path="/" element={<HomeRedirect />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}

export function App() {
  return (
    <AuthProvider>
      <AdminStoreProvider>
        <ToastJanitor />
        <BrowserRouter>
          <ScrollToTop />
          <AppRoutes />
        </BrowserRouter>
      </AdminStoreProvider>
    </AuthProvider>
  )
}
