import { useCallback, useEffect, useState } from 'react'
import { fetchManagerReportees } from '../lib/managerApi'
import type { ReviewStatusWire } from '../lib/types'

export interface ManagerReporteesState {
  reportees: readonly ReviewStatusWire[]
  /** True once the first read has answered (success or failure), so a
      refetch never unmounts what is already on screen. */
  loaded: boolean
  error: string | null
  reload: () => void
}

/** The Manager View's team read: the direct-report board the reviews tab
    and the scheduler's employee list both render from. */
export function useManagerReportees(): ManagerReporteesState {
  const [reportees, setReportees] = useState<readonly ReviewStatusWire[]>([])
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [tick, setTick] = useState(0)

  const reload = useCallback(() => setTick((current) => current + 1), [])

  useEffect(() => {
    let cancelled = false
    void fetchManagerReportees().then((result) => {
      if (cancelled) return
      setLoaded(true)
      if (result.ok) {
        setReportees(result.reportees)
        setError(null)
      } else {
        setReportees([])
        setError(result.detail)
      }
    })
    return () => {
      cancelled = true
    }
  }, [tick])

  return { reportees, loaded, error, reload }
}
