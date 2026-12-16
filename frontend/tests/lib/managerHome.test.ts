import { beforeEach, describe, expect, it, vi } from 'vitest'

const { fetchManagerStatusMock } = vi.hoisted(() => ({
  fetchManagerStatusMock: vi.fn(),
}))

vi.mock('../../src/lib/managerApi', async (importOriginal) => ({
  ...(await importOriginal()),
  fetchManagerStatus: fetchManagerStatusMock,
}))

import { resolveEmployeeHome } from '../../src/lib/managerHome'

describe('resolveEmployeeHome — the landing rule', () => {
  beforeEach(() => {
    fetchManagerStatusMock.mockResolvedValue({ ok: true, isManager: false })
  })

  it('lands an employee who is not a manager on the dashboard', async () => {
    await expect(resolveEmployeeHome()).resolves.toBe('/dashboard')
  })

  it('lands a reporting manager on the team board — the view is theirs from the cycle start, its actions merely locked until the window', async () => {
    fetchManagerStatusMock.mockResolvedValue({ ok: true, isManager: true })
    await expect(resolveEmployeeHome()).resolves.toBe('/manager/reviews')
  })

  it('fails closed to the dashboard when the roster probe cannot answer', async () => {
    fetchManagerStatusMock.mockResolvedValue({
      ok: false,
      detail: 'The manager view is unavailable.',
      code: 'manager_unavailable',
    })
    await expect(resolveEmployeeHome()).resolves.toBe('/dashboard')
  })
})
