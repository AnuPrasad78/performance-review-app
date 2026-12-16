import { useEffect, useState } from 'react'
import { fetchManagerStatus } from '../lib/managerApi'

export interface ManagerStatusState {
  /** The roster's answer — undefined until the read answers either way. */
  isManager: boolean | undefined
  /** The Manager Progress flag: true when this manager's direct reports are
      themselves reporting managers. Rides the same probe — no second read. */
  managesManagers: boolean | undefined
  loaded: boolean
}

/** The Manager View route shell's gate read: one probe, held for the shell's
    lifetime, so a signed-in employee who is not a reporting manager is
    redirected instead of being shown the manager chrome. The flag rides the
    same probe — the sidebar's Manager progress section keys off it. */
export function useManagerStatus(): ManagerStatusState {
  const [state, setState] = useState<ManagerStatusState>({
    isManager: undefined,
    managesManagers: undefined,
    loaded: false,
  })

  useEffect(() => {
    let cancelled = false
    void fetchManagerStatus().then((result) => {
      if (cancelled) return
      setState({
        isManager: result.ok ? result.isManager : undefined,
        managesManagers: result.ok ? result.managesManagers : undefined,
        loaded: true,
      })
    })
    return () => {
      cancelled = true
    }
  }, [])

  return state
}
