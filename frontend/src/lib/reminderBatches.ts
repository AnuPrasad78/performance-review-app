import type {
  NotifyRemindersResult,
  NotifySummary,
  ScheduleRemindersResult,
  ScheduledReminder,
} from './types'

/** Per-request ceiling of the reminder endpoints. Mirrors
    MAX_REMINDER_RECIPIENTS in backend/app/services/notify.py, which stays
    authoritative and refuses a larger request; this copy only lets the page
    split a big selection instead of sending one the server must refuse. */
export const MAX_REMINDERS_PER_REQUEST = 500

export function inBatches<T>(items: readonly T[], size: number = MAX_REMINDERS_PER_REQUEST): T[][] {
  const batches: T[][] = []
  for (let start = 0; start < items.length; start += size) {
    batches.push(items.slice(start, start + size))
  }
  return batches
}

export type BatchProgress = (sentSoFar: number, total: number) => void

/** A stopped run still says what went out: `sent` covers the batches that
    finished (null when none did), `unsentIds` every id never handed over. */
export type BatchedSendResult =
  | { ok: true; summary: NotifySummary }
  | { ok: false; detail: string; code: string; sent: NotifySummary | null; unsentIds: string[] }

function combined(left: NotifySummary | null, right: NotifySummary): NotifySummary {
  if (left === null) return right
  return {
    reviewYear: left.reviewYear,
    deadline: left.deadline,
    sentCount: left.sentCount + right.sentCount,
    failedCount: left.failedCount + right.failedCount,
    skipped: [...left.skipped, ...right.skipped],
  }
}

/** Sends the selection one request-sized batch after another — sequential,
    because the server already paces each batch to the mailbox's limit and a
    parallel second batch would only queue behind it. A refused or failed
    batch stops the run: nothing after it is sent, so the admin can retry
    exactly the remainder. */
export async function sendRemindersInBatches(
  employeeIds: readonly string[],
  send: (payload: { employeeIds: string[] }) => Promise<NotifyRemindersResult>,
  onProgress?: BatchProgress,
): Promise<BatchedSendResult> {
  let summary: NotifySummary | null = null
  let handedOver = 0
  for (const batch of inBatches(employeeIds)) {
    onProgress?.(handedOver, employeeIds.length)
    const result = await send({ employeeIds: batch })
    if (!result.ok) {
      return {
        ok: false,
        detail: result.detail,
        code: result.code,
        sent: summary,
        unsentIds: employeeIds.slice(handedOver),
      }
    }
    summary = combined(summary, result.summary)
    handedOver += batch.length
  }
  onProgress?.(handedOver, employeeIds.length)
  if (summary === null) {
    return { ok: false, detail: 'Select at least one employee.', code: 'selection_empty', sent: null, unsentIds: [] }
  }
  return { ok: true, summary }
}

export type BatchedScheduleResult =
  | { ok: true; reminders: ScheduledReminder[] }
  | { ok: false; detail: string; code: string; reminders: ScheduledReminder[]; unsentIds: string[] }

/** One scheduled promise per request-sized batch, all at the same moment. */
export async function scheduleRemindersInBatches(
  employeeIds: readonly string[],
  scheduledAt: string,
  schedule: (payload: { employeeIds: string[]; scheduledAt: string }) => Promise<ScheduleRemindersResult>,
): Promise<BatchedScheduleResult> {
  const reminders: ScheduledReminder[] = []
  let handedOver = 0
  for (const batch of inBatches(employeeIds)) {
    const result = await schedule({ employeeIds: batch, scheduledAt })
    if (!result.ok) {
      return {
        ok: false,
        detail: result.detail,
        code: result.code,
        reminders,
        unsentIds: employeeIds.slice(handedOver),
      }
    }
    reminders.push(result.reminder)
    handedOver += batch.length
  }
  return { ok: true, reminders }
}
