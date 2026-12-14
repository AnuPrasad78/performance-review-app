import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom'
import { useEffect, type ReactNode } from 'react'
import { Spinner } from './components/atoms/Spinner'
import { AppShell, type NavSection } from './components/organisms/AppShell'
import { BrandBar } from './components/organisms/BrandBar'
import { AdminStoreProvider } from './state/AdminContext'
import { AuthProvider, useAuth } from './state/AuthContext'
import { SessionProfileProvider, useSessionProfile } from './state/SessionProfileContext'
import { fetchSelfEvaluation } from './lib/api'
import { LoginPage, ROLE_HOME } from './pages/LoginPage'
import { NotifyPage } from './pages/NotifyPage'
import { UsersPage } from './pages/UsersPage'
import { UploadPage } from './pages/UploadPage'
import { ReviewStatusPage } from './pages/ReviewStatusPage'
import { CycleSettingsPage } from './pages/CycleSettingsPage'
import { EmployeeDashboardPage } from './pages/EmployeeDashboardPage'
import { ManagerPage } from './pages/ManagerPage'
import { useManagerStatus } from './hooks/useManagerStatus'
import { AdminUsersPage } from './pages/AdminUsersPage'
import { AdminActivityPage } from './pages/AdminActivityPage'
import type { AuthRole } from './lib/authUsers'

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
  { to: '/dashboard', label: 'Self-evaluation', icon: 'user' },
  { to: '/manager/reviews', label: 'Team submission', icon: 'chart' },
  { to: '/manager/meetings', label: 'Meeting', icon: 'calendar' },
]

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
      headerTitle="Admin console"
      navSections={adminNavSections(session?.role ?? 'admin', session?.accessLevel)}
    >
      <Outlet />
    </AppShell>
  )
}

/** The sticky brand bar sits above the employee page; the page publishes
    the loaded roster row so the bar's session chip shows the real person. */
function EmployeeLayout() {
  return (
    <SessionProfileProvider>
      <BrandBar label="MyPerformance Hub" />
      <Outlet />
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

function ManagerLayout() {
  const { isManager, loaded } = useManagerStatus()
  if (!loaded) {
    return (
      <div className="app-boot" role="status" aria-label="Checking the manager view">
        <Spinner tone="teal" size={24} />
      </div>
    )
  }
  if (isManager !== true) {
    return <Navigate to="/dashboard" replace />
  }
  return (
    <div className="theme-manager">
      <SessionProfileProvider>
        <ManagerProfileBridge />
        <AppShell brandLabel="MyPerformance Hub" navSections={MANAGER_NAV_SECTIONS}>
          <Outlet />
        </AppShell>
      </SessionProfileProvider>
    </div>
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
        <Route element={<EmployeeLayout />}>
          <Route path="/dashboard" element={<EmployeeDashboardPage />} />
        </Route>
      </Route>
      <Route element={<RequireRole roles={['employee']} />}>
        <Route element={<ManagerLayout />}>
          <Route path="/manager" element={<Navigate to="/manager/reviews" replace />} />
          <Route path="/manager/reviews" element={<ManagerPage />} />
          <Route path="/manager/meetings" element={<ManagerPage />} />
        </Route>
      </Route>
      <Route path="/" element={<HomeRedirect />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}

export function App() {
  return (
    <AdminStoreProvider>
      <AuthProvider>
        <BrowserRouter>
          <ScrollToTop />
          <AppRoutes />
        </BrowserRouter>
      </AuthProvider>
    </AdminStoreProvider>
  )
}
