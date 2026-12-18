import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, vi } from 'vitest'
import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom'
import { AuthProvider } from '../../src/state/AuthContext'
import { ManagerPage } from '../../src/pages/ManagerPage'
import type { Employee, ReviewStatusWire } from '../../src/lib/types'

const {
  fetchManagerReporteesMock,
  fetchReporteeStatusCsvMock,
  fetchReporteeExportFormsMock,
  saveTableExportMock,
  saveReviewsZipMock,
} = vi.hoisted(() => ({
  fetchManagerReporteesMock: vi.fn(),
  fetchReporteeStatusCsvMock: vi.fn(),
  fetchReporteeExportFormsMock: vi.fn(),
  saveTableExportMock: vi.fn(),
  saveReviewsZipMock: vi.fn(),
}))

const unavailable = { ok: false, detail: 'Unavailable in this test.', code: 'unavailable' }

vi.mock('../../src/lib/managerApi', () => ({
  assignCoverage: vi.fn(async () => unavailable),
  cancelManagerMeeting: vi.fn(async () => unavailable),
  createManagerMeeting: vi.fn(async () => unavailable),
  downloadReporteeDocument: vi.fn(async () => unavailable),
  endManagerCoverage: vi.fn(async () => unavailable),
  fetchDelegatedEvaluation: vi.fn(async () => unavailable),
  fetchDelegatedReviews: vi.fn(async () => unavailable),
  fetchManagerMeetings: vi.fn(async () => unavailable),
  fetchManagerReportees: fetchManagerReporteesMock,
  fetchMyCoverage: vi.fn(async () => unavailable),
  fetchReporteeDocumentSummary: vi.fn(async () => unavailable),
  fetchStoredReporteeDocumentSummary: vi.fn(async () => unavailable),
  fetchReporteeDocuments: vi.fn(async () => unavailable),
  fetchReporteeEvaluation: vi.fn(async () => unavailable),
  fetchReporteeExportForms: fetchReporteeExportFormsMock,
  fetchReporteeStatusCsv: fetchReporteeStatusCsvMock,
  saveDelegatedComments: vi.fn(async () => unavailable),
  saveManagerComments: vi.fn(async () => unavailable),
  sendReporteeReminder: vi.fn(async () => unavailable),
  submitDelegatedReview: vi.fn(async () => unavailable),
  submitReporteeReview: vi.fn(async () => unavailable),
}))

vi.mock('../../src/lib/api', async (importOriginal) => ({
  ...(await importOriginal()),
  fetchCookieSession: vi.fn(async () => unavailable),
  fetchCycleSettings: vi.fn(async () => unavailable),
  setApiIdentity: vi.fn(),
}))

vi.mock('../../src/lib/tableExport', async (importOriginal) => ({
  ...(await importOriginal()),
  saveTableExport: saveTableExportMock,
}))

vi.mock('../../src/lib/reviewDownloads', async (importOriginal) => ({
  ...(await importOriginal()),
  saveReviewsZip: saveReviewsZipMock,
}))

function employee(employeeId: string, name: string): Employee {
  return {
    employeeId,
    name,
    email: `${name.toLowerCase().replace(/ /g, '_')}@emids.com`,
    designation: 'Software Engineer',
    location: 'Chennai',
    org: 'Delivery',
    businessUnit: '',
    currentAccount: '',
    project: '',
    deliveryHead: '',
    deliveryHeadEmail: '',
    deliveryManager: '',
    deliveryManagerEmail: '',
    businessPartner: '',
    businessPartnerEmail: '',
    reportingManager: 'Priya Raghavan',
    reportingManagerEmail: 'priya_raghavan@emids.com',
    status: 'Active',
    joiningDate: '',
  }
}

/** A twelve-person team: ten rows fill the first page, two wait on page two —
    the shape the old page-slice select-all could never cross. */
const TEAM: ReviewStatusWire[] = Array.from({ length: 12 }, (_, index) => ({
  employee: employee(`EMP-${String(index + 1).padStart(3, '0')}`, `Team Employee ${index + 1}`),
  status: 'self_evaluation_completed',
  submittedAt: '2026-12-15',
}))

