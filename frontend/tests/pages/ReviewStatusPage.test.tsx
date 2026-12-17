import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, vi } from 'vitest'
import { AdminStoreProvider } from '../../src/state/AdminContext'
import { ReviewStatusPage } from '../../src/pages/ReviewStatusPage'
import type { ReviewBoardPage, ReviewStatusWire } from '../../src/lib/types'

const { useAuthMock } = vi.hoisted(() => ({
  useAuthMock: vi.fn(),
}))
vi.mock('../../src/state/AuthContext', () => ({
  useAuth: useAuthMock,
}))

const {
  fetchReviewBoardMock,
  fetchEmployeeFacetsMock,
  fetchCompletedCountMock,
  downloadCompletedReviewZipMock,
  fetchReviewStatusCsvExportMock,
  saveCsvBlobMock,
} = vi.hoisted(() => ({
  fetchReviewBoardMock: vi.fn(),
  fetchEmployeeFacetsMock: vi.fn(),
  fetchCompletedCountMock: vi.fn(),
  downloadCompletedReviewZipMock: vi.fn(),
  fetchReviewStatusCsvExportMock: vi.fn(),
  saveCsvBlobMock: vi.fn(),
}))
vi.mock('../../src/lib/api', async (importOriginal) => ({
  ...(await importOriginal()),
  fetchReviewBoard: fetchReviewBoardMock,
  fetchEmployeeFacets: fetchEmployeeFacetsMock,
  fetchCompletedCount: fetchCompletedCountMock,
  fetchReviewStatusCsvExport: fetchReviewStatusCsvExportMock,
  setApiIdentity: vi.fn(),
}))
vi.mock('../../src/lib/reviewDownloads', () => ({
  downloadCompletedReviewZip: downloadCompletedReviewZipMock,
  saveReviewPdf: vi.fn(),
}))
vi.mock('../../src/lib/csvDownload', () => ({
  saveCsvBlob: saveCsvBlobMock,
  downloadCsv: vi.fn(),
}))

function wireReview(email: string, name: string, status: ReviewStatusWire['status'], index: number): ReviewStatusWire {
  return {
    employee: {
      employeeId: `EMP-V00${index + 1}`,
      name,
      email,
      designation: 'Engineer',
      location: 'India',
      org: 'Delivery',
      businessUnit: 'Payer Digital',
      currentAccount: 'Cigna One',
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
     joiningDate: '',
    },
    status,
    submittedAt: null,
  }
}

/** Two board pages (pageSize 2) over an eight-person roster: row slices the
    server decided, so the test only states what the endpoint returns. Rows
    carry the lifecycle words verbatim (no display collapse); the
    distribution carries all six, 2+2+1+1+1+1 = 8. The page reads the
    endpoint twice per shape — a pie query for the tiles/pie and a table
    query for the rows — so the default mock serves both. */
const PAGE_ONE: ReviewBoardPage = {
  reviews: [
    wireReview('asha_menon@emids.com', 'Asha Menon', 'self_evaluation_in_progress', 0),
    wireReview('bilal_khan@emids.com', 'Bilal Khan', 'not_started', 1),
  ],
  total: 8,
  page: 1,
  pageSize: 2,
  statusCounts: {
    not_started: 2,
    self_evaluation_in_progress: 2,
    self_evaluation_completed: 1,
    in_manager_review: 1,
    manager_evaluation_in_progress: 1,
    manager_evaluation_completed: 1,
  },
}
const PAGE_TWO: ReviewBoardPage = {
  reviews: [
    wireReview('cara_fernandes@emids.com', 'Cara Fernandes', 'self_evaluation_completed', 2),
    wireReview('devika_nair@emids.com', 'Devika Nair', 'manager_evaluation_in_progress', 3),
  ],
  total: 8,
  page: 2,
  pageSize: 2,
  statusCounts: PAGE_ONE.statusCounts,
}

/** The distribution the pie read answers under a search word: two members
    match — one never-opened, one mid self-eval. */
const PIE_SEARCHED: ReviewBoardPage = {
  ...PAGE_ONE,
  statusCounts: { not_started: 1, self_evaluation_in_progress: 1 },
}

