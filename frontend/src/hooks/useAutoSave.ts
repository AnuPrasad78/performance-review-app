import { useEffect, useRef, useState } from 'react'

/** The pause ceiling every review editor shares — the employee
    self-evaluation and the manager review both read this one number. One
    constant by rule: two editors carrying two timers would be a visible
    inconsistency waiting to drift. */
export const AUTO_SAVE_DELAY_MS = 9000

/** Pausing auto-save for a review editor.

The rules that make auto-save safe rather than merely eager:

- Serialization: a save issues only when no request is in flight, so a field
  can never be overwritten by an *older* snapshot arriving last (the classic
  last-write-wins trap of naive autosaves).
- Change-coalescing: edits during the pause window or mid-flight only set the
  dirty flag; nothing is sent until the current drain point. The payload is
  always built **at send time** from the caller's latest state, never captured
  at trigger time.
- Flush points: `flush()` (the explicit button, and Submit) drains a pending
  save immediately and resolves after any in-flight save finishes, so a
  submit never races its own preamble. Unmounting flushes too as a
  best-effort final save.
- Boundary saves: `settle()` (field blur, section navigation) drains the
  queue like flush but WITHOUT forcing the dirty flag — the pending check
  inside `drain()` decides, so tabbing through an untouched field sends
  nothing. Callers pass `settle` as the blur handler and call it in the
  navigation handlers too, because focus may already sit elsewhere when
  navigation runs (keyboard shortcut, synthetic activation).
- The pause timer is only a CEILING: `requestSave` re-arms it as always, but
  a settled save clears it, so the timer fires only for edits that never
  left their field. It is the backstop for "typed, then closed the tab". */

interface AutoSaveOptions<P, R extends { ok: boolean }> {
  delayMs: number
  /** Built at send time so the payload always reflects the newest draft. */
  currentPayload: () => P
  perform: (payload: P) => Promise<R>
  onSaved: (result: Extract<R, { ok: true }>) => void
  onError: (detail: string) => void
}

export function useAutoSave<P, R extends { ok: boolean }>(options: AutoSaveOptions<P, R>): {
  requestSave: () => void
  settle: () => void
  /** Save now (if anything is pending) and drain any in-flight save;
      returns the outcome of the last save this flush performed. */
  flush: () => Promise<R | null>
  saving: boolean
} {
  // The callbacks are read through currentOptions at send time, so only the
  // frozen delay is destructured — the rest would be unused locals.
  const { delayMs } = options
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const dirty = useRef(false)
  const inFlight = useRef(false)
  const [saving, setSaving] = useState(false)
  const currentOptions = useRef(options)
  currentOptions.current = options

  /** The serial drain: every run queues behind the previous one, so flushes
      that arrive mid-save wait for the whole loop, not just the in-flight
      request. */
  const work = useRef<Promise<R | null>>(Promise.resolve(null))

  const clearTimer = (): void => {
    if (timer.current !== null) {
      clearTimeout(timer.current)
      timer.current = null
    }
  }

  const queueRun = (): Promise<R | null> => {
    const next = work.current.catch(() => null).then(() => drain())
    work.current = next
    return next
  }

  async function drain(): Promise<R | null> {
    if (inFlight.current || !dirty.current) return null
    let last: R | null = null
    // A change during a request re-arms immediately: the drain continues.
    while (dirty.current) {
      inFlight.current = true
      setSaving(true)
      const payload = currentOptions.current.currentPayload()
      dirty.current = false
      const result = await currentOptions.current.perform(payload)
      inFlight.current = false
      last = result
      if (result.ok) {
        currentOptions.current.onSaved(result as Extract<R, { ok: true }>)
      } else {
        currentOptions.current.onError((result as unknown as { detail: string }).detail)
      }
    }
    setSaving(false)
    return last
  }

  /** Mark content changed and arm the ceiling save. Nothing leaves the
      field while it keeps focus and no settle/flush point is hit — the
      timeout is the worst case for an edit that never sees a boundary. */
  const requestSave = (): void => {
    dirty.current = true
    clearTimer()
    if (!inFlight.current) timer.current = setTimeout(() => void queueRun(), delayMs)
  }

  /** The boundary save: drain whatever is pending, but only if an edit is
      actually pending — unlike flush() this never forces the dirty flag,
      so a blur (or a navigation click) over an untouched form sends nothing. */
  const settle = (): void => {
    clearTimer()
    void queueRun()
  }

  /** Save now (if anything is pending) and drain any in-flight save;
      returns the outcome of the last save this flush performed. */
  const flush = (): Promise<R | null> => {
    clearTimer()
    dirty.current = true
    return queueRun()
  }

  useEffect(() => {
    // Best-effort final save on unmount; an in-flight request completes alone.
    return () => {
      clearTimer()
      if (dirty.current && !inFlight.current) {
        dirty.current = false
        void drain()
      }
    }
  }, [])

  return { requestSave, settle, flush, saving }
}
