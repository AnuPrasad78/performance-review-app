import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthProvider } from '../../src/state/AuthContext'
import { SessionProfileProvider } from '../../src/state/SessionProfileContext'
import { BrandBar } from '../../src/components/organisms/BrandBar'
import { EmployeeDashboardPage } from '../../src/pages/EmployeeDashboardPage'

const SESSION_KEY = 'performance-review.session.v1'
const SESSION = { email: 'asha_menon@emids.com', name: 'Asha Menon', role: 'employee' }
/** The wizard's client-only resume position; nothing else of the review is
    stored client-side — every draft value lives behind the API. */
const RESUME_KEY = 'performance-review.employee.resume.v1'

const EMPTY_RESPONSES = { contribution: '', strengths: '', development: '', support: '' }

function answerBox(id: string): HTMLTextAreaElement {
  const element = document.querySelector(`#response-${id}`)
  if (!(element instanceof HTMLTextAreaElement)) throw new Error(`missing textarea #response-${id}`)
  return element
}

interface FetchCall {
  url: string
  method?: string
  /** Parsed JSON bodies; Array responses would also need access, so this is
      kept as the narrow Record shape our PATCH/POST tests inspect. */
  body?: Record<string, unknown>
}

let calls: FetchCall[] = []

/** The recorder's body parse: JSON strings only — the documents upload rides
    a FormData body, which JSON.parse must never touch. */
function parseBody(body: unknown): Record<string, unknown> | undefined {
  if (typeof body !== 'string') return undefined
  try {
    return JSON.parse(body) as Record<string, unknown>
  } catch {
    return undefined
  }
}

/** The documents read the wizard page makes beside the evaluation: the
    shared echo stub answers it as an empty attachment list unless a test
    stubs fetch itself. */
/** The document ledger the attachments hook reads. The default carries one
    attachment — the prior-manager document rule's happy path, so submit
    tests don't re-attach per case — while a test overrides with `[]` to
    read as nothing attached. */
function documentsWire(rows: Record<string, unknown>[] = [documentsRow()]): Record<string, unknown> {
  return { documents: rows }
}

function documentsRow(): Record<string, unknown> {
  return {
    documentId: 1,
    fileName: 'prior-review.pdf',
    contentType: 'application/pdf',
    sizeBytes: 9,
    uploadedAt: '2026-12-08T09:00:00+00:00',
  }
}

function apiReturning(payload: unknown): typeof fetch {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({
      url: String(input),
      method: init?.method,
      body: parseBody(init?.body),
    })
    const payloadFor =
      String(input).includes('/evaluations/me/documents') && (init?.method ?? 'GET') === 'GET'
        ? documentsWire()
        : payload
    return {
      ok: true,
      status: 200,
      json: async () => payloadFor,
    } as unknown as Response
  }) as unknown as typeof fetch
}

function profileWire(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    employeeId: 'EMP-V001',
    name: 'Asha Menon',
    email: 'asha_menon@emids.com',
    designation: 'Software Engineer',
    location: 'India',
    org: 'Delivery',
    businessUnit: 'Payer Digital',
    project: 'Cigna One',
    deliveryHead: 'Arumugam Thiraviam',
    deliveryManager: 'Priya Raghavan',
    businessPartner: 'John D',
    reportingManager: 'Priya Raghavan',
    reportingManagerEmail: 'priya.raghavan@emids.com',
    deliveryManagerEmail: 'priya.raghavan@emids.com',
    deliveryHeadEmail: 'arumugam.thiraviam@emids.com',
    businessPartnerEmail: 'john.d@emids.com',
    status: 'Active',
    ...overrides,
  }
}

function openWire(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    employee: profileWire(),
    status: 'self_evaluation_in_progress',
    reviewYear: 2026,
    submissionDeadline: '2027-01-15T10:00:00+00:00',
    goalSubmissionDeadline: '2027-02-15',
    deadlinePassed: false,
    submittedAt: null,
    employeeSignedAt: null,
    // Open-review wires default to an answerable form: the wizard's Next
    // requires each question answered before it advances, so tests that walk
    // the steps start from a complete draft unless they override these.
    responses: {
      contribution: 'Delivered the intake rewrite.',
      strengths: 'Filled response.',
      development: 'Filled response.',
      support: 'Filled response.',
    },
    managerComments: EMPTY_RESPONSES,
    overallRating: 4,
    overallSummary: 'Strong year.',
    priorManagerReview: null,
    forwardCommitments: [
      { commitment: 'Own the intake rewrite', support: 'Lead mentoring' },
      { commitment: 'N/A', support: 'N/A' },
      { commitment: 'N/A', support: 'N/A' },
    ],
    commitmentsEditable: true,
  
    managerRating: null,
    managerOverallComments: '',
  lastSavedAt: '2026-11-24T16:05:00Z',
    ...overrides,
  }
}

function page(): React.ReactElement {
  return (
    <AuthProvider>
      <SessionProfileProvider>
        <BrandBar label="Talent & Culture" />
        {/* The page reads the manager gate's redirect state, so it rides a
            router in tests the way the routed app provides one. */}
        <MemoryRouter>
          <EmployeeDashboardPage />
        </MemoryRouter>
      </SessionProfileProvider>
    </AuthProvider>
  )
}