/** The window's outlet context: an open manager window. */
const OPEN_WINDOW = { locked: false, unlockNote: null }

function page(): React.ReactElement {
  return (
    <AuthProvider>
      <MemoryRouter initialEntries={['/manager/reviews']}>
        <Routes>
          <Route path="*" element={<Outlet context={OPEN_WINDOW} />}>
            <Route path="*" element={<ManagerPage />} />
          </Route>
        </Routes>
      </MemoryRouter>
    </AuthProvider>
  )
}

beforeEach(() => {
  window.localStorage.clear()
  fetchManagerReporteesMock.mockReset()
  fetchReporteeStatusCsvMock.mockReset()
  fetchReporteeExportFormsMock.mockReset()
  saveTableExportMock.mockReset()
  saveReviewsZipMock.mockReset()
  fetchManagerReporteesMock.mockImplementation(async (query?: { page?: number; pageSize?: number }) => {
    if (query?.page !== undefined && query.pageSize !== undefined) {
      const start = (query.page - 1) * query.pageSize
      return { ok: true, reportees: TEAM.slice(start, start + query.pageSize), total: TEAM.length }
    }
    return { ok: true, reportees: TEAM, total: TEAM.length }
  })
  fetchReporteeStatusCsvMock.mockResolvedValue({ ok: true, blob: new Blob(['name\nx']) })
  saveTableExportMock.mockResolvedValue(undefined)
  saveReviewsZipMock.mockResolvedValue(0)
})

describe('ManagerPage — the bulk-download selection', () => {
  it('selects every matched row through Select All and downloads all of them', async () => {
    const user = userEvent.setup()
    render(page())
    await screen.findByText('Team Employee 1')

    await user.click(screen.getByRole('button', { name: 'Download' }))
    await user.click(screen.getByLabelText('Select all'))
    // Twelve matched rows — not the ten the page holds. The old select-all
    // ticked only the page slice and downloaded those ten.
    expect(screen.getByText('12 Selected')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Download Employee Data' }))
    await user.click(screen.getByRole('menuitem', { name: 'PDF (.pdf)' }))

    await waitFor(() => expect(saveTableExportMock).toHaveBeenCalledTimes(1))
    expect(fetchReporteeStatusCsvMock).toHaveBeenCalledTimes(1)
    const query = fetchReporteeStatusCsvMock.mock.calls[0]?.[0] as { employeeIds?: string[] } | undefined
    // No picks on the wire: the server answers the whole matched set.
    expect(query?.employeeIds).toBeUndefined()
    expect(screen.getByText('Downloaded the team data as PDF.')).toBeInTheDocument()
  })

  it('ticking a row off the all-matched picks downloads the rest', async () => {
    const user = userEvent.setup()
    render(page())
    await screen.findByText('Team Employee 1')

    await user.click(screen.getByRole('button', { name: 'Download' }))
    await user.click(screen.getByLabelText('Select all'))
    await user.click(screen.getByLabelText('Select Team Employee 1'))
    expect(screen.getByText('11 Selected')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Download Employee Data' }))
    await user.click(screen.getByRole('menuitem', { name: 'Excel (.xlsx)' }))

    await waitFor(() => expect(saveTableExportMock).toHaveBeenCalledTimes(1))
    const query = fetchReporteeStatusCsvMock.mock.calls[0]?.[0] as { employeeIds?: string[] } | undefined
    expect(query?.employeeIds).toHaveLength(11)
    expect(query?.employeeIds).not.toContain('EMP-001')
    expect(query?.employeeIds).toContain('EMP-012')
  })

  it('unchecks the select-all box back to no picks at all', async () => {
    const user = userEvent.setup()
    render(page())
    await screen.findByText('Team Employee 1')

    await user.click(screen.getByRole('button', { name: 'Download' }))
    await user.click(screen.getByLabelText('Select all'))
    expect(screen.getByText('12 Selected')).toBeInTheDocument()

    await user.click(screen.getByLabelText('Select all'))
    expect(screen.getByText('0 Selected')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Download Forms' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Download Employee Data' })).toBeDisabled()
  })
})
