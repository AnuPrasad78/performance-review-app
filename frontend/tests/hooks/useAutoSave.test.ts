import { act, renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { useAutoSave } from '../../src/hooks/useAutoSave'
import type { SelfEvaluationApiResult, SelfEvaluationPartial } from '../../src/lib/types'

/** The perform seam never needs the ok wire shape here: every test counts
    requests, so a failing result keeps the harness a stub without dragging
    the whole SelfEvaluationWire fixture in. */
function makeHarness(): {
  perform: (payload: SelfEvaluationPartial) => Promise<SelfEvaluationApiResult>
  calls: SelfEvaluationPartial[]
  onSaved: (data: Extract<SelfEvaluationApiResult, { ok: true }>) => void
  onError: (detail: string) => void
} {
  const calls: SelfEvaluationPartial[] = []
  return {
    perform: async (payload) => {
      calls.push(payload)
      // A short stall so a drain is measurably IN FLIGHT — the hook's
      // while-dirty loop only re-saves when the wire is slow enough for a
      // second edit to land mid-request.
      await new Promise((resolve) => setTimeout(resolve, 30))
      return { ok: false, detail: 'stub', code: 'stub' }
    },
    calls,
    // The outcome assertions ride on `calls` and the flush return value;
    // the callbacks are satisfied with trivial readers.
    onSaved: () => {},
    onError: () => {},
  }
}

/** The ceiling is tested against a short real delay rather than the
    production 9s — real timers keep waitFor (microtask chains and React
    act flushes) honest, where vitest fake timers can stall it. */
const SHORT_MS = 60

function renderSave(harness: ReturnType<typeof makeHarness>, delayMs = 9000) {
  return renderHook(() =>
    useAutoSave({
      delayMs,
      currentPayload: () => ({}),
      // The payload is re-read at drain time; the stub is the shape contract,
      // the content assertions live in the page's save tests.
      perform: harness.perform,
      onSaved: (data) => harness.onSaved(data),
      onError: (detail) => harness.onError(detail),
    }),
  )
}

describe('useAutoSave — the boundary (settle) rule', () => {
  it('sends a pending edit exactly once, and a second settle adds nothing', async () => {
    const harness = makeHarness()
    const { result } = renderSave(harness)

    act(() => result.current.requestSave())
    act(() => result.current.settle())
    await waitFor(() => expect(harness.calls).toHaveLength(1))

    // The save consumed the dirty flag: leaving another untouched field
    // must not re-send anything.
    act(() => result.current.settle())
    // Flush the (empty) queued drain so a spurious second call surfaces.
    await waitFor(() => expect(harness.calls).toHaveLength(1))
  })

  it('sends nothing when no edit is pending', async () => {
    const harness = makeHarness()
    const { result } = renderSave(harness)

    act(() => result.current.settle())
    // Let the queued (empty) drain actually turn over; a microtask flush
    // through the event loop is what makes the no-op real, not the state.
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(harness.calls).toHaveLength(0)
  })

  it('flush still saves even when nothing is pending — the Save Draft contract', async () => {
    const harness = makeHarness()
    const { result } = renderSave(harness)

    let outcome: SelfEvaluationApiResult | null = null
    await act(async () => {
      outcome = await result.current.flush()
    })
    // The forced dirty flag is why the explicit button always speaks,
    // while a bare field blur stays silent.
    expect(harness.calls).toHaveLength(1)
    expect(outcome).toEqual({ ok: false, detail: 'stub', code: 'stub' })
  })
})

describe('useAutoSave — the ceiling rule', () => {
  it('the delay save still fires for an edit that never leaves its field', async () => {
    const harness = makeHarness()
    const { result } = renderSave(harness, SHORT_MS)

    act(() => result.current.requestSave())
    await waitFor(() => expect(harness.calls).toHaveLength(1))
  })

  it('a settle clears the pending ceiling — one save, never two', async () => {
    const harness = makeHarness()
    const { result } = renderSave(harness, SHORT_MS)

    act(() => result.current.requestSave())
    act(() => result.current.settle())
    await waitFor(() => expect(harness.calls).toHaveLength(1))

    // The timer requestSave armed would have saved again at the ceiling;
    // the settle drained the queue and disarmed it.
    await new Promise((resolve) => setTimeout(resolve, SHORT_MS * 3))
    expect(harness.calls).toHaveLength(1)
  })

  it('an edit landing mid-flight still saves before the loop rests', async () => {
    const harness = makeHarness()
    const { result } = renderSave(harness, SHORT_MS)

    act(() => result.current.requestSave())
    act(() => result.current.settle())
    // The push happens the moment the drain turns; the 30ms stall keeps
    // request one on the wire past this point.
    await waitFor(() => expect(harness.calls).toHaveLength(1))
    // NOW an edit lands mid-request, and another settle arrives. An edit
    // before the drain ever turns would simply coalesce into save one —
    // the change-coalescing rule already covers that, so mid-flight is
    // the case worth pinning: the drain's while-dirty loop re-saves.
    act(() => result.current.requestSave())
    act(() => result.current.settle())
    await waitFor(() => expect(harness.calls).toHaveLength(2))
  })
})
