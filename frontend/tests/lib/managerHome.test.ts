import { beforeEach, describe, expect, it, vi } from 'vitest'

const { fetchCycleSettingsMock, fetchManagerStatusMock } = vi.hoisted(() => ({
  fetchCycleSettingsMock: vi.fn(),
  fetchManagerStatusMock: vi.fn(),
}))

vi.mock('../../src/lib/api', async (importOriginal) => ({
  ...(await importOriginal()),
  fetchCycleSettings: fetchCycleSettingsMock,
}))

vi.mock('../../src/lib/managerApi', async (importOriginal) => ({
  ...(await importOriginal()),
  fetchManagerStatus: fetchManagerStatusMock,
}))

import { resolveEmployeeHome } from '../../src/lib/managerHome'

/** Wall-clock-proof cycle constants: the manager window long open / long
    ahead of "today". */
const OPEN_CYCLE = { ok: true, settings: { managerReviewStart: '2020-01-16' } }
const CLOSED_CYCLE = { ok: true, settings: { managerReviewStart: '2999-01-16' } }

describe('resolveEmployeeHome — the landing rule', () => {
  beforeEach(() => {
    fetchManagerStatusMock.mockResolvedValue({ ok: true, isManager: false })
    fetchCycleSettingsMock.mockResolvedValue(OPEN_CYCLE)
  })

  it('lands an employee who is not a manager on the dashboard', async () => {
    await expect(resolveEmployeeHome()).resolves.toBe('/dashboard')
    expect(fetchCycleSettingsMock).not.toHaveBeenCalled()
  })

  it('lands a reporting manager on the team board once the window has begun', async () => {
    fetchManagerStatusMock.mockResolvedValue({ ok: true, isManager: true })
    await expect(resolveEmployeeHome()).resolves.toBe('/manager/reviews')
  })

  it('keeps a manager on the dashboard before the window', async () => {
    fetchManagerStatusMock.mockResolvedValue({ ok: true, isManager: true })
    fetchCycleSettingsMock.mockResolvedValue(CLOSED_CYCLE)
    await expect(resolveEmployeeHome()).resolves.toBe('/dashboard')
  })

  it('fails closed to the dashboard when the roster probe cannot answer', async () => {
    fetchManagerStatusMock.mockResolvedValue({
      ok: false,
      detail: 'The manager view is unavailable.',
      code: 'manager_unavailable',
    })
    await expect(resolveEmployeeHome()).resolves.toBe('/dashboard')
  })

  it('fails closed to the dashboard when the cycle read cannot answer', async () => {
    fetchManagerStatusMock.mockResolvedValue({ ok: true, isManager: true })
    fetchCycleSettingsMock.mockResolvedValue({ ok: false, detail: 'x', code: 'y' })
    await expect(resolveEmployeeHome()).resolves.toBe('/dashboard')
  })
})
