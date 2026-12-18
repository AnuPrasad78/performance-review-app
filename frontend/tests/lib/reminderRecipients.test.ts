import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchReminderRecipients } from '../../src/lib/api'

function respond(body: unknown, status = 200) {
  const calls: string[] = []
  const stub = vi.fn(async (input: RequestInfo | URL) => {
    calls.push(String(input))
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    })
  })
  vi.stubGlobal('fetch', stub)
  return calls
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('fetchReminderRecipients', () => {
  it('asks with the board filters but never the page slice', async () => {
    const calls = respond({ employeeIds: ['EMP-1', 'EMP-2'] })

    const result = await fetchReminderRecipients({
      status: 'self_evaluation_open',
      search: 'load',
      page: 7,
      pageSize: 50,
    })

    expect(result).toEqual({ ok: true, employeeIds: ['EMP-1', 'EMP-2'] })
    const url = new URL(calls[0] ?? '', 'http://portal.test')
    expect(url.pathname).toBe('/api/evaluations/reminder-recipients')
    expect(url.searchParams.get('status')).toBe('self_evaluation_open')
    expect(url.searchParams.get('search')).toBe('load')
    expect(url.searchParams.has('page')).toBe(false)
    expect(url.searchParams.has('pageSize')).toBe(false)
  })

  it('reads a refusal as its envelope', async () => {
    respond({ detail: 'Admins only.', code: 'forbidden' }, 403)

    const result = await fetchReminderRecipients({ status: 'all', page: 1 })

    expect(result).toEqual({ ok: false, detail: 'Admins only.', code: 'forbidden' })
  })
})