function page(): React.ReactElement {
  return (
    <AdminStoreProvider>
      <ReviewStatusPage />
    </AdminStoreProvider>
  )
}

beforeEach(() => {
  window.localStorage.clear()
  // The page reads the download permission (pr_0030) off the session; the
  // default session carries it on, so the page's download buttons render.
  useAuthMock.mockReset()
  useAuthMock.mockReturnValue({ session: { role: 'admin', canDownloadReviews: true } })
  fetchReviewBoardMock.mockReset()
  fetchReviewBoardMock.mockResolvedValue({ ok: true, board: PAGE_ONE })
  fetchEmployeeFacetsMock.mockReset()
  fetchEmployeeFacetsMock.mockResolvedValue({
    ok: true,
    facets: { designations: ['Engineer'], locations: ['India'], orgs: ['Delivery', 'Quality'], businessUnits: ['Payer Digital'], businessPartners: ['John D'], reportingManagers: ['Priya Raghavan'], employmentStatuses: ['Active'], currentAccounts: ['Cigna One', 'Molina Member Portal'], projects: ['Patient Portal'], deliveryHeads: ['Arumugam Thiraviam'], deliveryManagers: ['Priya Raghavan'] },
  })
  fetchCompletedCountMock.mockReset()
  fetchCompletedCountMock.mockResolvedValue({ ok: true, count: 2 })
  downloadCompletedReviewZipMock.mockReset()
  downloadCompletedReviewZipMock.mockResolvedValue({ ok: true, count: 2 })
  fetchReviewStatusCsvExportMock.mockReset()
  fetchReviewStatusCsvExportMock.mockResolvedValue({
    ok: true,
    blob: new Blob(['csv'], { type: 'text/csv' }),
  })
  saveCsvBlobMock.mockReset()
})

/** Opens the page's one Search & Filter, at the top of the page. */
async function openPageFilters(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.click(screen.getByRole('button', { name: /Search, filter and sort/ }))
}

async function chooseTableBusinessUnit(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await openPageFilters(user)
  await user.selectOptions(screen.getByRole('combobox', { name: 'Filter by Business unit' }), 'Payer Digital')
}

/** The board reads that carried every word given: the tiles/pie read and the table read. */
function boardCallsWith(words: Record<string, string>): unknown[] {
  return fetchReviewBoardMock.mock.calls
    .map((call) => call[0] as Record<string, unknown>)
    .filter((query) => Object.entries(words).every(([key, value]) => query[key] === value))
}

