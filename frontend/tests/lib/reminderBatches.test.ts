import { describe, expect, it, vi } from 'vitest'
import {
  MAX_REMINDERS_PER_REQUEST,
  inBatches,
  scheduleRemindersInBatches,
  sendRemindersInBatches,
} from '../../src/lib/reminderBatches'
import type { NotifyRemindersResult, ScheduleRemindersResult } from '../../src/lib/types'

const ids = (count: number): string[] =>
  Array.from({ length: count }, (_, index) => `EMP-${String(index + 1).padStart(4, '0')}`)

function accepted(employeeIds: string[]): NotifyRemindersResult {
  return {
    ok: true,
    summary: {
      reviewYear: 2026,
      deadline: '2027-01-15T23:59:00Z',
      sentCount: employeeIds.length - 1,
      failedCount: 1,
      skipped: [{ employeeId: employeeIds[0] ?? '', email: '', name: '', reason: 'already_submitted' }],
    },
  }
}

describe('reminder batches', () => {
  it('mirrors the backend ceiling of 500 recipients per request', () => {
    expect(MAX_REMINDERS_PER_REQUEST).toBe(500)
  })

  it('splits a selection into request-sized batches, order kept', () => {
    const batches = inBatches(ids(1200))

    expect(batches.map((batch) => batch.length)).toEqual([500, 500, 200])
    expect(batches.flat()).toEqual(ids(1200))
    expect(inBatches(ids(500))).toHaveLength(1)
  })

  it('sends 900 as 500 then 400 and adds the read-backs together', async () => {
    const send = vi.fn(async (payload: { employeeIds: string[] }) => accepted(payload.employeeIds))
    const progress = vi.fn()

    const result = await sendRemindersInBatches(ids(900), send, progress)

    expect(send.mock.calls.map(([payload]) => payload.employeeIds.length)).toEqual([500, 400])
    expect(result).toEqual({
      ok: true,
      summary: expect.objectContaining({ sentCount: 898, failedCount: 2 }),
    })
    if (result.ok) expect(result.summary.skipped).toHaveLength(2)
    expect(progress.mock.calls).toEqual([[0, 900], [500, 900], [900, 900]])
  })

  it('stops at a refused batch and names exactly the unsent remainder', async () => {
    const send = vi
      .fn<(payload: { employeeIds: string[] }) => Promise<NotifyRemindersResult>>()
      .mockImplementationOnce(async (payload) => accepted(payload.employeeIds))
      .mockResolvedValueOnce({ ok: false, detail: 'The network is unavailable.', code: 'network_unavailable' })

    const result = await sendRemindersInBatches(ids(1200), send)

    expect(send).toHaveBeenCalledTimes(2)
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.sent?.sentCount).toBe(499)
      expect(result.unsentIds).toEqual(ids(1200).slice(500))
      expect(result.detail).toBe('The network is unavailable.')
    }
  })

  it('reports nothing sent when the first batch is refused', async () => {
    const send = vi.fn(async () => ({ ok: false as const, detail: 'Refused.', code: 'x' }))

    const result = await sendRemindersInBatches(ids(10), send)

    expect(result).toEqual({ ok: false, detail: 'Refused.', code: 'x', sent: null, unsentIds: ids(10) })
  })

  it('schedules one promise per batch at the same moment', async () => {
    let nextId = 1
    const schedule = vi.fn(
      async (payload: { employeeIds: string[]; scheduledAt: string }): Promise<ScheduleRemindersResult> => ({
        ok: true,
        reminder: {
          id: nextId++,
          scheduledAt: payload.scheduledAt,
          adminEmail: 'admin@emids.com',
          employeeCount: payload.employeeIds.length,
          status: 'pending',
          sentSummary: null,
        },
      }),
    )

    const result = await scheduleRemindersInBatches(ids(700), '2027-01-10T04:30:00.000Z', schedule)

    expect(schedule.mock.calls.map(([payload]) => [payload.employeeIds.length, payload.scheduledAt])).toEqual([
      [500, '2027-01-10T04:30:00.000Z'],
      [200, '2027-01-10T04:30:00.000Z'],
    ])
    expect(result.ok && result.reminders.map((reminder) => reminder.employeeCount)).toEqual([500, 200])
  })
})
