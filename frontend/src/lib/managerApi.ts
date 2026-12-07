/** The Manager View's API client — one file because the manager view's calls
    are one concern; every shared seam (identity header, credentials, the
    envelope parsers, the review wire parser) is imported from api.ts rather
    than re-derived here. Cross-shape parsing follows the api.ts contract:
    the wire payload is only trusted field by field. */

import {
  API_BASE,
  CREDENTIALS,
  employeeFrom,
  envelopeFields,
  envelopeOf,
  identityHeaders,
  isRecord,
  reviewStatusFrom,
  selfEvaluationResponse,
} from './api'
import type {
  ManagerCommentsPartial,
  ManagerMeeting,
  ManagerMeetingCreateResult,
  ManagerMeetingMode,
  ManagerMeetingStatus,
  ManagerMeetingsResult,
  ManagerReporteesResult,
  ManagerStatusResult,
  ReviewStatusWire,
  SelfEvaluationApiResult,
} from './types'

const NETWORK_UNAVAILABLE = {
  detail: 'Could not reach the review API. Check that the backend is running.',
  code: 'network_error',
}

const MANAGER_UNAVAILABLE = {
  detail: 'The manager view is only available where the review API is running.',
  code: 'unsupported_environment',
}

function meetingModeOf(value: unknown): ManagerMeetingMode | null {
  return value === 'ONLINE' || value === 'IN_PERSON' ? value : null
}

function meetingFrom(value: unknown): ManagerMeeting | null {
  if (!isRecord(value)) return null
  const employee = employeeFrom(value.employee)
  if (employee === null) return null
  const mode = meetingModeOf(value.mode)
  if (
    typeof value.meetingId !== 'number' ||
    mode === null ||
    typeof value.startsAt !== 'string' ||
    typeof value.endsAt !== 'string'
  ) {
    return null
  }
  return {
    meetingId: value.meetingId,
    employee,
    startsAt: value.startsAt,
    endsAt: value.endsAt,
    mode,
    title: typeof value.title === 'string' ? value.title : '',
    note: typeof value.note === 'string' ? value.note : '',
    status: value.status === 'CANCELLED' ? 'CANCELLED' : 'SCHEDULED',
  }
}

export async function fetchManagerReportees(): Promise<ManagerReporteesResult> {
  let response: Response
  try {
    response = await fetch(`${API_BASE}/api/manager/reportees`, {
      headers: identityHeaders(),
      credentials: CREDENTIALS,
    })
  } catch {
    return { ok: false, ...NETWORK_UNAVAILABLE }
  }
  const parsed = await envelopeOf(response)
  if (parsed === null) return { ok: false, ...MANAGER_UNAVAILABLE }
  if (!response.ok) return { ok: false, ...envelopeFields(parsed) }
  if (!Array.isArray(parsed.reportees)) return { ok: false, ...MANAGER_UNAVAILABLE }
  const reportees = parsed.reportees.flatMap((entry: unknown) => {
    const one = reviewStatusFrom(entry)
    return one !== null ? [one] : []
  }) as ReviewStatusWire[]
  return { ok: true, reportees }
}

/** GET /api/manager/status — the route shell's gate probe. FALSE is a real
    answer (a signed-in employee who is not a reporting manager); only an
    unreachable API refuses the question. */
export async function fetchManagerStatus(): Promise<ManagerStatusResult> {
  let response: Response
  try {
    response = await fetch(`${API_BASE}/api/manager/status`, {
      headers: identityHeaders(),
      credentials: CREDENTIALS,
    })
  } catch {
    return { ok: false, ...NETWORK_UNAVAILABLE }
  }
  const parsed = await envelopeOf(response)
  if (parsed === null) return { ok: false, ...MANAGER_UNAVAILABLE }
  if (!response.ok) return { ok: false, ...envelopeFields(parsed) }
  if (typeof parsed.isManager !== 'boolean') return { ok: false, ...MANAGER_UNAVAILABLE }
  return { ok: true, isManager: parsed.isManager }
}

