/** ISO date (YYYY-MM-DD) of today, local. */
export function todayIsoDate(): string {
  const now = new Date()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${now.getFullYear()}-${month}-${day}`
}

/** Month labels of the company date standard ("MON. DD, YYYY"): three-letter
    abbreviations with a period, except the short months March–July, which
    stay full words. Used as-is — a bare label already carries its period. */
export const MONTHS = ['Jan.', 'Feb.', 'March', 'April', 'May', 'June', 'July', 'Aug.', 'Sep.', 'Oct.', 'Nov.', 'Dec.'] as const

/** "2027-01-15" → "Jan. 15, 2027". Falls back to the raw input when not a date. */
export function formatIsoDate(isoDate: string): string {
  const parsed = new Date(isoDate + 'T00:00:00')
  if (Number.isNaN(parsed.getTime())) return isoDate
  return `${MONTHS[parsed.getMonth()]} ${parsed.getDate()}, ${parsed.getFullYear()}`
}

/** Whole days left before the deadline instant, UTC-clock based so every
    timezone sees the same number. `nowUtc` is injected so the caller (and
    tests) control the reading; the clock hook supplies a live value. A
    deadline later today still rounds up to 1 — "the form will close in
    0 days" is never a useful sentence, and open-vs-closed comes from the
    server's deadlinePassed flag, not this number. */
export function daysUntilDeadlineUtc(deadlineInstant: string, nowUtc: Date): number {
  const deadline = new Date(deadlineInstant)
  if (Number.isNaN(deadline.getTime())) return 0
  const msRemaining = deadline.getTime() - nowUtc.getTime()
  if (msRemaining <= 0) return 0
  return Math.max(1, Math.ceil(msRemaining / 86_400_000))
}

/** Wire acceptance: the deadline must be an instant with a time part, not a
    bare date — a bare date is a legacy/unparsed value, not a close moment. */
export function isIsoInstant(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}T\d{2}/.test(value) && !Number.isNaN(new Date(value).getTime())
}

/** Wire acceptance for bare calendar dates (YYYY-MM-DD), e.g. the goal
    submission deadline the backend stores as a date column. */
export function isIsoDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(new Date(value + 'T00:00:00').getTime())
}

/** An ISO instant to "Nov. 26, 2026, 10:42 AM" in local time — the single
    formatter for the "Last saved at / Auto saved at" copy. Falls back to
    the raw input when not parseable, like formatIsoDate does. */
export function formatInstant(iso: string): string {
  const parsed = new Date(iso)
  if (Number.isNaN(parsed.getTime())) return iso
  const clock = parsed
    .toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    .toLowerCase()
  return `${MONTHS[parsed.getMonth()]} ${parsed.getDate()}, ${parsed.getFullYear()}, ${clock}`
}

/** The company range standard: "MON. DD–DD, YYYY" inside one month
    ("Jan. 1–15, 2026"), "MON. DD–MON. DD, YYYY" across months of one year
    ("Jan. 1–Dec. 31, 2026"). A range spanning two years is outside the
    standard, so it falls back to the two single dates joined with " to ". */
export function formatIsoDateRange(startIso: string, endIso: string): string {
  const start = new Date(startIso + 'T00:00:00')
  const end = new Date(endIso + 'T00:00:00')
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return `${formatIsoDate(startIso)} to ${formatIsoDate(endIso)}`
  }
  if (start.getFullYear() !== end.getFullYear()) {
    return `${formatIsoDate(startIso)} to ${formatIsoDate(endIso)}`
  }
  const year = start.getFullYear()
  const span = `${MONTHS[end.getMonth()]} ${end.getDate()}, ${year}`
  if (start.getMonth() !== end.getMonth()) return `${MONTHS[start.getMonth()]} ${start.getDate()}–${span}`
  return `${MONTHS[start.getMonth()]} ${start.getDate()}–${end.getDate()}, ${year}`
}

