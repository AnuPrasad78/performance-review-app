import { describe, expect, it } from 'vitest'
import { daysUntilDeadlineUtc, formatIsoDateRange } from '../../src/lib/dates'

/** The countdown is judged on the UTC clock so every timezone sees the same
    number; these cases pin the rounding rules in UTC terms. */
const NOW = new Date('2027-01-10T12:00:00Z')

describe('daysUntilDeadlineUtc', () => {
  it('counts whole days up', () => {
    expect(daysUntilDeadlineUtc('2027-01-11T12:00:00Z', NOW)).toBe(1)
    expect(daysUntilDeadlineUtc('2027-01-15T12:00:00Z', NOW)).toBe(5)
  })

  it('rounds a partial day up to the next whole day', () => {
    // Three hours remain — still phrased as one closing day.
    expect(daysUntilDeadlineUtc('2027-01-10T15:00:00Z', NOW)).toBe(1)
  })

  it('reads an already passed deadline as 0 (the flag decides the screen, not this number)', () => {
    expect(daysUntilDeadlineUtc('2027-01-09T00:00:00Z', NOW)).toBe(0)
  })

  it('reads an unparseable deadline as 0', () => {
    expect(daysUntilDeadlineUtc('not-a-date', NOW)).toBe(0)
  })
})

describe('formatIsoDateRange', () => {
  it('drops the month and year of the second date inside one month', () => {
    expect(formatIsoDateRange('2026-01-01', '2026-01-15')).toBe('Jan. 1–15, 2026')
  })

  it('keeps both months across months of one year', () => {
    expect(formatIsoDateRange('2026-01-01', '2026-12-31')).toBe('Jan. 1–Dec. 31, 2026')
  })

  it('spells March through July on either side of the dash', () => {
    expect(formatIsoDateRange('2027-03-01', '2027-07-15')).toBe('March 1–July 15, 2027')
  })

  it('falls back to two single dates across year boundaries', () => {
    expect(formatIsoDateRange('2026-12-15', '2027-01-10')).toBe('Dec. 15, 2026 to Jan. 10, 2027')
  })
})