export async function fetchReporteeEvaluation(
  employeeId: string,
): Promise<SelfEvaluationApiResult> {
  let response: Response
  try {
    response = await fetch(
      `${API_BASE}/api/manager/reportees/${encodeURIComponent(employeeId)}/evaluation`,
      { headers: identityHeaders(), credentials: CREDENTIALS },
    )
  } catch {
    return { ok: false, ...NETWORK_UNAVAILABLE }
  }
  return selfEvaluationResponse(response)
}

export async function saveManagerComments(
  employeeId: string,
  patch: ManagerCommentsPartial,
): Promise<SelfEvaluationApiResult> {
  let response: Response
  try {
    response = await fetch(
      `${API_BASE}/api/manager/reportees/${encodeURIComponent(employeeId)}/manager-comments`,
      {
        method: 'PATCH',
        credentials: CREDENTIALS,
        headers: { 'Content-Type': 'application/json', ...identityHeaders() },
        body: JSON.stringify(patch),
      },
    )
  } catch {
    return { ok: false, ...NETWORK_UNAVAILABLE }
  }
  return selfEvaluationResponse(response)
}

/** GET /api/manager/meetings — the manager's upcoming schedule, ascending. */
export async function fetchManagerMeetings(): Promise<ManagerMeetingsResult> {
  let response: Response
  try {
    response = await fetch(`${API_BASE}/api/manager/meetings`, {
      headers: identityHeaders(),
      credentials: CREDENTIALS,
    })
  } catch {
    return { ok: false, ...NETWORK_UNAVAILABLE }
  }
  const parsed = await envelopeOf(response)
  if (parsed === null) return { ok: false, ...MANAGER_UNAVAILABLE }
  if (!response.ok) return { ok: false, ...envelopeFields(parsed) }
  if (!Array.isArray(parsed.meetings)) return { ok: false, ...MANAGER_UNAVAILABLE }
  const meetings = parsed.meetings.flatMap((entry: unknown) => {
    const one = meetingFrom(entry)
    return one !== null ? [one] : []
  })
  return { ok: true, meetings }
}

export async function createManagerMeeting(draft: {
  employeeId: string
  startsAt: string
  endsAt: string
  mode: ManagerMeetingMode
  title: string
  note: string
}): Promise<ManagerMeetingCreateResult> {
  let response: Response
  try {
    response = await fetch(`${API_BASE}/api/manager/meetings`, {
      method: 'POST',
      credentials: CREDENTIALS,
      headers: { 'Content-Type': 'application/json', ...identityHeaders() },
      body: JSON.stringify(draft),
    })
  } catch {
    return { ok: false, ...NETWORK_UNAVAILABLE }
  }
  const parsed = await envelopeOf(response)
  if (parsed === null) return { ok: false, ...MANAGER_UNAVAILABLE }
  if (!response.ok) {
    return { ok: false, ...envelopeFields(parsed) }
  }
  const meeting = meetingFrom(parsed)
  if (meeting === null) return { ok: false, ...MANAGER_UNAVAILABLE }
  return { ok: true, meeting }
}

export async function cancelManagerMeeting(
  meetingId: number,
): Promise<ManagerMeetingCreateResult> {
  let response: Response
  try {
    response = await fetch(`${API_BASE}/api/manager/meetings/${meetingId}/cancel`, {
      method: 'POST',
      credentials: CREDENTIALS,
      headers: identityHeaders(),
    })
  } catch {
    return { ok: false, ...NETWORK_UNAVAILABLE }
  }
  const parsed = await envelopeOf(response)
  if (parsed === null) return { ok: false, ...MANAGER_UNAVAILABLE }
  if (!response.ok) return { ok: false, ...envelopeFields(parsed) }
  const meeting = meetingFrom(parsed)
  if (meeting === null) return { ok: false, ...MANAGER_UNAVAILABLE }
  return { ok: true, meeting }
}

/** Narrow keep-alive export of the status word type the list renders. */
export type { ManagerMeetingStatus }
