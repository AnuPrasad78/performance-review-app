import { useEffect, useState } from 'react'
import { Navigate } from 'react-router-dom'
import { ManagerProgressBoard } from '../components/organisms/ManagerProgressBoard'
import { fetchCycleSettings } from '../lib/api'
import { fetchManagerProgress, fetchManagerStatus } from '../lib/managerApi'
import type { ManagerProgressEntry } from '../lib/types'

/** The Manager Progress page — the top-nav section beside Meeting: the
    roll-up KPI cards and the per-manager counts, nothing else on the page.

    The route keeps the gate the in-page tab used to carry: a manager whose
    direct reports are all ICs is walked back to the team board, so a stale
    bookmark or a hand-typed URL cannot land a plain manager on a page that
    means nothing to them. The probe is the same /manager/status read the
    sidebar's section visibility keys off — one rule, two surfaces. */
export function ManagerProgressPage() {
  /** null while the gate probe answers; true only when the roster says
      this manager manages managers. */
  const [allowed, setAllowed] = useState<boolean | null>(null)
  const [dueDate, setDueDate] = useState<string | null>(null)
  const [progress, setProgress] = useState<{
    managers: readonly ManagerProgressEntry[]
    loaded: boolean
    error: string | null
  }>({ managers: [], loaded: false, error: null })

  useEffect(() => {
    let cancelled = false
    void fetchManagerStatus().then((result) => {
      if (cancelled) return
      setAllowed(result.ok && result.managesManagers)
    })
    return () => {
      cancelled = true
    }
  }, [])
  // The due line rides the cycle's published calendar — the same read the
  // overview header uses for its "Manager reviews due" wording.
  useEffect(() => {
    void fetchCycleSettings().then((result) => {
      if (result.ok) setDueDate(result.settings.managerReviewEnd)
    })
  }, [])
  // The read fires once the gate has said yes — never for the redirect path.
  useEffect(() => {
    if (allowed !== true) return
    let cancelled = false
    void fetchManagerProgress().then((result) => {
      if (cancelled) return
      if (result.ok) {
        setProgress({ managers: result.managers, loaded: true, error: null })
      } else {
        setProgress({ managers: [], loaded: true, error: result.detail })
      }
    })
    return () => {
      cancelled = true
    }
  }, [allowed])

  if (allowed === null) {
    // The probe is in flight: the board's own skeleton holds the page's
    // shape so the redirect never flashes first.
    return (
      <div className="manager-page">
        <div className="hero-page">
          <div className="hero-card brand-frame">
            <div className="hero-card__body">
              <ManagerProgressBoard managers={[]} loaded={false} error={null} dueDate={null} />
            </div>
          </div>
        </div>
      </div>
    )
  }
  if (!allowed) {
    return <Navigate to="/manager/reviews" replace />
  }
  return (
    <div className="manager-page">
      <div className="hero-page">
        <div className="hero-card brand-frame">
          <div className="hero-card__body">
            <ManagerProgressBoard
              managers={progress.managers}
              loaded={progress.loaded}
              error={progress.error}
              dueDate={dueDate}
            />
          </div>
        </div>
      </div>
    </div>
  )
}
