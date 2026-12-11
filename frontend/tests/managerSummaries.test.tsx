/** The AI document summaries surface: the summaries card's states (results,
    loading, every error envelope), the opt-in consolidated summary and its
    own states, the status words the manager reads, and the Summarize action
    riding the attachments panel. Component tests — no fetch, no network. */

import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { DocumentSummariesPanel } from '../src/components/organisms/DocumentSummariesPanel'
import { summaryErrorCopy, summaryStatusTone } from '../src/lib/documentSummaries'
import type { DocumentSummary, EvaluationDocumentSummary } from '../src/lib/types'

function summaryFixture(): EvaluationDocumentSummary {
  const documents: DocumentSummary[] = [
    { documentId: 1, fileName: 'goals.docx', status: 'summarized', summary: 'Delivered the intake rewrite on time.' },
    { documentId: 2, fileName: 'scan.png', status: 'document_not_summarizable', summary: null },
    { documentId: 3, fileName: 'blank.pdf', status: 'document_empty', summary: null },
  ]
  return { documents }
}

function twoSummariesFixture(): EvaluationDocumentSummary {
  const documents: DocumentSummary[] = [
    { documentId: 1, fileName: 'goals.docx', status: 'summarized', summary: 'Delivered the intake rewrite on time.' },
    { documentId: 4, fileName: 'certificates.pdf', status: 'summarized', summary: 'Renewed the cloud certification.' },
    { documentId: 3, fileName: 'blank.pdf', status: 'document_empty', summary: null },
  ]
  return { documents }
}

const DEFAULT_CONSOLIDATED = {
  consolidated: null as string | null,
  consolidatedLoading: false,
  consolidatedError: null as string | null,
  onRequestConsolidated: () => undefined,
}

