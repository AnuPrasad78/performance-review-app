import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { ReporteesBoard } from '../components/organisms/ReporteesBoard'
import { ManagerSubmissionView } from '../components/organisms/ManagerSubmissionView'
import { MeetingScheduler } from '../components/organisms/MeetingScheduler'
import { MeetingList } from '../components/organisms/MeetingList'
import { useManagerReportees } from '../hooks/useManagerReportees'
import {
  cancelManagerMeeting,
  createManagerMeeting,
  fetchManagerMeetings,
  fetchReporteeEvaluation,
  saveManagerComments,
} from '../lib/managerApi'
import type {
  ManagerCommentsPartial,
  ManagerMeeting,
  ManagerMeetingMode,
  SelfEvaluationWire,
} from '../lib/types'

export function ManagerPage() {
  const { pathname } = useLocation()
  const section = pathname.endsWith('/meetings') ? 'meetings' : 'reviews'
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const { reportees, loaded, error } = useManagerReportees()

  return (
    <div className="manager-page">
      <div className="hero-page">
        <div className="hero-card brand-frame">
          <div className="hero-card__body">
            {error !== null ? (
              <p className="muted" role="alert">
                {error}
              </p>
            ) : null}
            {section === 'reviews' ? (
              <ReviewsSection
                reportees={reportees}
                loaded={loaded}
                onSchedule={(employeeId) =>
                  navigate(`/manager/meetings?employeeId=${encodeURIComponent(employeeId)}`)
                }
              />
            ) : (
              <MeetingsSection reportees={reportees} prefillEmployeeId={searchParams.get('employeeId')} />
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

// Reviews tab ----------------------------------------------------------------

const OPEN_MISSING = {
  detail: 'Open a review from the team list first.',
  code: 'review_not_open',
}

type DocumentResult =
  | { ok: true; data: SelfEvaluationWire }
  | { ok: false; detail: string; code: string }

function ReviewsSection({
  reportees,
  loaded,
  onSchedule,
}: {
  reportees: ReturnType<typeof useManagerReportees>['reportees']
  loaded: boolean
  onSchedule: (employeeId: string) => void
}): ReactNode {
  const [openId, setOpenId] = useState<string | null>(null)
  const [document, setDocument] = useState<SelfEvaluationWire | null>(null)
  const [docError, setDocError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (openId === null) return undefined
    let cancelled = false
    setBusy(true)
    void fetchReporteeEvaluation(openId).then((result: DocumentResult) => {
      if (cancelled) return
      setBusy(false)
      setDocument(result.ok ? result.data : null)
      setDocError(result.ok ? null : result.detail)
    })
    return () => {
      cancelled = true
    }
  }, [openId])

  const save = async (patch: ManagerCommentsPartial): Promise<{ ok: true } | { ok: false; detail: string }> => {
    if (openId === null) return { ok: false, detail: OPEN_MISSING.detail }
    setBusy(true)
    const result = await saveManagerComments(openId, patch)
    setBusy(false)
    if (result.ok) {
      setDocument(result.data)
      return { ok: true }
    }
    return { ok: false, detail: result.detail }
  }

  if (openId !== null && document !== null) {
    return (
      <ManagerSubmissionView
        key={`${openId}:${document.lastSavedAt ?? ''}`}
        data={document}
        busy={busy}
        onBack={() => setOpenId(null)}
        onSchedule={onSchedule}
        onSave={save}
      />
    )
  }
  if (!loaded) {
    return (
      <div className="table__empty" role="status">
        <span aria-hidden="true">Loading your team …</span>
      </div>
    )
  }
  return (
    <>
      <ReporteesBoard
        reportees={reportees}
        onOpen={(employeeId) => setOpenId(employeeId)}
        onSchedule={onSchedule}
      />
      {openId !== null && docError !== null ? (
        <p className="muted" role="alert">
          {docError}
        </p>
      ) : null}
    </>
  )
}

// Meetings tab ---------------------------------------------------------------

type MeetingsLoad =
  | { ok: true; meetings: readonly ManagerMeeting[] }
  | { ok: false; detail: string; code: string }

type MeetingsResult =
  | { ok: true; meeting: ManagerMeeting }
  | { ok: false; detail: string; code: string }

function MeetingsSection({
  reportees,
  prefillEmployeeId,
}: {
  reportees: ReturnType<typeof useManagerReportees>['reportees']
  prefillEmployeeId: string | null
}): ReactNode {
  const [meetings, setMeetings] = useState<readonly ManagerMeeting[]>([])
  const [loaded, setLoaded] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const loadSchedule = useCallback((): void => {
    void fetchManagerMeetings().then((result: MeetingsLoad) => {
      setLoaded(true)
      if (result.ok) setMeetings(result.meetings)
    })
  }, [])

  useEffect(() => {
    loadSchedule()
  }, [loadSchedule])

  const create = async (draft: {
    employeeId: string
    startsAt: string
    endsAt: string
    mode: ManagerMeetingMode
    title: string
    note: string
  }): Promise<void> => {
    setBusy(true)
    setCreateError(null)
    const result: MeetingsResult = await createManagerMeeting(draft)
    setBusy(false)
    if (result.ok) {
      loadSchedule()
    } else {
      setCreateError(result.detail)
    }
  }

  const cancel = (meetingId: number): void => {
    void cancelManagerMeeting(meetingId).then(loadSchedule)
  }

  return (
    <div className="page-stack">
      <MeetingScheduler
        reportees={reportees}
        prefillEmployeeId={prefillEmployeeId}
        busy={busy}
        error={createError}
        onCreate={create}
      />
      <MeetingList meetings={meetings} loaded={loaded} busy={busy} onCancel={cancel} />
    </div>
  )
}