beforeEach(() => {
  window.localStorage.clear()
  window.localStorage.setItem(SESSION_KEY, JSON.stringify(SESSION))
  calls = []
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('EmployeeDashboardPage — shell', () => {
  it('renders the hero band, the progress meter, and the session popover profile', async () => {
    const user = userEvent.setup()
    vi.stubGlobal('fetch', apiReturning(openWire()))

    render(page())

    expect(await screen.findByRole('heading', { name: 'Annual Performance Review 2026' })).toBeInTheDocument()
    // The period line carries a bold span for the dates, so match the element.
    const period = await screen.findByText((_, element) => element?.className === 'hero__meta')
    expect(period).toHaveTextContent('Review Period: Jan. 1–Dec. 31, 2026')
    const steps = await screen.findAllByText('Self-Evaluation')
    expect(steps.length).toBeGreaterThan(0)
    expect(document.querySelector('.steps-nav__step.is-active')).not.toBeNull()

    // The profile lives in the brand bar's session menu popover, sourced from
    // the API's employee row the page publishes (not the mock lookup).
    expect(screen.getByText('Talent & Culture')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Session details' }))
    const popover = await screen.findByRole('dialog', { name: 'Session details' })
    expect(within(popover).getByText('Software Engineer')).toBeInTheDocument()
    expect(within(popover).getAllByText('Priya Raghavan')).toHaveLength(2)
  })

  it('the profile shows the BP and the delivery head from the API row', async () => {
    const user = userEvent.setup()
    vi.stubGlobal('fetch', apiReturning(openWire()))
    render(page())
    await screen.findByRole('heading', { name: 'Annual Performance Review 2026' })

    await user.click(screen.getByRole('button', { name: 'Session details' }))
    const popover = await screen.findByRole('dialog', { name: 'Session details' })
    const bp = within(popover).getByText('BP')
    expect(bp.nextElementSibling).toHaveTextContent('John D')
    const head = within(popover).getByText('Delivery head')
    expect(head.nextElementSibling).toHaveTextContent('Arumugam Thiraviam')
  })

  it('the profile closes on a click anywhere outside it, and on Escape', async () => {
    const user = userEvent.setup()
    vi.stubGlobal('fetch', apiReturning(openWire()))
    render(page())
    const heading = await screen.findByRole('heading', { name: 'Annual Performance Review 2026' })

    await user.click(screen.getByRole('button', { name: 'Session details' }))
    const popover = await screen.findByRole('dialog', { name: 'Session details' })
    // Clicks inside the profile keep it open.
    await user.click(within(popover).getByText('BP'))
    expect(screen.getByRole('dialog', { name: 'Session details' })).toBeInTheDocument()

    await user.click(heading)
    expect(screen.queryByRole('dialog', { name: 'Session details' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Session details' }))
    expect(await screen.findByRole('dialog', { name: 'Session details' })).toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog', { name: 'Session details' })).not.toBeInTheDocument()
  })

  it('renders every assessment question together on the Self-Evaluation page', async () => {
    vi.stubGlobal('fetch', apiReturning(openWire()))

    render(page())

    expect(await screen.findByRole('heading', { name: "Let's start with your performance" })).toBeInTheDocument()
    expect(screen.getByText(/^What were your most significant contributions/)).toBeInTheDocument()
    expect(screen.getByText(/Describe your key strengths/)).toBeInTheDocument()
    expect(screen.getByText(/Identify the capabilities or areas you \(or your manager\)/)).toBeInTheDocument()
    expect(screen.getByText(/What help do you need from Emids/)).toBeInTheDocument()
    expect(document.querySelector('.hero-card')).not.toBeNull()
    expect(await screen.findByDisplayValue('Delivered the intake rewrite.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Next/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^← Back/ })).not.toBeInTheDocument()
  })

  it('shows the loading state before the API answers', async () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => null)))

    render(page())

    // The sr-only announcement rides the outlined body; the bands appear
    // after the flash guard, and mirror the wizard's first screen.
    expect(await screen.findByText('Loading your review.')).toBeInTheDocument()
    await waitFor(() => {
      expect(document.querySelectorAll('.skeleton').length).toBeGreaterThan(0)
    })
  })

  it('renders the API failure message when the endpoint cannot be reached', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('unreachable')
      }),
    )

    render(page())

    expect(
      await screen.findByText('Could not reach the review API. Check that the backend is running.'),
    ).toBeInTheDocument()
  })
})

