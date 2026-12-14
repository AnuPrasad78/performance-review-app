import { describe, expect, it } from 'vitest'
import { managerWindowOpen } from '../../src/lib/managerWindow'

describe('managerWindowOpen', () => {
  it('opens on the start date itself', () => {
    expect(managerWindowOpen({ managerReviewStart: '2026-02-01' }, '2026-02-01')).toBe(true)
  })

  it('stays open past the end date — HR release follows the window', () => {
    expect(managerWindowOpen({ managerReviewStart: '2026-02-01' }, '2027-12-31')).toBe(true)
  })

  it('is closed the day before the start date', () => {
    expect(managerWindowOpen({ managerReviewStart: '2026-02-01' }, '2026-01-31')).toBe(false)
  })
})