describe('ReviewStatusPage', () => {
  it('renders the whole-roster tiles and pie from the server counts', async () => {
    render(page())
    await screen.findByRole('table')

    expect(screen.getByRole('heading', { name: 'Performance Review Progress' })).toBeInTheDocument()
    expect(
      screen.getByRole('img', { name: 'Review completion split by status' }),
    ).toBeInTheDocument()
    const titles = [...document.querySelectorAll('.pie-block__chart title')].map((t) => t.textContent)
    // The pie speaks five slices — the employee-facing words plus the
    // manager phase charted separately; the completed slice folds
    // in_manager_review (the rows the pills display as completed), so the
    // slices always cover the roster.
    expect(titles).toHaveLength(5)
    expect(titles.every((title) => title?.includes(' of 8 ('))).toBe(true)
    // The completed tile is the employee's own half: everyone who submitted —
    // self_evaluation_completed plus everything the manager phase did after
    // it (1 + 1 + 1 + 1 = 4 → 50.0% completion). The pie splits the same 4
    // into the completed slice (completed + in manager review = 2) and the
    // two manager slices (1 + 1), so the five slices cover the roster.
    const tiles = [...document.querySelectorAll('.tile')].map((tile) => tile.textContent ?? '')
    expect(tiles).toHaveLength(4)
    const tileFor = (label: string): string => tiles.find((text) => text.includes(label)) ?? ''
    expect(tileFor('Total employees')).toContain('8')
    expect(tileFor('Self-evaluation completed')).toContain('50.0% completion')
    expect(tileFor('Self-evaluation in progress')).toContain('25.0% of employees')
    expect(tileFor('Self-evaluation not started')).toContain('25.0% of employees')
    for (const status of ['completed', 'in progress', 'not started']) {
      expect(titles.some((title) => title?.startsWith(`Self-evaluation ${status}: `))).toBe(true)
    }
    expect(titles.some((title) => title?.startsWith('In manager review: '))).toBe(false)
    for (const status of ['Manager evaluation in progress', 'Manager evaluation completed']) {
      expect(titles.some((title) => title?.startsWith(`${status}: `))).toBe(true)
    }
    // Two scopes, two reads of the same endpoint on boot: the pie query and
    // the table query each fetch once.
    expect(fetchReviewBoardMock).toHaveBeenCalledTimes(2)
  })

  it('one Search & Filter sits top-right in the page head, outside every card', async () => {
    render(page())
    await screen.findByRole('table')

    const triggers = screen.getAllByRole('button', { name: /Search, filter and sort/ })
    expect(triggers).toHaveLength(1)
    const trigger = triggers[0] as HTMLElement
    expect(trigger.closest('.page-head__actions')).not.toBeNull()
    expect(trigger.closest('.card')).toBeNull()

    const tableCard = screen.getByRole('table').closest('.card') as HTMLElement
    expect(within(tableCard).getByRole('button', { name: /Download submitted reviews/ })).toBeInTheDocument()
  })

  it('pins only the Name column while the table scrolls sideways', async () => {
    render(page())
    const table = await screen.findByRole('table')

    const nameHeader = screen.getByRole('button', { name: 'Sort by Name' }).closest('th') as HTMLElement
    expect(nameHeader).toHaveClass('table__cell--sticky')
    const firstRow = within(table).getAllByRole('row')[1] as HTMLElement
    const [nameCell, ...rest] = within(firstRow).getAllByRole('cell')
    expect(nameCell).toHaveClass('table__cell--sticky')
    for (const cell of rest) expect(cell).not.toHaveClass('table__cell--sticky')
  })

  it('opens on All — the whole roster, every word at its own stage', async () => {
    render(page())
    await screen.findByRole('table')

    expect(screen.getByText('Employees · 8 of 8')).toBeInTheDocument()
    // Tile label, pie legend, and this page's pill share each lifecycle
    // label verbatim: the row's pill, the pie legend, and the tile.
    expect(screen.getAllByText('Self-evaluation in progress')).toHaveLength(3)
    expect(screen.getAllByText('Self-evaluation not started')).toHaveLength(3)
  })

it('a page filter narrows the tiles, the pie and the table together', async () => {
  fetchReviewBoardMock.mockImplementation((query: { businessPartner?: string }) =>
    Promise.resolve({
      ok: true as const,
      board: query.businessPartner !== undefined ? PIE_SEARCHED : PAGE_ONE,
    }),
  )

  render(page())
  const user = userEvent.setup()
  await screen.findByRole('table')
  const callsBefore = fetchReviewBoardMock.mock.calls.length

  await openPageFilters(user)
  await user.selectOptions(screen.getByRole('combobox', { name: 'Filter by Business partner' }), 'John D')

  // Two reads carry the word: the tiles/pie read and the table read.
  await waitFor(() => {
    expect(fetchReviewBoardMock.mock.calls.length).toBe(callsBefore + 2)
    expect(boardCallsWith({ businessPartner: 'John D' })).toHaveLength(2)
  })

  // The tiles and the table both reflect the filtered answer — one page
  // filter drives both reads now, so the old two-scope assertions are
  // gone. The completed tile keeps its submitted semantics: neither
  // match has submitted, so its folded count drops to 0.0%.
  await waitFor(() => {
    const tiles = [...document.querySelectorAll('.tile')].map((tile) => tile.textContent)
    expect(tiles.filter((text) => text?.includes('50.0% of employees')).length).toBeGreaterThanOrEqual(2)
    expect(tiles.some((text) => text?.includes('0.0% completion'))).toBe(true)
    expect(screen.getByText('Employees · 8 of 2')).toBeInTheDocument()
  })
})

it('the pie card veils its stale numbers while a filtered read is in flight', async () => {
  fetchReviewBoardMock.mockImplementation((query: { businessPartner?: string }) =>
    query.businessPartner === undefined
      ? Promise.resolve({ ok: true as const, board: PAGE_ONE })
      : new Promise(() => undefined),
  )

  render(page())
  const user = userEvent.setup()
  await screen.findByRole('table')

  const pieCard = screen
    .getByRole('img', { name: 'Review completion split by status' })
    .closest('.card') as HTMLElement

  await openPageFilters(user)
  await user.selectOptions(screen.getByRole('combobox', { name: 'Filter by Business partner' }), 'John D')

  expect(
    await within(pieCard).findByRole('status', { name: 'Loading the status split' }),
  ).toBeInTheDocument()

  expect(pieCard.querySelector('.pie-card__body')?.getAttribute('aria-busy')).toBe('true')
  expect(document.querySelector('.tiles--dimmed')).not.toBeNull()
})

  it('the table veils its rows while its own filtered read is in flight', async () => {
    fetchReviewBoardMock.mockImplementation((query: { status?: string }) =>
      query.status === undefined || query.status === 'all'
        ? Promise.resolve({ ok: true as const, board: PAGE_ONE })
        : new Promise(() => undefined),
    )
    render(page())
    const user = userEvent.setup()
    await screen.findByRole('table')

    await user.click(screen.getByRole('button', { name: 'Filter by Evaluation status' }))
    await user.click(
      within(screen.getByRole('dialog', { name: 'Filter by Evaluation status' })).getByRole('button', {
        name: 'Manager evaluation in progress',
      }),
    )

    const tableCard = screen.getByRole('table').closest('.card') as HTMLElement
    expect(await within(tableCard).findByRole('status', { name: 'Loading the employee list' })).toBeInTheDocument()
    expect(tableCard.querySelector('.table-region')?.getAttribute('aria-busy')).toBe('true')
  })

  it('pager walks server pages and Query changes land back on page one', async () => {
    render(page())
    const user = userEvent.setup()
    await screen.findByRole('table')

    fetchReviewBoardMock.mockResolvedValue({ ok: true, board: PAGE_TWO })
    await user.click(screen.getByRole('button', { name: 'Next' }))
    expect(fetchReviewBoardMock).toHaveBeenLastCalledWith({ page: 2, status: 'all' })
    expect(await screen.findByText('Cara Fernandes')).toBeInTheDocument()

    // The Evaluation-status pill collapses: Devika's stored word is
    // manager_evaluation_in_progress, and her row still reads the
    // employee-facing word.
    const rows = within(screen.getByRole('table')).getAllByRole('row')
    const devikaRow = rows.find((row) => row.textContent?.includes('Devika Nair'))
    expect(devikaRow instanceof HTMLElement).toBe(true)
    expect((devikaRow as HTMLElement).textContent).toContain('Self-evaluation completed')

    // The status filter hangs off the Evaluation status column's funnel: picking
    // one lifecycle word rides it, and the query change hands the read back
    // to page one.
    fetchReviewBoardMock.mockResolvedValue({ ok: true, board: { ...PAGE_ONE, page: 1, reviews: PAGE_ONE.reviews, total: 2 } })
    await user.click(screen.getByRole('button', { name: 'Filter by Evaluation status' }))
    await user.click(
      within(screen.getByRole('dialog', { name: 'Filter by Evaluation status' })).getByRole('button', {
        name: 'Self-evaluation in progress',
      }),
    )
    await waitFor(() => {
      expect(fetchReviewBoardMock).toHaveBeenLastCalledWith({
        page: 1,
        status: 'self_evaluation_in_progress',
      })
    })
    expect(await screen.findByText('Asha Menon')).toBeInTheDocument()
  })

  it('click-to-sort headers toggle the wire order on the board call', async () => {
    render(page())
    const user = userEvent.setup()
    await screen.findByRole('table')

    await user.click(screen.getByRole('button', { name: 'Sort by Reporting manager' }))
    await waitFor(() => {
      expect(fetchReviewBoardMock).toHaveBeenLastCalledWith({
        page: 1,
        status: 'all',
        sortBy: 'reportingManager',
        sortOrder: 'asc',
      })
    })

    // The same header's second click reverses the direction.
    await user.click(screen.getByRole('button', { name: 'Sort by Reporting manager' }))
    await waitFor(() => {
      expect(fetchReviewBoardMock).toHaveBeenLastCalledWith({
        page: 1,
        status: 'all',
        sortBy: 'reportingManager',
        sortOrder: 'desc',
      })
    })
  })

  it('the active sort announces itself on the sorted column header', async () => {
    render(page())
    const user = userEvent.setup()
    await screen.findByRole('table')

    const nameHeader = screen.getByRole('button', { name: 'Sort by Name' }).closest('th') as HTMLElement
    expect(nameHeader).toHaveAttribute('aria-sort', 'ascending')

    await user.click(screen.getByRole('button', { name: 'Sort by Name' }))
    // Barrier between the clicks: the first click's read is committed when
    // its wire answer lands, so the second click's toggle reads fresh order.
    await waitFor(() => {
      expect(fetchReviewBoardMock).toHaveBeenLastCalledWith({
        page: 1,
        status: 'all',
        sortBy: 'employeeName',
        sortOrder: 'asc',
      })
    })
    await user.click(screen.getByRole('button', { name: 'Sort by Name' }))
    await waitFor(() => {
      expect(nameHeader).toHaveAttribute('aria-sort', 'descending')
    })
  })

  it('the Evaluation status funnel offers the exact not-started stage', async () => {
    render(page())
    const user = userEvent.setup()
    await screen.findByRole('table')

    await user.click(screen.getByRole('button', { name: 'Filter by Evaluation status' }))
    await user.click(
      within(screen.getByRole('dialog', { name: 'Filter by Evaluation status' })).getByRole('button', { name: 'Self-evaluation not started' }),
    )

    await waitFor(() => {
      expect(fetchReviewBoardMock).toHaveBeenLastCalledWith({ page: 1, status: 'not_started' })
    })
  })

  it('the Evaluation status funnel narrows to a manager-phase word too', async () => {
    render(page())
    const user = userEvent.setup()
    await screen.findByRole('table')

    await user.click(screen.getByRole('button', { name: 'Filter by Evaluation status' }))
    await user.click(
      within(screen.getByRole('dialog', { name: 'Filter by Evaluation status' })).getByRole('button', {
        name: 'Manager evaluation in progress',
      }),
    )

    await waitFor(() => {
      expect(fetchReviewBoardMock).toHaveBeenLastCalledWith({ page: 1, status: 'manager_evaluation_in_progress' })
    })
  })

  it('only the Evaluation status column carries a filter funnel', async () => {
    render(page())
    await screen.findByRole('table')

    expect(screen.getByRole('button', { name: 'Filter by Evaluation status' })).toBeInTheDocument()
    const funnels = screen.getAllByRole('button', { name: /^Filter by / })
    expect(funnels).toHaveLength(1)
  })

  it('every column sorts except Email and Evaluation status', async () => {
    render(page())
    await screen.findByRole('table')

    for (const header of [
      'Name',
      'Submitted date',
      'Reporting manager',
      'Location',
      'Org',
      'Employee ID',
      'Designation',
      'Business unit',
      'Current account',
      'Project',
      'Delivery head',
      'Delivery manager',
      'Business partner',
      'Status',
      'Date of joining',
    ]) {
      expect(screen.getByRole('button', { name: `Sort by ${header}` })).toBeInTheDocument()
    }
    for (const header of ['Email', 'Evaluation status']) {
      expect(screen.queryByRole('button', { name: `Sort by ${header}` })).not.toBeInTheDocument()
    }
  })

  it('keeps the board columns first, then the rest of the upload CSV fields in its order', async () => {
    render(page())
    await screen.findByRole('table')

    const headers = screen.getAllByRole('columnheader').map((cell) => cell.textContent)
    expect(headers).toEqual([
      'Name',
      'Email',
      'Evaluation status',
      'Submitted date',
      'Reporting manager',
      'Location',
      'Org',
      'Employee ID',
      'Designation',
      'Business unit',
      'Current account',
      'Project',
      'Delivery head',
      'Delivery manager',
      'Business partner',
      'Status',
      'Date of joining',
    ])
  })

  it('sorting by Date of joining sends the joiningDate sort word', async () => {
    render(page())
    const user = userEvent.setup()
    await screen.findByRole('table')

    await user.click(screen.getByRole('button', { name: 'Sort by Date of joining' }))
    await waitFor(() => {
      expect(fetchReviewBoardMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ sortBy: 'joiningDate', sortOrder: 'asc' }),
      )
    })
  })

  it('sorting by Submitted date sends the submittedAt sort word', async () => {
    render(page())
    const user = userEvent.setup()
    await screen.findByRole('table')

    await user.click(screen.getByRole('button', { name: 'Sort by Submitted date' }))
    await waitFor(() => {
      expect(fetchReviewBoardMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ sortBy: 'submittedAt', sortOrder: 'asc' }),
      )
    })
  })

  it('the page search and the Evaluation status funnel compose into the table call', async () => {
    render(page())
    const user = userEvent.setup()
    await screen.findByRole('table')

    const tableCard = screen.getByRole('table').closest('.card') as HTMLElement
    await user.click(within(tableCard).getByRole('button', { name: 'Filter by Evaluation status' }))
    await user.click(
      within(screen.getByRole('dialog', { name: 'Filter by Evaluation status' })).getByRole('button', {
        name: 'Self-evaluation not started',
      }),
    )

    await waitFor(() => {
      expect(fetchReviewBoardMock).toHaveBeenLastCalledWith({ page: 1, status: 'not_started' })
    })

    // Search lives in the page toolbar; the status word came from the column
    // funnel — the table call composes both, while the tiles/pie read takes
    // the search alone (the pie is the status breakdown).
    await openPageFilters(user)
    await user.type(screen.getByRole('searchbox', { name: 'Search by employee name or designation' }), 'ash')
    await waitFor(() => {
      expect(boardCallsWith({ status: 'not_started', search: 'ash' })).not.toHaveLength(0)
      expect(boardCallsWith({ status: 'all', search: 'ash' })).not.toHaveLength(0)
    })
  })

  it("the toolbar's Evaluation status dropdown shares the column funnel's word", async () => {
    render(page())
    const user = userEvent.setup()
    await screen.findByRole('table')

    await openPageFilters(user)
    await user.selectOptions(
      screen.getByRole('combobox', { name: 'Filter by Evaluation status' }),
      'self_evaluation_in_progress',
    )

    // The composed table call carries the chosen lifecycle word.
    await waitFor(() => {
      expect(fetchReviewBoardMock).toHaveBeenLastCalledWith({
        page: 1,
        status: 'self_evaluation_in_progress',
      })
    })
    // The word surfaces as an applied chip at the table top.
    expect(
      within(screen.getByRole('list', { name: 'Applied filters' })).getByText('Evaluation status'),
    ).toBeInTheDocument()

    // The column funnel reads the same state the dropdown wrote: Escape folds
    // the toolbar, and the funnel's dialog opens with the choice marked.
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('button', { name: 'Filter by Evaluation status' }))
    expect(
      within(screen.getByRole('dialog', { name: 'Filter by Evaluation status' })).getByRole('button', {
        name: 'Self-evaluation in progress',
      }),
    ).toHaveClass('table-filter-popover__option--chosen')
  })

  it('narrows the whole page by reporting manager', async () => {
    render(page())
    const user = userEvent.setup()
    await screen.findByRole('table')

    await openPageFilters(user)
    await user.selectOptions(screen.getByRole('combobox', { name: 'Filter by Reporting manager' }), 'Priya Raghavan')

    // Two reads carry the word: the tiles/pie read and the table read.
    await waitFor(() => {
      expect(boardCallsWith({ reportingManager: 'Priya Raghavan', status: 'all' })).toHaveLength(2)
    })
  })

  it('narrows the whole page by business unit', async () => {
    render(page())
    const user = userEvent.setup()
    await screen.findByRole('table')

    await chooseTableBusinessUnit(user)

    await waitFor(() => {
      expect(boardCallsWith({ businessUnit: 'Payer Digital', status: 'all' })).toHaveLength(2)
    })
  })

  it('the three new dropdowns ride their wire words into the table call', async () => {
    render(page())
    const user = userEvent.setup()
    await screen.findByRole('table')

    await openPageFilters(user)
    await user.selectOptions(screen.getByRole('combobox', { name: 'Filter by Current account' }), 'Cigna One')
    await user.selectOptions(screen.getByRole('combobox', { name: 'Filter by Delivery head' }), 'Arumugam Thiraviam')
    await user.selectOptions(screen.getByRole('combobox', { name: 'Filter by Delivery manager' }), 'Priya Raghavan')

    await waitFor(() => {
      expect(fetchReviewBoardMock).toHaveBeenLastCalledWith({
        page: 1,
        status: 'all',
        currentAccount: 'Cigna One',
        deliveryHead: 'Arumugam Thiraviam',
        deliveryManager: 'Priya Raghavan',
      })
    })
  })

  it('Clear all empties the page filters and the status funnel', async () => {
    render(page())
    const user = userEvent.setup()
    await screen.findByRole('table')

    await user.click(screen.getByRole('button', { name: 'Filter by Evaluation status' }))
    await user.click(
      within(screen.getByRole('dialog', { name: 'Filter by Evaluation status' })).getByRole('button', {
        name: 'Manager evaluation in progress',
      }),
    )
    await chooseTableBusinessUnit(user)
    await waitFor(() => {
      expect(fetchReviewBoardMock).toHaveBeenLastCalledWith({
        page: 1,
        status: 'manager_evaluation_in_progress',
        businessUnit: 'Payer Digital',
      })
    })

    await user.click(screen.getByRole('button', { name: 'Clear all' }))
    await waitFor(() => {
      expect(fetchReviewBoardMock).toHaveBeenLastCalledWith({ page: 1, status: 'all' })
    })
  })

  it('applied filters appear as chips above the table; the X drops exactly one', async () => {
    render(page())
    const user = userEvent.setup()
    await screen.findByRole('table')

    await chooseTableBusinessUnit(user)
    const bar = screen.getByRole('list', { name: 'Applied filters' })
    expect(within(bar).getByText('Business unit')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Remove Business unit filter' }))
    await waitFor(() => {
      expect(fetchReviewBoardMock).toHaveBeenLastCalledWith({ page: 1, status: 'all' })
    })
    expect(screen.queryByRole('list', { name: 'Applied filters' })).not.toBeInTheDocument()
  })

  it('the table-top Clear all resets the filters like the popover button', async () => {
    render(page())
    const user = userEvent.setup()
    await screen.findByRole('table')

    await chooseTableBusinessUnit(user)
    await user.click(screen.getByRole('button', { name: 'Clear all filters' }))
    await waitFor(() => {
      expect(fetchReviewBoardMock).toHaveBeenLastCalledWith({ page: 1, status: 'all' })
    })
    expect(screen.queryByRole('list', { name: 'Applied filters' })).not.toBeInTheDocument()
  })

  it('the bulk download button tells hover what it does', async () => {
    render(page())
    await screen.findByRole('table')

    const button = await screen.findByRole('button', { name: 'Download submitted reviews (2)' })
    expect(button).toHaveAttribute('title', 'This will download the submitted review forms')
  })

  it('states the failure when the board endpoint cannot be reached', async () => {
    fetchReviewBoardMock.mockResolvedValue({
      ok: false,
      detail: 'Could not reach the review API.',
      code: 'network_error',
    })
    render(page())

    expect(await screen.findByText('Could not reach the review API.')).toBeInTheDocument()
  })

  it('the status export saves the chosen format under a filter-named file', async () => {
    render(page())
    const user = userEvent.setup()
    await screen.findByRole('table')

    await chooseTableBusinessUnit(user)
    await waitFor(() => {
      expect(fetchReviewBoardMock).toHaveBeenLastCalledWith({ page: 1, status: 'all', businessUnit: 'Payer Digital' })
    })

    await user.click(screen.getByRole('button', { name: 'Download status' }))
    await user.click(screen.getByRole('menuitem', { name: 'CSV (.csv)' }))
    await waitFor(() => {
      expect(fetchReviewStatusCsvExportMock).toHaveBeenLastCalledWith({
        page: 1,
        status: 'all',
        businessUnit: 'Payer Digital',
      })
    })
    expect(saveCsvBlobMock).toHaveBeenCalledWith(
      expect.any(Blob),
      expect.stringMatching(/^review-status_business-unit-payer-digital_\d{4}-\d{2}-\d{2}\.csv$/),
    )

    saveCsvBlobMock.mockClear()
    fetchReviewStatusCsvExportMock.mockClear()
    fetchReviewStatusCsvExportMock.mockResolvedValue({
      ok: false,
      detail: 'The export endpoint is unavailable.',
      code: 'network_error',
    })
    await user.click(screen.getByRole('button', { name: 'Download status' }))
    await user.click(screen.getByRole('menuitem', { name: 'PDF (.pdf)' }))
    expect(await screen.findByRole('status')).toHaveTextContent('The export endpoint is unavailable.')
    expect(saveCsvBlobMock).not.toHaveBeenCalled()
  })

  it('announces the matched completed count and streams the ZIP on click', async () => {
    render(page())
    const user = userEvent.setup()
    await screen.findByRole('table')

    const button = await screen.findByRole('button', { name: 'Download submitted reviews (2)' })
    await user.click(button)

    await waitFor(() => {
      expect(downloadCompletedReviewZipMock).toHaveBeenCalledWith(
        expect.objectContaining({ page: 1, status: 'all' }),
      )
    })
  })

  it('the completed-count read follows the composed table filters, not the status word', async () => {
    render(page())
    const user = userEvent.setup()
    await screen.findByRole('table')

    expect(fetchCompletedCountMock).toHaveBeenCalledWith({ page: 1, status: 'all' })

    await chooseTableBusinessUnit(user)

    await waitFor(() => {
      expect(fetchCompletedCountMock).toHaveBeenLastCalledWith({
        page: 1,
        status: 'all',
        businessUnit: 'Payer Digital',
      })
    })
  })

  it('a failed count read stays disabled until the next query, and a failed ZIP becomes a toast', async () => {
    fetchCompletedCountMock.mockResolvedValue({ ok: true, count: 0 })
    render(page())
    const user = userEvent.setup()

    expect(
      await screen.findByRole('button', { name: 'Download submitted reviews' }),
    ).toBeDisabled()

    // Any query change re-reads the count; a real number arms the trigger.
    fetchCompletedCountMock.mockResolvedValue({ ok: true, count: 3 })
    await chooseTableBusinessUnit(user)
    const armed = await screen.findByRole('button', { name: 'Download submitted reviews (3)' })

    downloadCompletedReviewZipMock.mockResolvedValue({ ok: false, detail: 'The ZIP failed.', code: 'request_failed' })
    await user.click(armed)

    expect(await screen.findByRole('status')).toHaveTextContent('The ZIP failed.')
  })

  it("a past-submission row's card carries Download review, an open row's does not", async () => {
    render(page())
    const user = userEvent.setup()
    await screen.findByRole('table')

    // Hours the board's own pill decides: an open (self_evaluation_in_progress)
    // row hides the button, and so does the never-opened one.
    await user.click(screen.getByText('Bilal Khan'))
    await screen.findByRole('dialog', { name: 'More about Bilal Khan' })
    expect(screen.queryByRole('button', { name: 'Download review' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Close' }))

    // PAGE_ONE holds no finished row... but the board serves one once the
    // funnel narrows to the self-evaluation-completed stage.
    fetchReviewBoardMock.mockResolvedValue({
      ok: true,
      board: {
        ...PAGE_ONE,
        page: 1,
        total: 1,
        reviews: PAGE_TWO.reviews.slice(0, 1),
      },
    })
    await user.click(screen.getByRole('button', { name: 'Filter by Evaluation status' }))
    await user.click(
      within(screen.getByRole('dialog', { name: 'Filter by Evaluation status' })).getByRole('button', {
        name: 'Self-evaluation completed',
      }),
    )
    await screen.findByText('Cara Fernandes')

    await user.click(screen.getByText('Cara Fernandes'))
    const dialog = await screen.findByRole('dialog', { name: 'More about Cara Fernandes' })
    expect(within(dialog).getByRole('button', { name: 'Download review' })).toBeInTheDocument()
  })

  it('shows the empty-roster next move when no employees are loaded', async () => {
    fetchReviewBoardMock.mockResolvedValue({
      ok: true,
      board: { reviews: [], total: 0, page: 1, pageSize: 10, statusCounts: {} },
    })
    render(page())

    expect(
      await screen.findByText('No employees loaded. Upload a roster CSV on the Employee data upload page.'),
    ).toBeInTheDocument()
    expect(screen.getByText('Employees · 0 of 0')).toBeInTheDocument()
  })
})