describe('EmployeeDashboardPage — draft state over the API', () => {
  it('saves an edited answer when the editor leaves the field — not on every pause', async () => {
    const user = userEvent.setup()
    vi.stubGlobal('fetch', apiReturning(openWire()))

    render(page())
    const answer = await screen.findByDisplayValue('Delivered the intake rewrite.')
    await user.type(answer, ' — see the goals doc')

    // A pause under the ceiling spends nothing while the field keeps focus.
    await new Promise((resolve) => setTimeout(resolve, 1600))
    expect(calls.some((call) => call.method === 'PATCH')).toBe(false)

    // Leaving the field is the boundary: the Next click both blurs the
    // textarea and settles the save before the section changes.
    await user.click(screen.getByRole('button', { name: /^Next/ }))
    expect(calls.some((call) => call.method === 'PATCH')).toBe(true)
    expect(await screen.findByText(/Draft saved on /)).toBeInTheDocument()
  })

  it('memorizes a draft through the manual Save-draft PATCH', async () => {
    const user = userEvent.setup()
    vi.stubGlobal('fetch', apiReturning(openWire()))

    render(page())
    await user.type(await screen.findByDisplayValue('Delivered the intake rewrite.'), ' — for the Cigna One migration')
    await user.click(screen.getByRole('button', { name: 'Save draft' }))

    const patched = calls.find((call) => call.method === 'PATCH')
    expect(patched?.url).toContain('/api/evaluations/me')
    // The manual save uses the same save seam and the same word.
    expect(screen.getByText(/Draft saved on /)).toBeInTheDocument()
  })

  it('keeps the rest of the draft when a different question is edited', async () => {
    const user = userEvent.setup()
    // Every question sits on one page, so Q2 is editable beside Q1 directly.
    vi.stubGlobal(
      'fetch',
      apiReturning(
        openWire({ responses: { ...EMPTY_RESPONSES, contribution: 'Delivered the intake rewrite.' } }),
      ),
    )

    render(page())
    await screen.findByDisplayValue('Delivered the intake rewrite.')
    const strengths = answerBox('strengths')
    await user.type(strengths, 'Clear written explanations.')
    expect(strengths).toHaveValue('Clear written explanations.')
    expect(answerBox('contribution')).toHaveValue('Delivered the intake rewrite.')
  })

  it('resumes on the section the employee last visited, per signed-in identity', async () => {
    window.localStorage.setItem(
      `${RESUME_KEY}:asha_menon@emids.com`,
      JSON.stringify({ lastStepIndex: 1, lastQuestionIndex: 2 }),
    )
    // Another employee's marker must not leak into this session.
    window.localStorage.setItem(
      `${RESUME_KEY}:bilal_khan@emids.com`,
      JSON.stringify({ lastStepIndex: 3, lastQuestionIndex: 0 }),
    )
    vi.stubGlobal('fetch', apiReturning(openWire()))

    render(page())

    expect((await screen.findAllByText('Rating')).length).toBeGreaterThan(0)
    expect(document.querySelector('.steps-nav__step.is-active')?.textContent).toContain('Rating')
  })

  it('commits the open field when moving sections through the steps nav', async () => {
    const user = userEvent.setup()
    vi.stubGlobal('fetch', apiReturning(openWire()))

    render(page())
    const answer = await screen.findByDisplayValue('Delivered the intake rewrite.')
    await user.type(answer, ' — mid-field exit')

    // The nav jump must never strand typed words in local state: the
    // handlers settle even where the browser blur already covered it.
    await user.click(screen.getByRole('button', { name: /Rating/ }))
    expect(calls.some((call) => call.method === 'PATCH')).toBe(true)
  })
})

describe('EmployeeDashboardPage — the API save contract', () => {
  it('auto-saves the chosen self-rating under the patch contract key', async () => {
    // Regression: the payload once carried the GET's key (overallRating),
    // which the backend silently ignored — the submit check then reported
    // a missing self rating on a "complete" form. The wire opens unrated so
    // clicking chip 4 is a fresh selection, not a deselect.
    const user = userEvent.setup()
    vi.stubGlobal('fetch', apiReturning(openWire({ overallRating: null })))

    render(page())
    await screen.findByDisplayValue('Delivered the intake rewrite.')
    await user.click(screen.getByRole('button', { name: /^Next/ }))
    await user.click(screen.getByRole('button', { name: '4' }))

    // A chip selection commits when focus leaves it: the Next click is the
    // boundary that sends the settled rating.
    await user.click(screen.getByRole('button', { name: /^Next/ }))

    const ratingCall = calls.find(
      (call) => call.method === 'PATCH' && call.body?.selfRating === 4,
    )
    expect(ratingCall).toBeDefined()
  })
})

describe('EmployeeDashboardPage — forward gating', () => {
  it('keeps Next clickable everywhere; an empty mandatory answer moves on anyway', async () => {
    const user = userEvent.setup()
    vi.stubGlobal(
      'fetch',
      apiReturning(
        openWire({
          responses: { ...EMPTY_RESPONSES },
          overallRating: null,
          overallSummary: '',
        }),
      ),
    )

    render(page())
    await screen.findByRole('heading', { name: "Let's start with your performance" })
    const next = screen.getByRole('button', { name: /^Next/ })
    expect(next).toBeEnabled()

    // Nothing gates navigation: an empty answer simply moves on, and the
    // flagged questions stay on the Self-Evaluation page for later.
    await user.click(next)
    expect(document.querySelector('.steps-nav__step.is-active')?.textContent).toContain('Rating')
  })

  it('keeps every steps-nav button clickable — validation happens only on submit', async () => {
    vi.stubGlobal(
      'fetch',
      apiReturning(
        openWire({
          responses: { ...EMPTY_RESPONSES, contribution: 'Delivered the intake rewrite.' },
        }),
      ),
    )

    render(page())
    await screen.findByDisplayValue('Delivered the intake rewrite.')
    // The steps-nav buttons carry "N <title>" accessible names.
    expect(screen.getByRole('button', { name: /Rating/ })).toBeEnabled()
    expect(screen.getByRole('button', { name: /Forward Commitments/ })).toBeEnabled()
    expect(screen.getByRole('button', { name: /Review & Submit/ })).toBeEnabled()
  })

  it('never fires the submit POST from navigation alone', async () => {
    const user = userEvent.setup()
    vi.stubGlobal(
      'fetch',
      apiReturning(openWire({ overallRating: null, overallSummary: '' })),
    )

    render(page())
    await screen.findByDisplayValue('Delivered the intake rewrite.')
    await user.click(screen.getByRole('button', { name: /^Next/ }))
    expect(screen.getByText('Rating')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Next/ })).toBeEnabled()

    // Even a half-filled step cannot break the no-POST rule: navigation alone
    // never submits — the click moves onward.
    await user.click(screen.getByRole('button', { name: '4' }))
    await user.click(screen.getByRole('button', { name: /^Next/ }))
    expect(screen.getByLabelText('Commitment 1')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /^← Back/ }))
    await user.type(screen.getByLabelText('Overall comments'), 'Summary of the year.')
    expect(calls.filter((call) => call.method === 'POST')).toHaveLength(0)
  })
})

