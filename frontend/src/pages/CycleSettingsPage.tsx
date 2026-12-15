import { useEffect, useState } from 'react'
import { CycleSettingsForm } from '../components/organisms/CycleSettingsForm'
import { AdminTemplate } from '../components/templates/AdminTemplate'
import { Skeleton } from '../components/atoms/Skeleton'
import { useDelaySkeleton } from '../hooks/useDelaySkeleton'
import { useAuth } from '../state/AuthContext'
import { fetchCycleSettings, saveCycleSettings } from '../lib/api'
import { draftToDeadlineLabel } from '../lib/cycleValidation'
import { formatIsoDate, formatIsoDateRange } from '../lib/dates'
import type { CycleSettings } from '../lib/types'
import { useAdminStore } from '../state/AdminContext'

export function CycleSettingsPage() {
  const { notify } = useAdminStore()
  /** The write gate mirrors the backend's (the PUT answers 403
      master_admin_required to a plain admin): a signed-in plain admin's
      form renders read-only — the settings are the console's shared facts
      they may read, not change. No session (the tests' shape) and a master
      both read as editable. */
  const session = useAuth().session
  const readOnly = session?.role === 'admin'
  const [settings, setSettings] = useState<CycleSettings | null>(null)
  const [settled, setSettled] = useState(false)
  /** Placeholder bands wait 180ms before showing — fast answers never flash. */
  const skeletonVisible = useDelaySkeleton(!settled)

  useEffect(() => {
    let cancelled = false
    void fetchCycleSettings().then((result) => {
      if (cancelled) return
      if (result.ok) {
        setSettings(result.settings)
      } else if (result.code === 'cycle_missing') {
        // The first cycle does not exist yet: the form opens empty on purpose.
      } else {
        notify('error', result.detail)
      }
      setSettled(true)
    })
    return () => {
      cancelled = true
    }
  }, [notify])

  async function save(next: CycleSettings): Promise<{ ok: true } | { ok: false; detail: string }> {
    const result = await saveCycleSettings(next)
    if (result.ok) {
      setSettings(result.settings)
      notify(
        'success',
        `Review cycle saved — submission deadline ${draftToDeadlineLabel(result.settings.submissionDeadline)} UTC, goal submission deadline ${formatIsoDate(result.settings.goalSubmissionDeadline)}, manager review ${formatIsoDateRange(result.settings.managerReviewStart, result.settings.managerReviewEnd)}, HR release by ${formatIsoDate(result.settings.hrApprovalReleaseBy)}.`,
      )
      return { ok: true }
    }
    return { ok: false, detail: result.detail }
  }

  return (
    <AdminTemplate
      eyebrow="Admin · Cycle"
      title="Review cycle settings"
      lead="Configure the employee submission deadline, goal submission deadline, manager review period, and HR result release date. All deadlines are based on UTC to ensure consistent timing across time zones."
    >
      {settled ? (
        <CycleSettingsForm initial={settings} onSave={save} readOnly={readOnly} />
      ) : (
        <div role="status" aria-label="Loading the review cycle">
          <span className="sr-only">Loading the review cycle.</span>
          {skeletonVisible ? (
            <div className="card card--padded">
              <div className="skeleton-row" style={{ gap: '14.4px' }}>
                <Skeleton height="32px" width="176px" />
                <Skeleton height="32px" width="176px" />
              </div>
              <div className="skeleton-row" style={{ gap: '14.4px' }}>
                <Skeleton height="32px" width="176px" />
                <Skeleton height="32px" width="96px" />
              </div>
            </div>
          ) : null}
        </div>
      )}
    </AdminTemplate>
  )
}