describe('DocumentSummariesPanel', () => {
  it('renders every per-document status without a consolidated summary until asked', () => {
    render(
      <DocumentSummariesPanel
        summary={summaryFixture()}
        loading={false}
        error={null}
        {...DEFAULT_CONSOLIDATED}
      />,
    )

    expect(screen.getByText('goals.docx')).toBeInTheDocument()
    expect(screen.getByText('Delivered the intake rewrite on time.')).toBeInTheDocument()
    expect(screen.getByText('Summarised')).toBeInTheDocument()
    expect(screen.getByText('Not summarizable')).toBeInTheDocument()
    expect(screen.getByText('Empty document')).toBeInTheDocument()
    expect(screen.getByText('AI-generated content. Please verify against the original document.')).toBeInTheDocument()
    expect(screen.queryByText('Consolidated summary')).toBeNull()
  })

  it('keeps one header button per card: no consolidated action below two summaries', () => {
    const single: EvaluationDocumentSummary = {
      documents: [
        { documentId: 1, fileName: 'goals.docx', status: 'summarized', summary: 'Delivered the intake rewrite on time.' },
      ],
    }
    render(
      <DocumentSummariesPanel
        summary={single}
        loading={false}
        error={null}
        {...DEFAULT_CONSOLIDATED}
      />,
    )

    expect(screen.queryByRole('button', { name: 'Consolidated summary' })).toBeNull()
  })

  it('offers the consolidated action once two documents have summaries and calls through on click', async () => {
    const user = userEvent.setup()
    const onRequestConsolidated = vi.fn()
    render(
      <DocumentSummariesPanel
        summary={twoSummariesFixture()}
        loading={false}
        error={null}
        {...DEFAULT_CONSOLIDATED}
        onRequestConsolidated={onRequestConsolidated}
      />,
    )

    const button = screen.getByRole('button', { name: 'Consolidated summary' })
    await user.click(button)

    expect(onRequestConsolidated).toHaveBeenCalledTimes(1)
  })

  it('shows the consolidated result only after the manager asked for it', () => {
    render(
      <DocumentSummariesPanel
        summary={twoSummariesFixture()}
        loading={false}
        error={null}
        {...DEFAULT_CONSOLIDATED}
        consolidated="A strong year anchored by the intake rewrite."
      />,
    )

    expect(screen.getByText('A strong year anchored by the intake rewrite.')).toBeInTheDocument()
  })

  it('reads the consolidation states without disturbing the individual summaries', () => {
    render(
      <DocumentSummariesPanel
        summary={summaryFixture()}
        loading={false}
        error={null}
        {...DEFAULT_CONSOLIDATED}
        consolidatedLoading
        consolidatedError="The summary service is unavailable right now. Try again shortly."
      />,
    )

    expect(screen.getByRole('status')).toHaveTextContent('Consolidating the individual summaries')
    expect(screen.getByRole('alert')).toHaveTextContent('summary service is unavailable')
    expect(screen.getByText('Delivered the intake rewrite on time.')).toBeInTheDocument()
  })

  it('folds each document summary under its chevron, keeping the status pill', async () => {
    const user = userEvent.setup()
    render(
      <DocumentSummariesPanel
        summary={twoSummariesFixture()}
        loading={false}
        error={null}
        {...DEFAULT_CONSOLIDATED}
      />,
    )

    const row = screen.getByText('goals.docx').closest('button')
    if (row === null) throw new Error('row toggle not found')
    await user.click(row)

    expect(screen.queryByText('Delivered the intake rewrite on time.')).toBeNull()
    expect(row).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByText('Renewed the cloud certification.')).toBeInTheDocument()

    await user.click(row)
    expect(screen.getByText('Delivered the intake rewrite on time.')).toBeInTheDocument()
  })

  it('folds the consolidated summary the same way once it is shown', async () => {
    const user = userEvent.setup()
    const { container } = render(
      <DocumentSummariesPanel
        summary={twoSummariesFixture()}
        loading={false}
        error={null}
        {...DEFAULT_CONSOLIDATED}
        consolidated="A strong year anchored by the intake rewrite."
      />,
    )

    const lead = container.querySelector<HTMLElement>('.summaries-panel__toggle--lead')
    if (lead === null) throw new Error('consolidated toggle not found')
    if (lead === null) throw new Error('consolidated toggle not found')
    expect(lead).toHaveAttribute('aria-expanded', 'true')

    await user.click(lead)

    expect(lead).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('A strong year anchored by the intake rewrite.')).toBeNull()

    await user.click(lead)
    expect(screen.getByText('A strong year anchored by the intake rewrite.')).toBeInTheDocument()
  })

  it('reads the skips as statuses, never as error alerts', () => {
    render(
      <DocumentSummariesPanel
        summary={summaryFixture()}
        loading={false}
        error={null}
        {...DEFAULT_CONSOLIDATED}
      />,
    )

    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getAllByText(/Not summarizable|Empty document/)).toHaveLength(2)
  })

  it('shows the loading state while the summaries run', () => {
    render(
      <DocumentSummariesPanel
        summary={null}
        loading
        error={null}
        {...DEFAULT_CONSOLIDATED}
      />,
    )

    expect(screen.getByRole('status')).toHaveTextContent('Summarizing the attached documents')
    expect(screen.queryByText('Consolidated summary')).toBeNull()
  })

  it('renders the error envelope as the alert, with no results', () => {
    render(
      <DocumentSummariesPanel
        summary={null}
        loading={false}
        error="The summary service is unavailable right now. Try again shortly."
        {...DEFAULT_CONSOLIDATED}
      />,
    )

    expect(screen.getByRole('alert')).toHaveTextContent('summary service is unavailable')
  })
})

describe('summaryStatusTone', () => {
  it('keeps the fixed pill pairs: green for a summary, grey for the skips', () => {
    expect(summaryStatusTone('summarized')).toBe('approved')
    expect(summaryStatusTone('document_not_summarizable')).toBe('cancelled')
    expect(summaryStatusTone('document_empty')).toBe('cancelled')
  })
})

describe('summaryErrorCopy', () => {
  it('maps every backend envelope the Summarize action can meet', () => {
    expect(summaryErrorCopy('detail', 'ai_not_configured')).toMatch(/not configured/)
    expect(summaryErrorCopy('detail', 'ai_provider_unavailable')).toMatch(/Try again shortly/)
    expect(summaryErrorCopy('detail', 'ai_request_rejected')).toMatch(/rejected/)
    expect(summaryErrorCopy('detail', 'ai_context_exceeded')).toMatch(/too large/)
    expect(summaryErrorCopy('detail', 'not_a_direct_reportee')).toMatch(/direct reports/)
    expect(summaryErrorCopy('detail', 'manager_required')).toMatch(/reporting managers/)
    expect(summaryErrorCopy('detail', 'review_not_completed')).toMatch(/not been submitted/)
    expect(summaryErrorCopy('detail', 'auth_required')).toMatch(/Sign in again/)
    expect(summaryErrorCopy('detail', 'network_error')).toMatch(/review API/)
  })

  it('falls back to the server detail for anything unmapped', () => {
    expect(summaryErrorCopy('The review froze mid-flight.', 'review_frozen')).toBe(
      'The review froze mid-flight.',
    )
  })
})