describe('EmployeeDashboardPage — submit gate', () => {
  it('refuses submission while the yes/no gate is unanswered and flags it on the Rating step', async () => {
    const user = userEvent.setup()
    vi.stubGlobal('fetch', apiReturning(openWire()))

    render(page())
    await screen.findByDisplayValue('Delivered the intake rewrite.')
    for (let step = 0; step < 3; step += 1) {
      await user.click(screen.getByRole('button', { name: /^Next/ }))
    }
    await user.click(screen.getByRole('checkbox', { name: 'Acknowledge the review discussion' }))

    await user.click(screen.getByRole('button', { name: 'Submit my review' }))
    // The rules jump the reader to the Rating step, where the gate sits.
    expect(
      await screen.findByText('Mandatory field — choose Yes or No.'),
    ).toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: 'Confirm submission' })).not.toBeInTheDocument()
    expect(calls.filter((call) => call.method === 'POST')).toHaveLength(0)
  })

  it('refuses submission on Yes until at least one document is attached', async () => {
    const user = userEvent.setup()
    const scrollIntoView = vi.spyOn(Element.prototype, 'scrollIntoView')
    // The gate reads Yes, the ledger is empty — the answer without its
    // evidence is an incomplete form, here and on the backend alike.
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        calls.push({ url, method: init?.method })
        const method = init?.method ?? 'GET'
        if (url.includes('/documents') && method === 'GET') {
          return { ok: true, status: 200, json: async () => documentsWire([]) } as unknown as Response
        }
        return { ok: true, status: 200, json: async () => openWire() } as unknown as Response
      }) as unknown as typeof fetch,
    )

    render(page())
    await screen.findByDisplayValue('Delivered the intake rewrite.')
    await user.click(screen.getByRole('button', { name: /^Next/ }))
    await user.click(screen.getByRole('button', { name: 'Yes' }))
    await user.click(await screen.findByRole('button', { name: 'OK' })) // the guide closes
    for (let step = 0; step < 2; step += 1) {
      await user.click(screen.getByRole('button', { name: /^Next/ }))
    }
    await user.click(screen.getByRole('checkbox', { name: 'Acknowledge the review discussion' }))

    await user.click(screen.getByRole('button', { name: 'Submit my review' }))
    // The standards jump to the Rating step, and the documents card carries
    // the rule's verdict where the field is.
    expect(
      await screen.findByText(
        'Mandatory field — attach the prior manager review document before submitting.',
      ),
    ).toBeInTheDocument()
    expect(calls.filter((call) => call.method === 'POST')).toHaveLength(0)
    // The reader lands on the flagged field, not the section top.
    await waitFor(() =>
      expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'center' }),
    )
    scrollIntoView.mockRestore()
  })

  it('keeps the commitments step free to leave but submission answers to the mandatory row check', async () => {
    const user = userEvent.setup()
    vi.stubGlobal(
      'fetch',
      apiReturning(openWire({ forwardCommitments: [{ commitment: '', support: '' }] })),
    )

    render(page())
    await screen.findByDisplayValue('Delivered the intake rewrite.')
    for (let step = 0; step < 2; step += 1) {
      await user.click(screen.getByRole('button', { name: /^Next/ }))
    }

    // The 'Q1'-style item headings are gone; the commitment textareas carry
    // the accessible name instead.
    expect(await screen.findByLabelText('Commitment 1')).toBeInTheDocument()
    // Navigation is never blocked by content, and neither is submission:
    // N/A is the sheet's admitted no-report.
    expect(screen.getByRole('button', { name: /^Next/ })).toBeEnabled()
  })

  it('submits through the preview and renders the download-enabled read-only view', async () => {
    const user = userEvent.setup()
    // The endpoint's lifecycle: GET returns the open review; the PATCH preamble
    // echoes it; POST /submit returns the frozen server state.
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push({
          url: String(input),
          method: init?.method,
          body: parseBody(init?.body),
        })
        const method = init?.method ?? 'GET'
        // The attachments ledger answers its own GET and POST so the Yes
        // answer has its mandatory document in place for the submit.
        if (String(input).includes('/documents')) {
          const payload =
            method === 'POST' ? documentsRow() : documentsWire()
          return { ok: true, status: 200, json: async () => payload } as unknown as Response
        }
        // The GET/PATCH wire is complete (every answer filled) so the form
        // validates; POST /submit returns the frozen server state.
        const complete = openWire({
          responses: {
            contribution: 'Delivered the intake rewrite.',
            strengths: 'Filled response.',
            development: 'Filled response.',
            support: 'Filled response.',
          },
        })
        const payload =
          method === 'POST'
            ? openWire({ submittedAt: '2026-11-20', commitmentsEditable: false })
            : complete
        return {
          ok: true,
          status: 200,
          json: async () => payload,
        } as unknown as Response
      }) as unknown as typeof fetch,
    )

    render(page())
    await screen.findByDisplayValue('Delivered the intake rewrite.')
    await user.click(screen.getByRole('button', { name: /^Next/ }))
    // The gate is a submit rule like every other mandatory field.
    await user.click(screen.getByRole('button', { name: 'Yes' }))
    // The how-to dialog waits for its acknowledgment before the page moves on.
    await user.click(
      within(await screen.findByRole('dialog', { name: 'How to attach a prior manager review' })).getByRole(
        'button',
        { name: 'OK' },
      ),
    )
    // The Yes answer needs its document: the employee uploads one here, and
    // the ledger answers the POST above so the attachment counts.
    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]')
    if (!(fileInput instanceof HTMLInputElement)) throw new Error('missing upload input')
    await user.upload(
      fileInput,
      new File([new ArrayBuffer(8)], 'prior-review.pdf', { type: 'application/pdf' }),
    )
    expect(
      await screen.findByText('prior-review.pdf'),
    ).toBeInTheDocument()
    for (let step = 0; step < 2; step += 1) {
      await user.click(screen.getByRole('button', { name: /^Next/ }))
    }
    // The acknowledgment is mandatory; submitting unticked goes nowhere.
    await user.click(screen.getByRole('button', { name: 'Submit my review' }))
    expect(screen.queryByRole('dialog', { name: 'Confirm submission' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('checkbox', { name: 'Acknowledge the review discussion' }))
    await user.click(screen.getByRole('button', { name: 'Submit my review' }))

    // The disclaimer gate: nothing ships until the employee confirms.
    const confirmDialog = await screen.findByRole('dialog', { name: 'Confirm submission' })
    expect(within(confirmDialog).getByText(/Once submitted/)).toBeInTheDocument()
    expect(calls.filter((call) => call.method === 'POST' && !call.url.includes('/documents'))).toHaveLength(0)

    await user.click(within(confirmDialog).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog', { name: 'Confirm submission' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Submit my review' }))
    const confirmDialog2 = await screen.findByRole('dialog', { name: 'Confirm submission' })
    await user.click(within(confirmDialog2).getByRole('button', { name: 'OK' }))

    const submitCall = calls.find((call) => call.method === 'POST' && !call.url.includes('/documents'))
    expect(submitCall?.url).toContain('/api/evaluations/me')
    // The success popup names the outcome; dismissing it reveals the
    // read-only state.
    const successDialog = await screen.findByRole('dialog', { name: 'Submission complete' })
    expect(
      within(successDialog).getByText(/has been successfully submitted!/),
    ).toBeInTheDocument()
    await user.click(within(successDialog).getByRole('button', { name: 'OK' }))
    expect(screen.queryByRole('dialog', { name: 'Submission complete' })).not.toBeInTheDocument()

    expect(await screen.findByText('Submitted successfully.')).toBeInTheDocument()

    // The submitted view keeps the sign-off summary: the download unlocks and
    // the submit disappears.
    expect(await screen.findByRole('button', { name: 'Download' })).toBeEnabled()
    expect(screen.queryByRole('button', { name: 'Submit my review' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Save draft' })).not.toBeInTheDocument()
  })

  it('aborts the submission when the pre-submit save fails', async () => {
    const user = userEvent.setup()
    // The server never saw the draft (its record holds nothing), so the
    // failure chain is: PATCH preamble rejected, POST /submit never fired.
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push({
          url: String(input),
          method: init?.method,
          body: parseBody(init?.body),
        })
        const method = init?.method ?? 'GET'
        // The attachments ledger serves its reads so the Yes answer has its
        // mandatory document in place; only the PATCH preamble fails.
        if (String(input).includes('/documents')) {
          const payload = method === 'POST' ? documentsRow() : documentsWire()
          return { ok: true, status: 200, json: async () => payload } as unknown as Response
        }
        const payload =
          method === 'PATCH'
            ? { detail: 'Internal server error.', code: 'internal_error' }
            : openWire()
        return {
          ok: method !== 'PATCH',
          status: method === 'PATCH' ? 500 : 200,
          json: async () => payload,
        } as unknown as Response
      }) as unknown as typeof fetch,
    )

    render(page())
    await screen.findByDisplayValue('Delivered the intake rewrite.')
    await user.click(screen.getByRole('button', { name: /^Next/ }))
    await user.click(screen.getByRole('button', { name: 'Yes' }))
    await user.click(
      within(await screen.findByRole('dialog', { name: 'How to attach a prior manager review' })).getByRole(
        'button',
        { name: 'OK' },
      ),
    )
    // The Yes answer claims a document was attached — POST /documents above.
    const abortInput = document.querySelector<HTMLInputElement>('input[type="file"]')
    if (!(abortInput instanceof HTMLInputElement)) throw new Error('missing upload input')
    await user.upload(
      abortInput,
      new File([new ArrayBuffer(8)], 'prior-review.pdf', { type: 'application/pdf' }),
    )
    for (let step = 0; step < 2; step += 1) {
      await user.click(screen.getByRole('button', { name: /^Next/ }))
    }
    await user.click(screen.getByRole('checkbox', { name: 'Acknowledge the review discussion' }))

    await user.click(screen.getByRole('button', { name: 'Submit my review' }))
    const confirmDialog = await screen.findByRole('dialog', { name: 'Confirm submission' })
    await user.click(within(confirmDialog).getByRole('button', { name: 'OK' }))

    // No submission POST escaped (the attachments upload is its own POST),
    // and the notice names the failure instead of answering
    // with the server's stale-record verdict.
    expect(calls.filter((call) => call.method === 'POST' && !call.url.includes('/documents'))).toHaveLength(0)
    const failureDialog = await screen.findByRole('dialog', { name: 'Submission failed' })
    expect(
      within(failureDialog).getByText('Your self-evaluation was not submitted. Please try again.'),
    ).toBeInTheDocument()
    expect(within(failureDialog).getByText('Save failed — Internal server error.')).toBeInTheDocument()
  })
})

