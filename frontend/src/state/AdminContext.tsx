import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { Toast } from '../components/atoms/Toast'
import { useAuth } from './AuthContext'

export interface ToastState {
  tone: 'success' | 'error'
  message: string
}

interface AdminStore {
  notify: (tone: ToastState['tone'], message: string) => void
  dismissToast: () => void
}

const AdminStoreContext = createContext<AdminStore | null>(null)

/** The admin session's notification surface only — cycle settings live in the
    API (their page owns the fetch, like every other data page), never mirrored
    in here. Self-contained by design: tests mount it without AuthProvider. */
export function AdminStoreProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<ToastState | null>(null)

  function dismissToast(): void {
    setToast(null)
  }

  function notify(tone: ToastState['tone'], message: string): void {
    // Toasts persist until dismissed: the messages carry multi-part roster
    // outcomes the admin needs to read at length, so no auto-dismiss.
    setToast({ tone, message })
  }

  return (
    <AdminStoreContext.Provider value={{ notify, dismissToast }}>
      {children}
      {toast ? <Toast tone={toast.tone} message={toast.message} onClose={dismissToast} /> : null}
    </AdminStoreContext.Provider>
  )
}

export function useAdminStore(): AdminStore {
  const store = useContext(AdminStoreContext)
  if (store === null) {
    throw new Error('useAdminStore must be used inside AdminStoreProvider')
  }
  return store
}

/** Mounted at the app root below both providers — the one place that may read
    the session and the toast store together. Sign-out clears the surface: the
    toast belongs to one admin's session and must not ride the logout onto the
    login page for the next user. */
export function ToastJanitor(): null {
  const { session } = useAuth()
  const { dismissToast } = useAdminStore()
  useEffect(() => {
    if (session === null) dismissToast()
  }, [session, dismissToast])
  return null
}