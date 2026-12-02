import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom'
import type { ReactNode } from 'react'
import { Spinner } from './components/atoms/Spinner'
import { AppShell, type NavSection } from './components/organisms/AppShell'
import { BrandBar } from './components/organisms/BrandBar'
import { AdminStoreProvider } from './state/AdminContext'
import { AuthProvider, useAuth } from './state/AuthContext'
import { SessionProfileProvider } from './state/SessionProfileContext'
import { LoginPage, ROLE_HOME } from './pages/LoginPage'
import { NotifyPage } from './pages/NotifyPage'
import { UsersPage } from './pages/UsersPage'
import { UploadPage } from './pages/UploadPage'
import { ReviewStatusPage } from './pages/ReviewStatusPage'
import { CycleSettingsPage } from './pages/CycleSettingsPage'
import { EmployeeDashboardPage } from './pages/EmployeeDashboardPage'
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

function AdminLayout() {
  return (
    <AppShell headerTitle="Admin console" navSections={ADMIN_NAV_SECTIONS}>
      <Outlet />
    </AppShell>
  )
}

/** The sticky brand bar sits above the employee page; the page publishes
    the loaded roster row so the bar's session chip shows the real person. */
function EmployeeLayout() {
  return (
    <SessionProfileProvider>
      <div className="employee-scale">
        <BrandBar label="Talent & Culture" />
        <Outlet />
      </div>
    </SessionProfileProvider>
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

/** Only sessions with the matching role get through; everyone else is routed
    back to sign-in, keeping the attempted route for the post-login return. */
function RequireRole({ role }: { role: AuthRole }) {
  const { session, booting } = useAuth()
  const location = useLocation()
  if (session === null) {
    return booting ? <BootSplash /> : <Navigate to="/login" replace state={{ from: location }} />
  }
  if (session.role !== role) {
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

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route element={<RequireRole role="admin" />}>
        <Route element={<AdminLayout />}>
          <Route path="/users" element={<UsersPage />} />
          <Route path="/review-status" element={<ReviewStatusPage />} />
          <Route path="/notify" element={<NotifyPage />} />
          <Route path="/notify/logs" element={<NotifyPage variant="logs" />} />
          <Route path="/upload" element={<UploadPage />} />
          <Route path="/cycle-settings" element={<CycleSettingsPage />} />
        </Route>
      </Route>
      <Route element={<RequireRole role="employee" />}>
        <Route element={<EmployeeLayout />}>
          <Route path="/dashboard" element={<EmployeeDashboardPage />} />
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
          <AppRoutes />
        </BrowserRouter>
      </AuthProvider>
    </AdminStoreProvider>
  )
}