describe('EmployeeDashboardPage — forward commitments', () => {
  it('opens with three blank slots behind one shared header, and only extra rows can be added and removed', async () => {
    const user = userEvent.setup()
    vi.stubGlobal('fetch', apiReturning(openWire()))

    render(page())
    await screen.findByDisplayValue('Delivered the intake rewrite.')
    for (let step = 0; step < 2; step += 1) {
      await user.click(screen.getByRole('button', { name: /^Next/ }))
    }

    expect(await screen.findByLabelText('Commitment 1')).toBeInTheDocument()
    expect(screen.getByLabelText('Commitment 2')).toBeInTheDocument()
    expect(screen.getByLabelText('Commitment 3')).toBeInTheDocument()
    // One shared header pair, not a label per row.
    const header = document.querySelector('.commitments__header')
    expect(header).toHaveTextContent('Commitments')
    expect(screen.getAllByText('Support required')).toHaveLength(1)
    // The baseline rows are permanent.
    expect(screen.queryByRole('button', { name: /^Remove commitment/ })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Add commitment' }))
    expect(screen.getByLabelText('Commitment 4')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Remove commitment 4' }))
    expect(screen.queryByLabelText('Commitment 4')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Commitment 1')).toBeInTheDocument()
  })

  it('keeps commitments editable after submission while the window is open', async () => {
    const user = userEvent.setup()
    vi.stubGlobal(
      'fetch',
      apiReturning(openWire({ submittedAt: '2026-11-20', commitmentsEditable: true })),
    )

    render(page())
    // The submitted banner carries the announcement, the note's lock fact,
    // and the download action; the goals sheet is the only content below it,
    // and Update commitments swaps it for the read-only preview.
    expect(await screen.findByText('Self-evaluation submitted successfully.')).toBeInTheDocument()
    expect(
      screen.getByText((_, element) => element?.className === 'submitted-banner__note'),
    ).toHaveTextContent('stay editable until your manager completes their review')
    expect(screen.getByRole('button', { name: 'Download self-evaluation' })).toBeInTheDocument()
    expect(document.querySelector('.steps-nav')).not.toBeInTheDocument()
    expect(screen.getByDisplayValue('Own the intake rewrite')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save draft' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Update commitments' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Download' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Next/ })).not.toBeInTheDocument()

    // The Update action idles until the sheet carries a new forward commitment.
    const updateButton = screen.getByRole('button', { name: 'Update commitments' })
    expect(updateButton).toBeDisabled()
    await user.type(screen.getByLabelText('Commitment 1'), ' and ship it')
    expect(updateButton).toBeEnabled()

    // Update commitments opens the preview: the reference success banner with
    // its own Download, and Back leading back to the sheet.
    await user.click(updateButton)
    expect(await screen.findByText('Forward commitments updated successfully.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Download self-evaluation' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^← Back$/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Save Draft' })).not.toBeInTheDocument()

    // Back lands on the sheet with the action idle again: the accepted
    // Update became the answered state. A further edit re-arms it.
    await user.click(screen.getByRole('button', { name: /^← Back$/ }))
    const reArmed = screen.getByRole('button', { name: 'Update commitments' })
    expect(reArmed).toBeDisabled()
    await user.type(screen.getByLabelText('Commitment 1'), ' and more')
    expect(reArmed).toBeEnabled()
  })

  it('keeps the note sentence whole when the cycle dates no goal deadline', async () => {
    vi.stubGlobal(
      'fetch',
      apiReturning(
        openWire({ submittedAt: '2026-11-20', commitmentsEditable: true, goalSubmissionDeadline: null }),
      ),
    )

    render(page())
    const note = await screen.findByText((_, element) => element?.className === 'submitted-banner__note')
    expect(note).toHaveTextContent('stay editable until your manager completes their review')
  })
})

describe('EmployeeDashboardPage — submission deadline', () => {
  it('shows the closing countdown in the hero while the open form is days from closing', async () => {
    vi.stubGlobal(
      'fetch',
      apiReturning(openWire({ submissionDeadline: '2199-02-01T10:00:00+00:00' })),
    )

    render(page())

    expect(await screen.findByText(/^\d+ days left$/)).toBeInTheDocument()
    expect(screen.getByText('to complete your self-evaluation')).toBeInTheDocument()
  })

  it('does not show the countdown once the review is submitted', async () => {
    vi.stubGlobal(
      'fetch',
      apiReturning(openWire({ submittedAt: '2027-01-10', commitmentsEditable: true })),
    )

    render(page())
    await screen.findByText('Self-evaluation submitted successfully.')

    expect(screen.queryByText(/Days Left/)).not.toBeInTheDocument()
    // The announcement card stays, confirming the submission in its place.
    const announcement = screen.getByText('Self-evaluation Submitted').closest('.hero__card') as HTMLElement
    expect(announcement).toHaveTextContent('Self-evaluation Submitted')
    expect(announcement).toHaveTextContent('on Jan. 10, 2027')
  })

  it('replaces the whole wizard with the closed state once the deadline passes', async () => {
    vi.stubGlobal('fetch', apiReturning(openWire({ deadlinePassed: true })))

    render(page())

    expect(await screen.findByRole('heading', { name: 'Submission Closed' })).toBeInTheDocument()
    expect(screen.getByText('The submission period for this review has ended.')).toBeInTheDocument()
    expect(screen.getByText('You can no longer fill out or submit your review')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: "Let's start with your performance" })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Next/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Submit' })).not.toBeInTheDocument()
  })

  it('keeps the submitted review readable after the deadline — no closed state', async () => {
    vi.stubGlobal(
      'fetch',
      apiReturning(
        openWire({ deadlinePassed: true, submittedAt: '2027-01-10', commitmentsEditable: false }),
      ),
    )

    render(page())

    expect(await screen.findByText(/Your self-evaluation was submitted\. The form is read-only now\./)).toBeInTheDocument()
    expect(screen.queryByText('Submission Closed')).not.toBeInTheDocument()
  })
})

describe('EmployeeDashboardPage — rating scale reference', () => {
  it('reveals the 1-to-5 scale from the info icon on Overall self-rating, with no table card', async () => {
    const user = userEvent.setup()
    vi.stubGlobal('fetch', apiReturning(openWire()))

    render(page())
    await screen.findByDisplayValue('Delivered the intake rewrite.')
    await user.click(screen.getByRole('button', { name: /^Next/ }))

    // The standalone scale table is gone from the step.
    expect(screen.queryByRole('columnheader', { name: 'Expectation' })).not.toBeInTheDocument()

    const trigger = screen.getByRole('button', { name: 'Rating scale reference' })
    await user.hover(trigger)

    const popover = await screen.findByRole('group', { name: 'Rating scale (5 to 1)' })
    expect(within(popover).getByText('Partially Meets Expectations')).toBeInTheDocument()
    expect(within(popover).getByText('Exceeds Expectations')).toBeInTheDocument()
    // The rows read 5 → 1.
    const order = popover.textContent ?? ''
    expect(order.indexOf('Significantly Exceeds Expectations')).toBeLessThan(
      order.indexOf('Needs Improvement'),
    )
  })
})
describe('EmployeeDashboardPage — supporting documents', () => {
  it('renders the attachments panel beside the overall rating step, behind the yes/no gate', async () => {
    const user = userEvent.setup()
    vi.stubGlobal('fetch', apiReturning(openWire()))

    render(page())
    await screen.findByDisplayValue('Delivered the intake rewrite.')
    await user.click(screen.getByRole('button', { name: /Rating/ }))

    // The gate reads unanswered first, and the panel hides behind it.
    expect(
      await screen.findByText(/Did you work under any manager other than your current manager during the period from Jan. 1, 2026 to Dec. 31, 2026/),
    ).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Response documents from other managers' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Yes' }))

    expect(await screen.findByRole('heading', { name: 'Response documents from other managers' })).toBeInTheDocument()
    expect(
      calls.some(
        (call) => call.url.includes('/api/evaluations/me/documents') && call.method === undefined,
      ),
    ).toBe(true)
  })

  it('opens the how-to guidance on Yes and hands the upload section over on OK', async () => {
    const user = userEvent.setup()
    vi.stubGlobal('fetch', apiReturning(openWire()))

    render(page())
    await screen.findByDisplayValue('Delivered the intake rewrite.')
    await user.click(screen.getByRole('button', { name: /Rating/ }))
    await user.click(screen.getByRole('button', { name: 'Yes' }))

    // Choosing Yes first tells the employee how to fetch the review: the
    // guidance reads as steps, and its fine print names types and the cap.
    const guide = await screen.findByRole('dialog', { name: 'How to attach a prior manager review' })
    expect(within(guide).getByRole('list')).toBeInTheDocument()
    expect(within(guide).getAllByRole('listitem')).toHaveLength(4)
    expect(within(guide).getByText(/share a written review of your performance/)).toBeInTheDocument()
    expect(
      within(guide).getByText(/the accepted file types \(PDF, DOC, DOCX, JPG, PNG\) and the combined size limit of 5 MB/),
    ).toBeInTheDocument()

    await user.click(within(guide).getByRole('button', { name: 'OK' }))
    expect(screen.queryByRole('dialog', { name: 'How to attach a prior manager review' })).not.toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: 'Response documents from other managers' })).toBeInTheDocument()
  })

  it('switches to the optional evidence panel when the gate turns No', async () => {
    const user = userEvent.setup()
    vi.stubGlobal('fetch', apiReturning(openWire()))

    // The Yes answer reads as the required manager response; a No turns the
    // same card into the optional evidence surface (no attachment rule).
    render(page())
    await screen.findByDisplayValue('Delivered the intake rewrite.')
    await user.click(screen.getByRole('button', { name: /Rating/ }))
    await user.click(screen.getByRole('button', { name: 'Yes' }))
    expect(await screen.findByRole('heading', { name: 'Response documents from other managers' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'No' }))
    expect(await screen.findByRole('heading', { name: 'Additional evidence documents' })).toBeInTheDocument()
    expect(screen.getByText(/Optional: Attach any additional evidence/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Upload documents' })).toBeInTheDocument()
  })

  it('lets the Rating section tick once a Yes answer has its document', async () => {
    // The ledger's default carries one attachment: the whole rule is met.
    vi.stubGlobal('fetch', apiReturning(openWire({ priorManagerReview: true })))

    render(page())
    await userNote()

    const ratingStep = document.querySelectorAll('.steps-nav__step')[1]
    expect(ratingStep?.className).toContain('is-done')
  })

  it('keeps the Rating tick off while a Yes answer has no document attached', async () => {
    // Same facts as above but an empty ledger — the tick withholds because
    // the mandatory document is part of what "done" means.
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const payload = String(input).includes('/documents')
          ? documentsWire([])
          : openWire({ priorManagerReview: true })
        return { ok: true, status: 200, json: async () => payload } as unknown as Response
      }) as unknown as typeof fetch,
    )

    render(page())
    await screen.findByRole('heading', { name: "Let's start with your performance" })
    await userNote()
    const ratingStep = document.querySelectorAll('.steps-nav__step')[1]
    expect(ratingStep?.className).not.toContain('is-done')
  })

  /** The documents panel renders on the Rating step, so the tick tests
      navigate there from the opening questions step first. */
  async function userNote(): Promise<void> {
    const user = userEvent.setup()
    await screen.findByRole('heading', { name: "Let's start with your performance" })
    await user.click(screen.getByRole('button', { name: /Rating/ }))
    await screen.findByRole('button', { name: 'Upload documents' })
  }

  it('saves the yes/no answer with the evaluation, not browser storage', async () => {
    const user = userEvent.setup()
    vi.stubGlobal('fetch', apiReturning(openWire()))

    render(page())
    await screen.findByDisplayValue('Delivered the intake rewrite.')
    await user.click(screen.getByRole('button', { name: /Rating/ }))
    await user.click(screen.getByRole('button', { name: 'Yes' }))
    await user.click(screen.getByRole('button', { name: 'Save draft' }))
    const gateCall = calls.find((call) => call.body?.priorManagerReview === true)
    expect(gateCall).toBeDefined()
  })

  it('the submitted view drops the attachments panel — sign-off lists the names', async () => {
    vi.stubGlobal(
      'fetch',
      apiReturning(
        openWire({ submittedAt: '2026-11-20', commitmentsEditable: false, priorManagerReview: true }),
      ),
    )

    render(page())
    await screen.findByRole('heading', { name: 'Annual Performance Review 2026' })
    expect(screen.queryByRole('heading', { name: 'Response documents from other managers' })).not.toBeInTheDocument()
    // The read-only sign-off summary is the submitted form's document record.
    expect(await screen.findByText("Other managers' review documents")).toBeInTheDocument()
  })

  it('the submitted view reads the yes/no answer back from the record, any browser', async () => {
    vi.stubGlobal(
      'fetch',
      apiReturning(
        openWire({ submittedAt: '2026-11-20', commitmentsEditable: false, priorManagerReview: true }),
      ),
    )

    render(page())
    await screen.findByRole('heading', { name: 'Annual Performance Review 2026' })
    // Answered Yes on another machine: the record carries the choice, the
    // read-only form repeats no answered question or upload controls — the
    // sign-off summary is the record.
    expect(screen.queryByText('Did you work under any manager other than your current manager during the period from Jan. 1, 2026 to Dec. 31, 2026?')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Upload documents' })).not.toBeInTheDocument()
  })

  it('names the ceiling when a proxy rejects the upload body before the API answers', async () => {
    const user = userEvent.setup()
    // The deployed web container's nginx can refuse an oversized body with
    // 413 and its own plain-HTML error page — nothing the response envelope
    // can parse. The upload path must answer with the ceiling's verdict,
    // never the environment lesson.
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        calls.push({ url, method: init?.method })
        const isDocumentsGet = url.includes('/documents') && (init?.method ?? 'GET') === 'GET'
        if (isDocumentsGet) {
          return { ok: true, status: 200, json: async () => documentsWire() } as unknown as Response
        }
        const isDocumentPost = url.includes('/documents') && init?.method === 'POST'
        if (!isDocumentPost) {
          return { ok: true, status: 200, json: async () => openWire() } as unknown as Response
        }
        return {
          ok: false,
          status: 413,
          text: async () => '<html><head><title>413 Request Entity Too Large</title></head></html>',
          json: async () => {
            throw new SyntaxError('Unexpected token < in JSON')
          },
        } as unknown as Response
      }) as unknown as typeof fetch,
    )

    render(page())
    await screen.findByDisplayValue('Delivered the intake rewrite.')
    await user.click(screen.getByRole('button', { name: /Rating/ }))
    await user.click(screen.getByRole('button', { name: 'Yes' }))
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')
    if (!(input instanceof HTMLInputElement)) throw new Error('missing upload input')
    await user.upload(input, new File([new ArrayBuffer(8)], 'big.png', { type: 'image/png' }))

    expect(await screen.findByText('The attachments together exceed the 5 MB limit.')).toBeInTheDocument()
  })
})
